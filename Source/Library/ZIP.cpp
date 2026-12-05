/*
	Copyright(c) 2021-2026 jvde.github@gmail.com

	This program is free software: you can redistribute it and/or modify
	it under the terms of the GNU General Public License as published by
	the Free Software Foundation, either version 3 of the License, or
	(at your option) any later version.

	This program is distributed in the hope that it will be useful,
	but WITHOUT ANY WARRANTY; without even the implied warranty of
	MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
	GNU General Public License for more details.

	You should have received a copy of the GNU General Public License
	along with this program.  If not, see <https://www.gnu.org/licenses/>.
*/

#include "ZIP.h"

#include <algorithm>
#include <cstring>

#if defined(__ARM_FEATURE_CRC32) && (!defined(__BYTE_ORDER__) || __BYTE_ORDER__ == __ORDER_LITTLE_ENDIAN__)
#include <arm_acle.h>
#define ZIP_ARM_CRC32 1
#endif

// gzip (RFC 1952) around deflate (RFC 1951): matches of 4+ bytes are found through a 2-slot hash bucket,
// and each block is written stored, with the fixed or with its own Huffman codes, whichever is smallest

namespace
{
	constexpr int HASH_BITS = 13;
	constexpr int HASH_SIZE = 1 << HASH_BITS;
	constexpr int WIN_SIZE = 32768;
	constexpr int DEFLATE_MIN_MATCH = 3;
	constexpr int MIN_MATCH = 4;
	constexpr int MAX_MATCH = 258;
	constexpr int NICE_MATCH = 24;	   // a match this long skips the second hash slot
	constexpr int MAX_INSERT_LEN = 6;  // a match up to this long enters its second position in the hash too
	constexpr size_t MAX_BLOCK_TOKENS = 32768;
	constexpr size_t MAX_KEPT = 4 * 1024 * 1024; // room in the output that stays for the next call

	// a token is a literal byte, or a match: this bit, length - 3 in bits 16 to 23 and distance - 1 below
	constexpr uint32_t MATCH = 0x80000000u;

	constexpr uint16_t LEN_BASE[29] = {
		3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31,
		35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258};
	constexpr uint8_t LEN_EXTRA[29] = {
		0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2,
		3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0};

	constexpr uint16_t DIST_BASE[30] = {
		1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193,
		257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577};
	constexpr uint8_t DIST_EXTRA[30] = {
		0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6,
		7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13};

	// the code length symbols: the order their own lengths are sent in, and the extra bits of 16 to 18
	constexpr uint8_t CL_ORDER[19] = {16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15};
	constexpr uint8_t CL_EXTRA[19] = {0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2, 3, 7};

	uint16_t reverseBits(uint16_t v, int bits)
	{
		uint16_t r = 0;
		for (int i = 0; i < bits; i++, v >>= 1)
			r = (uint16_t)((r << 1) | (v & 1));
		return r;
	}

	// the codes that go with code lengths, bit-reversed as they are written lowest bit first
	void buildCodes(const uint8_t *lengths, int n, uint16_t *codes)
	{
		int count[16] = {};
		for (int i = 0; i < n; i++)
			count[lengths[i]]++;
		count[0] = 0;

		uint16_t next[16] = {};
		for (int b = 1; b < 16; b++)
			next[b] = (uint16_t)((next[b - 1] + count[b - 1]) << 1);

		for (int i = 0; i < n; i++)
			codes[i] = lengths[i] ? reverseBits(next[lengths[i]]++, lengths[i]) : 0;
	}

	struct Tables
	{
		uint8_t len_sym[256];	// by length - 3
		uint8_t dist_sym[512];	// by distance - 1: itself below 256, above that its bits from 7 up
		uint8_t fixed_lit_len[288], fixed_dist_len[30];
		uint16_t fixed_lit_code[288], fixed_dist_code[30];

		Tables()
		{
			for (int len = DEFLATE_MIN_MATCH, s = 0; len <= MAX_MATCH; len++)
			{
				if (s < 28 && len >= LEN_BASE[s + 1])
					s++;
				len_sym[len - DEFLATE_MIN_MATCH] = (uint8_t)s;
			}
			for (int d = 0, s = 0; d < WIN_SIZE; d++)
			{
				if (s < 29 && d + 1 >= DIST_BASE[s + 1])
					s++;
				dist_sym[d < 256 ? d : 256 + (d >> 7)] = (uint8_t)s;
			}

			for (int i = 0; i < 288; i++)
				fixed_lit_len[i] = i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8;
			std::fill(fixed_dist_len, fixed_dist_len + 30, 5);
			buildCodes(fixed_lit_len, 288, fixed_lit_code);
			buildCodes(fixed_dist_len, 30, fixed_dist_code);
		}
	};

	const Tables T;

#ifdef ZIP_ARM_CRC32
	uint32_t crc32(const uint8_t *data, size_t len)
	{
		uint32_t c = 0xFFFFFFFFu;
		size_t i = 0;
		for (; i + 8 <= len; i += 8)
		{
			uint64_t v;
			std::memcpy(&v, data + i, 8);
			c = __crc32d(c, v);
		}
		for (; i < len; i++)
			c = __crc32b(c, data[i]);
		return c ^ 0xFFFFFFFFu;
	}
#else
	struct CRCTables
	{
		uint32_t t[8][256];

		CRCTables()
		{
			for (uint32_t i = 0; i < 256; i++)
			{
				uint32_t c = i;
				for (int j = 0; j < 8; j++)
					c = (c & 1) ? (0xEDB88320u ^ (c >> 1)) : (c >> 1);
				t[0][i] = c;
			}
			for (int k = 1; k < 8; k++)
				for (int i = 0; i < 256; i++)
					t[k][i] = t[0][t[k - 1][i] & 0xFFu] ^ (t[k - 1][i] >> 8);
		}
	};

	const CRCTables CRC;

	uint32_t crc32(const uint8_t *data, size_t len)
	{
		uint32_t c = 0xFFFFFFFFu;
		size_t i = 0;
		for (; i + 8 <= len; i += 8)
		{
			uint32_t lo = (uint32_t)data[i] | ((uint32_t)data[i + 1] << 8) | ((uint32_t)data[i + 2] << 16) | ((uint32_t)data[i + 3] << 24);
			uint32_t hi = (uint32_t)data[i + 4] | ((uint32_t)data[i + 5] << 8) | ((uint32_t)data[i + 6] << 16) | ((uint32_t)data[i + 7] << 24);
			c ^= lo;
			c = CRC.t[7][c & 0xFFu] ^ CRC.t[6][(c >> 8) & 0xFFu] ^ CRC.t[5][(c >> 16) & 0xFFu] ^ CRC.t[4][c >> 24] ^
				CRC.t[3][hi & 0xFFu] ^ CRC.t[2][(hi >> 8) & 0xFFu] ^ CRC.t[1][(hi >> 16) & 0xFFu] ^ CRC.t[0][hi >> 24];
		}
		for (; i < len; i++)
			c = CRC.t[0][(c ^ data[i]) & 0xFFu] ^ (c >> 8);
		return c ^ 0xFFFFFFFFu;
	}
#endif

	inline uint32_t load32(const uint8_t *p)
	{
		uint32_t v;
		std::memcpy(&v, p, 4);
		return v;
	}

	inline uint32_t hash4(uint32_t v)
	{
		return (v * 2654435761u) >> (32 - HASH_BITS);
	}

	// the first MIN_MATCH bytes are equal already
	inline int matchLen(const uint8_t *m, const uint8_t *cur, int max_len)
	{
		int l = MIN_MATCH;
		while (l + (int)sizeof(size_t) <= max_len)
		{
			size_t a, b;
			std::memcpy(&a, m + l, sizeof(size_t));
			std::memcpy(&b, cur + l, sizeof(size_t));
			if (a != b)
				break;
			l += (int)sizeof(size_t);
		}
		while (l < max_len && m[l] == cur[l])
			l++;
		return l;
	}

	int lenSymbol(uint32_t token) { return T.len_sym[(token >> 16) & 0xFFu]; }
	int distSymbol(uint32_t token)
	{
		int d = token & 0x7FFFu;
		return d < 256 ? T.dist_sym[d] : T.dist_sym[256 + (d >> 7)];
	}

	// bits go out lowest first, so a number of 16 or 32 bits goes out little endian
	struct BitWriter
	{
		std::string &out;
		uint64_t buf = 0;
		int bits = 0;

		explicit BitWriter(std::string &o) : out(o) {}

		void put(uint32_t value, int n)
		{
			buf |= (uint64_t)value << bits;
			for (bits += n; bits >= 8; bits -= 8, buf >>= 8)
				out.push_back((char)buf);
		}

		void alignByte() { put(0, (8 - (bits & 7)) & 7); }
	};

	void buildLengths(const uint32_t *freqs, int n, int max_bits, uint8_t *lengths)
	{
		struct Sym
		{
			uint32_t freq;
			int sym;
		};
		Sym syms[288];
		int active = 0;
		for (int i = 0; i < n; i++)
		{
			lengths[i] = 0;
			if (freqs[i])
				syms[active++] = {freqs[i], i};
		}
		if (active < 2)
		{
			if (active)
				lengths[syms[0].sym] = 1;
			return;
		}

		std::sort(syms, syms + active, [](const Sym &a, const Sym &b) {
			return a.freq != b.freq ? a.freq < b.freq : a.sym < b.sym;
		});

		// the leaves in order, then the nodes in the order they are made, which is by weight too:
		// the lightest that is left is always the first leaf or the first node
		uint64_t weight[576];
		int parent[576], depth[576];
		for (int i = 0; i < active; i++)
			weight[i] = syms[i].freq;

		for (;;)
		{
			int leaf = 0, node = active;
			auto lightest = [&](int made) {
				return leaf < active && (node == made || weight[leaf] <= weight[node]) ? leaf++ : node++;
			};

			for (int made = active; made < 2 * active - 1; made++)
			{
				int a = lightest(made), b = lightest(made);
				parent[a] = parent[b] = made;
				weight[made] = weight[a] + weight[b];
			}

			int root = 2 * active - 2, deepest = 0;
			depth[root] = 0;
			for (int i = root - 1; i >= 0; i--)
				depth[i] = depth[parent[i]] + 1;
			for (int i = 0; i < active; i++)
				deepest = std::max(deepest, depth[i]);

			if (deepest <= max_bits)
			{
				for (int i = 0; i < active; i++)
					lengths[syms[i].sym] = (uint8_t)depth[i];
				return;
			}

			// too deep: halved counts give a flatter tree
			for (int i = 0; i < active; i++)
				weight[i] = (weight[i] + 1) / 2;
		}
	}

	uint64_t tokenBits(const uint32_t *lit_freq, const uint32_t *dist_freq, const uint8_t *lit_len, const uint8_t *dist_len)
	{
		uint64_t bits = 0;
		for (int i = 0; i < 286; i++)
			bits += (uint64_t)lit_freq[i] * (lit_len[i] + (i > 256 ? LEN_EXTRA[i - 257] : 0));
		for (int i = 0; i < 30; i++)
			bits += (uint64_t)dist_freq[i] * (dist_len[i] + DIST_EXTRA[i]);
		return bits;
	}

	void writeStored(BitWriter &bw, const uint8_t *data, size_t len, bool is_final)
	{
		do
		{
			size_t chunk = std::min<size_t>(len, 65535);
			bw.put(is_final && chunk == len, 1);
			bw.put(0, 2);
			bw.alignByte();
			bw.put((uint32_t)chunk, 16);
			bw.put((uint32_t)chunk ^ 0xFFFFu, 16);
			bw.out.append((const char *)data, chunk);
			data += chunk;
			len -= chunk;
		} while (len);
	}

	// the hot loop: the bits collect in locals and go to room made in advance, for the bits tokenBits() counted
	void writeTokens(BitWriter &bw, const std::vector<uint32_t> &tokens, uint64_t token_bits,
					 const uint16_t *lit_code, const uint8_t *lit_len, const uint16_t *dist_code, const uint8_t *dist_len)
	{
		size_t start = bw.out.size();
		bw.out.resize(start + (size_t)((bw.bits + token_bits) / 8));
		unsigned char *base = (unsigned char *)&bw.out[0], *dst = base + start;
		uint64_t buf = bw.buf;
		int bits = bw.bits;

		auto put = [&](uint32_t value, int n) {
			buf |= (uint64_t)value << bits;
			bits += n;
			if (bits >= 32)
			{
				dst[0] = (unsigned char)buf, dst[1] = (unsigned char)(buf >> 8), dst[2] = (unsigned char)(buf >> 16), dst[3] = (unsigned char)(buf >> 24);
				dst += 4;
				buf >>= 32;
				bits -= 32;
			}
		};

		for (uint32_t token : tokens)
		{
			if (!(token & MATCH))
			{
				put(lit_code[token], lit_len[token]);
				continue;
			}
			int ls = lenSymbol(token), ds = distSymbol(token);
			int ll = lit_len[257 + ls], dl = dist_len[ds];
			put(lit_code[257 + ls] | ((((token >> 16) & 0xFFu) + DEFLATE_MIN_MATCH - LEN_BASE[ls]) << ll), ll + LEN_EXTRA[ls]);
			put(dist_code[ds] | (((token & 0x7FFFu) + 1 - DIST_BASE[ds]) << dl), dl + DIST_EXTRA[ds]);
		}
		put(lit_code[256], lit_len[256]);

		bw.buf = buf;
		bw.bits = bits;
		bw.out.resize((size_t)(dst - base));
	}

	struct Counts
	{
		uint32_t lit[286] = {}, dist[30] = {};
	};

	// raw is what the tokens stand for
	void writeBlock(BitWriter &bw, const std::vector<uint32_t> &tokens, Counts &freq, const uint8_t *raw, size_t raw_len, bool is_final)
	{
		// the end of the block
		freq.lit[256] = 1;

		uint8_t lit_len[286], dist_len[30];
		buildLengths(freq.lit, 286, 15, lit_len);
		buildLengths(freq.dist, 30, 15, dist_len);

		int num_lit = 286, num_dist = 30;
		while (num_lit > 257 && !lit_len[num_lit - 1])
			num_lit--;
		while (num_dist > 1 && !dist_len[num_dist - 1])
			num_dist--;

		// the lengths of both codes in one row, a run of a length as 16 and a run of zeros as 17 or 18
		uint8_t lens[316], rle_sym[316], rle_extra[316];
		std::memcpy(lens, lit_len, num_lit);
		std::memcpy(lens + num_lit, dist_len, num_dist);
		int total = num_lit + num_dist, rle_n = 0;
		uint32_t cl_freq[19] = {};

		auto add = [&](int sym, int extra) {
			rle_sym[rle_n] = (uint8_t)sym;
			rle_extra[rle_n++] = (uint8_t)extra;
			cl_freq[sym]++;
		};

		for (int i = 0; i < total;)
		{
			int val = lens[i], run = 1;
			while (i + run < total && lens[i + run] == val)
				run++;
			i += run;

			if (val)
			{
				add(val, 0);
				run--;
			}
			while (run > 0)
			{
				// what one symbol takes of the run
				int n = run < 3 ? 1 : std::min(run, val ? 6 : 138);
				if (n < 3)
					add(val, 0);
				else if (val)
					add(16, n - 3);
				else if (n < 11)
					add(17, n - 3);
				else
					add(18, n - 11);
				run -= n;
			}
		}

		uint8_t cl_len[19];
		buildLengths(cl_freq, 19, 7, cl_len);
		int num_cl = 19;
		while (num_cl > 4 && !cl_len[CL_ORDER[num_cl - 1]])
			num_cl--;

		uint64_t dyn_tokens = tokenBits(freq.lit, freq.dist, lit_len, dist_len);
		uint64_t dyn_bits = 3 + 5 + 5 + 4 + num_cl * 3 + dyn_tokens;
		for (int i = 0; i < rle_n; i++)
			dyn_bits += cl_len[rle_sym[i]] + CL_EXTRA[rle_sym[i]];

		uint64_t fixed_bits = 3 + tokenBits(freq.lit, freq.dist, T.fixed_lit_len, T.fixed_dist_len);

		// stored: up to 5 bytes ahead of every 65535
		uint64_t stored_bits = ((uint64_t)raw_len / 65535 + 1) * 40 + (uint64_t)raw_len * 8;

		if (stored_bits <= fixed_bits && stored_bits <= dyn_bits)
		{
			writeStored(bw, raw, raw_len, is_final);
			return;
		}

		bw.put(is_final, 1);
		if (fixed_bits <= dyn_bits)
		{
			bw.put(1, 2);
			writeTokens(bw, tokens, fixed_bits - 3, T.fixed_lit_code, T.fixed_lit_len, T.fixed_dist_code, T.fixed_dist_len);
			return;
		}

		uint16_t lit_code[286], dist_code[30], cl_code[19];
		buildCodes(lit_len, num_lit, lit_code);
		buildCodes(dist_len, num_dist, dist_code);
		buildCodes(cl_len, 19, cl_code);

		bw.put(2, 2);
		bw.put(num_lit - 257, 5);
		bw.put(num_dist - 1, 5);
		bw.put(num_cl - 4, 4);
		for (int i = 0; i < num_cl; i++)
			bw.put(cl_len[CL_ORDER[i]], 3);
		for (int i = 0; i < rle_n; i++)
		{
			bw.put(cl_code[rle_sym[i]], cl_len[rle_sym[i]]);
			bw.put(rle_extra[i], CL_EXTRA[rle_sym[i]]);
		}
		writeTokens(bw, tokens, dyn_tokens, lit_code, lit_len, dist_code, dist_len);
	}
}

bool ZIP::gzip(const char *data, size_t len, std::string &out)
{
	if (out.capacity() > MAX_KEPT)
		std::string().swap(out);
	out.clear();
	// a position is kept in 31 bits
	if (len > (size_t)INT32_MAX || (!data && len))
		return false;

	const uint8_t *in = (const uint8_t *)data;
	const int n = (int)len;

	// magic, deflate, no flags, no time, the fastest algorithm, system unknown
	out.assign("\x1F\x8B\x08\x00\x00\x00\x00\x00\x04\xFF", 10);
	BitWriter bw(out);

	tokens.clear();
	tokens.reserve(std::min(len, MAX_BLOCK_TOKENS));
	Counts freq;
	// the last two positions of each hash, the newest first
	head.assign(HASH_SIZE * 2, -1);

	int block_start = 0, pos = 0;
	while (pos < n)
	{
		int best_len = 0, best_dist = 0;

		if (n - pos >= MIN_MATCH)
		{
			const uint8_t *cur = in + pos;
			const int max_len = std::min(MAX_MATCH, n - pos);
			const uint32_t v = load32(cur);
			int32_t *slot = &head[hash4(v) * 2];
			const int32_t cand[2] = {slot[0], slot[1]};
			slot[1] = slot[0];
			slot[0] = pos;

			for (int32_t c : cand)
			{
				// the second is the older one, so further back
				if (c < 0 || pos - c > WIN_SIZE || best_len >= NICE_MATCH)
					break;
				if (load32(in + c) != v)
					continue;
				int l = matchLen(in + c, cur, max_len);
				if (l > best_len)
				{
					best_len = l;
					best_dist = pos - c;
				}
			}
		}

		if (best_len >= MIN_MATCH)
		{
			uint32_t token = MATCH | ((uint32_t)(best_len - DEFLATE_MIN_MATCH) << 16) | (uint32_t)(best_dist - 1);
			tokens.push_back(token);
			freq.lit[257 + lenSymbol(token)]++;
			freq.dist[distSymbol(token)]++;

			if (best_len <= MAX_INSERT_LEN && n - pos > MIN_MATCH)
			{
				int32_t *slot = &head[hash4(load32(in + pos + 1)) * 2];
				slot[1] = slot[0];
				slot[0] = pos + 1;
			}
			pos += best_len;
		}
		else
		{
			tokens.push_back(in[pos]);
			freq.lit[in[pos++]]++;
		}

		if (tokens.size() >= MAX_BLOCK_TOKENS && pos < n)
		{
			writeBlock(bw, tokens, freq, in + block_start, pos - block_start, false);
			tokens.clear();
			freq = Counts();
			block_start = pos;
		}
	}

	writeBlock(bw, tokens, freq, in + block_start, pos - block_start, true);
	bw.alignByte();
	bw.put(crc32(in, len), 32);
	bw.put((uint32_t)len, 32);
	return true;
}
