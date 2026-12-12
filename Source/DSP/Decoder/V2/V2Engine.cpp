/*
	Copyright(c) 2026-2026 jvde.github@gmail.com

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

#include <algorithm>
#include <cmath>
#include <cstring>

#include "V2Engine.h"
#include "FFT.h"
#include "Filters.h"

#define SUBBIN_INTERP 1

namespace V2
{
	// tuning
	static const float PROMINENCE_GATE = 5.5f;
	static const float SLOT_LOCK = 0.64f;
	static const float LEARN_W = 0.2f;

	static inline float norm2(CFLOAT32 z)
	{
		return z.real() * z.real() + z.imag() * z.imag();
	}

	static inline CFLOAT32 box6(const CFLOAT32 *a)
	{
		return (a[6] + a[7] + a[8] + a[9] + a[10] + a[11]) * (1.0f / 6.0f);
	}

	static inline float dot37(const float *a, const float *taps)
	{
		float sum = 0.0f;
		for (int i = 0; i < 18; i++)
			sum += (a[i] + a[36 - i]) * taps[i];
		return sum + a[18] * taps[18];
	}

	float FreqOffset::Estimate(const CFLOAT32 *window)
	{
		const int fft_length = BLOCK_SIZE;
		const int delta = 102; //  9600.0f / 48000.0f * fft_length
		const int M = 133;	   // 12500.0f / 48000.0f * fft_length
		const int ofs = 15;	   // (12500.0f - 9600.0f) / 48000.0f * fft_length

		for (int n = 0; n < fft_length; n++)
			fft_data[FFT::rev(n, 9)] = window[n] * window[n];

		fft_plan.fft(fft_data);

		// fftshift-ordered magnitudes
		for (int i = 0; i < 256; i++)
			magnitude[i] = sqrtf(norm2(fft_data[i + 256]));
		for (int i = 0; i < 256; i++)
			magnitude[i + 256] = sqrtf(norm2(fft_data[i]));

		float rolling_sum = 0.0f;
		for (int j = 0; j < M; j++)
			rolling_sum += magnitude[j];

		float wm = rolling_sum + 0.6f * (magnitude[ofs] + magnitude[ofs + delta]);
		int wi = 0;

		for (int i = 1; i <= fft_length - M; i++)
		{
			rolling_sum = rolling_sum - magnitude[i - 1] + magnitude[i + M - 1];
			const float v = rolling_sum + 0.6f * (magnitude[i + ofs] + magnitude[i + ofs + delta]);
			if (v > wm)
			{
				wm = v;
				wi = i;
			}
		}

		int fz = -1;
		float max_val = 0.0f;
		for (int i = wi; i < wi + (M - delta - 1); i++)
		{
			const float u = magnitude[i + delta] > magnitude[i + delta + 1] ? magnitude[i + delta] : magnitude[i + delta + 1];
			const float h = magnitude[i] + u;
			if (h > max_val)
			{
				max_val = h;
				fz = i;
			}
		}

		float total = 0.0f;
		for (int i = 0; i < fft_length; i++)
			total += magnitude[i];

		prominence = total > 0.0f ? max_val * (fft_length / 2) / total : 0.0f;

		if (fz < 0)
			return 0.0f;

		const float half_delta = (9600.0f / 48000.0f * fft_length) * 0.5f;
		float center = fz + half_delta;

#if SUBBIN_INTERP
		if (fz > 0 && fz + delta + 2 < fft_length)
		{
			// peak near bin k, from a parabola through the bin and its neighbours
			const auto peak = [this](int k) -> float
			{
				const float den = magnitude[k - 1] - 2.0f * magnitude[k] + magnitude[k + 1];
				if (den >= 0.0f)
					return (float)k;

				const float d = 0.5f * (magnitude[k - 1] - magnitude[k + 1]) / den;
				return k + (d > 0.5f ? 0.5f : (d < -0.5f ? -0.5f : d));
			};

			const int hi = fz + delta + (magnitude[fz + delta + 1] > magnitude[fz + delta] ? 1 : 0);
			center = (magnitude[fz] * (peak(fz) + half_delta) + magnitude[hi] * (peak(hi) - half_delta)) / (magnitude[fz] + magnitude[hi] + 1e-30f);
		}
#endif

		return (fft_length / 2 - center) / 2.0f / fft_length;
	}

	void FreqOffset::Derotate(float f, const CFLOAT32 *src, CFLOAT32 *dst, int len)
	{
		const CFLOAT32 rot_step = std::polar(1.0f, f * 2.0f * PI);

		CFLOAT32 r = rot;
		for (int i = 0; i < len; i++)
		{
			r *= rot_step;
			dst[i] = src[i] * r;
		}

		rot = r / std::abs(r);
		last_f = f;
	}

	FilterBox6::FilterBox6()
	{
		for (int i = 0; i < 32; i++)
			buffer[i] = CFLOAT32(0.0f, 0.0f);
	}

	void FilterBox6::Run(const CFLOAT32 *input, CFLOAT32 *output)
	{
		memcpy(buffer + 16, input, 16 * sizeof(CFLOAT32));

		const CFLOAT32 *ptr = buffer;
		for (int i = 0; i < 16; i++, ptr++)
			*output++ = box6(ptr);

		ptr = input;
		for (int i = 0; i <= BLOCK_SIZE - 17; i++, ptr++)
			*output++ = box6(ptr);

		memcpy(buffer, input + (BLOCK_SIZE - 16), 16 * sizeof(CFLOAT32));
	}

	FilterFL37::FilterFL37(const float *t) : taps(t)
	{
		for (int i = 0; i < 72; i++)
			buffer[i] = 0.0f;
	}

	void FilterFL37::Run(const float *input, float *output)
	{
		memcpy(buffer + 36, input, 36 * sizeof(float));

		const float *ptr = buffer;
		for (int i = 0; i < 36; i++, ptr++)
			*output++ = dot37(ptr, taps);

		ptr = input;
		for (int i = 0; i <= BLOCK_SIZE - 37; i++, ptr++)
			*output++ = dot37(ptr, taps);

		memcpy(buffer, input + (BLOCK_SIZE - 36), 36 * sizeof(float));
	}

	CFLOAT32 PhaseTracker::Rotate90(CFLOAT32 z)
	{
		const float re_in = z.real();
		const float im_in = z.imag();

		const float src_re = (rot & 1) ? im_in : re_in;
		const float src_im = (rot & 1) ? re_in : im_in;

		const CFLOAT32 r(((rot ^ (rot >> 1)) & 1) ? -src_re : src_re,
						 (rot & 2) ? -src_im : src_im);

		rot = (rot + 1) & 3;
		return r;
	}

	int PhaseTracker::Run(CFLOAT32 z, bool training, float *quality)
	{
		z = Rotate90(z);

		const float alpha = training ? weight_train : weight;
		const float beta = 1.0f - alpha;

		const float proj = z.real() * s.real() + z.imag() * s.imag();
		const float d = proj >= 0.0f ? 1.0f : -1.0f;

		s = alpha * s + (beta * d) * z;

		zpos = (zpos + 1u) & 7u;
		zbuf[zpos] = z;
		const CFLOAT32 z_dec = zbuf[(zpos - DELAY) & 7u];
		const float p_dec = z_dec.real() * s.real() + z_dec.imag() * s.imag();

		if (quality)
			*quality = p_dec * p_dec / (norm2(s) + 1e-30f);

		// differential decision (NRZI-style, cancels any 180-degree offset)
		const int decision = p_dec > 0.0f ? 1 : 0;
		const int bit = decision ^ prev_decision;

		prev_decision = decision;
		return bit;
	}

	bool BitPLL::Run(float sample, bool training)
	{
		const int bit = sample > 0.0f ? 1 : 0;

		if (bit != last_bit)
			phase += (0.5f - phase) * (training ? 0.6f : 0.05f);

		last_bit = bit;

		phase += 0.2f;
		if (phase < 1.0f)
			return false;

		phase -= (int)phase;
		return true;
	}

	// octant-reduced polynomial atan2, max error 2e-4 rad
	static inline float atan2_fast(float y, float x)
	{
		const float ax = fabsf(x), ay = fabsf(y);
		const float mx = ax > ay ? ax : ay;
		const float mn = ax > ay ? ay : ax;

		if (mx == 0.0f)
			return 0.0f;

		const float a = mn / mx;
		const float s = a * a;
		float r = ((-0.0464964749f * s + 0.15931422f) * s - 0.327622764f) * s * a + a;

		if (ay > ax)
			r = 1.57079637f - r;
		if (x < 0.0f)
			r = 3.14159274f - r;

		return y < 0.0f ? -r : r;
	}

	void FMDemod::Run(const CFLOAT32 *input, float *output)
	{
		for (int i = 0; i < BLOCK_SIZE; i++)
		{
			const CFLOAT32 p = input[i] * std::conj(prev);
			output[i] = atan2_fast(p.imag(), p.real()) / PI;
			prev = input[i];
		}
	}

	Engine::Engine() : filter37(Filters::Receiver.data())
	{
		for (int i = 0; i < 2 * BLOCK_SIZE; i++)
			raw[i] = CFLOAT32(0.0f, 0.0f);
	}

	bool Engine::midWins(const CFLOAT32 *input) const
	{
		float head = 0.0f, tail = 0.0f; // input[0,256) and input[512,768)

		for (int i = 0; i < BLOCK_SIZE / 2; i++)
		{
			head += norm2(input[i]);
			tail += norm2(input[BLOCK_SIZE + i]);
		}
		return tail > head;
	}

	void Engine::CGF(const CFLOAT32 *input, CFLOAT32 *output, bool busy)
	{
		const bool slot_locked = norm2(slot_ema) >= SLOT_LOCK;
		const int e = (int)(((slot_phase - sample_idx) % SLOT + SLOT) % SLOT);

		ppm_prev = ppm;

		float f;
		if (slot_locked && e < BLOCK_SIZE)
		{
			ppm_split = e;

			fo.Derotate(fo.last_f, input, output, e);
			f = fo.Estimate(input + e);
			fo.Derotate(f, input + e, output + e, BLOCK_SIZE - e);
		}
		else
		{
			ppm_split = 0;

			const int offset = (!busy && midWins(input)) ? BLOCK_SIZE / 2 : 0;
			f = fo.Estimate(input + offset);

			if (busy && fo.prominence < PROMINENCE_GATE)
				f = fo.last_f; // tone gate: hold while a decode is in flight

			fo.Derotate(f, input, output, BLOCK_SIZE);
		}
		ppm = f * 48000.0f / 162.0f;
	}

	void Engine::learnSlotPhase(const AIS::Decoder &d)
	{
		const long long a = d.getStartIdx() - PRE;
		const float th = (float)((a % SLOT + SLOT) % SLOT) * (2.0f * PI / SLOT);

		slot_ema = (1.0f - LEARN_W) * slot_ema + LEARN_W * CFLOAT32(cosf(th), sinf(th));
	
		const float ph = atan2f(slot_ema.imag(), slot_ema.real()) * (SLOT / (2.0f * PI));
		slot_phase = (int)(ph + SLOT + 0.5f) % SLOT;
	}

	void Engine::resetDecoders()
	{
		for (int k = 0; k < N_DECODERS; k++)
			dec[k].reset();
		clearCorrected();
	}

	static inline int countBits(unsigned v)
	{
		int n = 0;
		for (; v; v &= v - 1)
			n++;
		return n;
	}

	void Engine::flipDecisions(int j, const int *pos, unsigned set)
	{
		for (; set; pos++, set >>= 1)
		{
			if (set & 1)
			{
				dec[j].flipBit(*pos);
				dec[j].flipBit(*pos + 2);
			}
		}
	}

	bool Engine::tryCorrection(int j, int len)
	{
		if (len % 8 != 0 || len < 72 + 16)
			return false;

		const float *q = quality[j];
		int weak[MAX_AIS_FRAME_LENGTH];
		for (int i = 0; i < len - 2; i++)
			weak[i] = i;
		std::partial_sort(weak, weak + fix_candidates, weak + len - 2, [q](int a, int b) { return q[a] < q[b]; });

		for (int size = 1; size <= fix_flips; size++)
		{
			unsigned found = 0;
			int passes = 0;
			for (unsigned set = 1; set < (1u << fix_candidates); set++)
			{
				if (countBits(set) != size)
					continue;
				flipDecisions(j, weak, set);
				if (dec[j].checkCorrected(len))
				{
					found = set;
					passes++;
				}
				flipDecisions(j, weak, set);
			}
			if (passes == 1)
			{
				flipDecisions(j, weak, found);
				fixed[j] = size;
			}
			if (passes)
				return passes == 1;
		}
		return false;
	}

	void Engine::voteCorrected(TAG &tag)
	{
		int win = -1, win_n = 0;

		for (int a = 0; a < 5; a++)
		{
			if (!fixed[a])
				continue;
			int n = 0;
			for (int b = 0; b < 5; b++)
				n += fixed[b] && fixed_len[b] == fixed_len[a] && dec[b].sameFrame(dec[a], fixed_len[a]);
			if (n > win_n || (n == win_n && fixed[a] < fixed[win]))
			{
				win = a;
				win_n = n;
			}
		}

		if (win >= 0 && win_n >= fix_agree)
		{
			tag.level = fixed_level[win];
			dec[win].deliver(fixed_len[win], tag);
			learnSlotPhase(dec[win]);
			resetDecoders();
		}
		clearCorrected();
	}

	void Engine::clearCorrected()
	{
		pending = 0;
		for (int k = 0; k < 5; k++)
			fixed[k] = 0;
	}

	void Engine::processBlock(TAG &tag)
	{
		// a sample that is no number would stay in the phase trackers for good: its block counts as silence
		float power = 0.0f;
		for (int i = 0; i < BLOCK_SIZE; i++)
			power += norm2(raw[BLOCK_SIZE + i]);
		if (!isFinite(power))
			std::fill(raw + BLOCK_SIZE, raw + 2 * BLOCK_SIZE, CFLOAT32(0.0f, 0.0f));

		slot_ema *= 0.9999f; // slot predictor forgets in ~25 s of silence

		bool busy = false;
		for (int j = 0; j < 5; j++)
			busy |= dec[j].getState() != AIS::State::TRAINING;

		CGF(raw, freq_corrected, busy);

		// FM Decoder
		filter6.Run(freq_corrected, coh_filtered);
		fm_demod.Run(raw, fm_demodulated);

		// Coherent Decoder
		filter37.Run(fm_demodulated, fm_filtered + FM_HIST);

		float fm_sum = 0.0f;
		for (int k = 0; k < FM_WINDOW; k++)
			fm_sum += fm_filtered[k];

		tag.ppm = ppm_prev;
		float block_power = 0.0f;

		for (int i = 0; i < BLOCK_SIZE; i++)
		{
			if (i == ppm_split)
				tag.ppm = ppm;

			tag.sample_idx = sample_idx++;

			// Coherent decoder
			const AIS::State before = dec[di].getState();
			const int bit = trk[di].Run(coh_filtered[i], before == AIS::State::TRAINING,
										before == AIS::State::DATAFCS ? &quality[di][dec[di].getPosition()] : nullptr);

			tag.sample_lvl = norm2(coh_filtered[i]);
			block_power += tag.sample_lvl;

			if (dec[di].Run(bit ? 1.0f : -1.0f, tag) == AIS::State::FOUNDMESSAGE)
			{
				learnSlotPhase(dec[di]);
				resetDecoders();
			}
			else
			{
				const int len = dec[di].takeFailedLength();
				if (len > 0 && tryCorrection(di, len))
				{
					fixed_len[di] = len;
					fixed_level[di] = tag.level;
					if (!pending)
						pending = 5;
				}
			}
			if (pending > 0 && --pending == 0)
				voteCorrected(tag);

			// FM decoder
			const bool fm_training = dec[FM_DEC].getState() == AIS::State::TRAINING;
			if (fm_training)
				fm_centre = fm_sum * (1.0f / FM_WINDOW);
			fm_sum += fm_filtered[i + FM_WINDOW] - fm_filtered[i];
			const float fm = fm_filtered[i + FM_HIST - FM_DELAY] - fm_centre;
			if (fm_pll.Run(fm, fm_training))
				if (dec[FM_DEC].Run(fm, tag) == AIS::State::FOUNDMESSAGE)
					resetDecoders();

			di = di + 1 == 5 ? 0 : di + 1;
		}

		memmove(raw, raw + BLOCK_SIZE, BLOCK_SIZE * sizeof *raw);
		memmove(fm_filtered, fm_filtered + BLOCK_SIZE, FM_HIST * sizeof *fm_filtered);

		if (block_power > BLOCK_SIZE * 1e-12f && noise.Add(10.0f * log10f(block_power / BLOCK_SIZE)))
			reportNoise(tag);
	}

	void Engine::reportNoise(TAG &tag)
	{
		AIS::Metric m;
		m.channel = channel;
		m.window = NoiseFloor::SECONDS;
		m.unit = "dBFS";
		const auto send = [&](int key, float value)
		{
			m.key = key;
			m.value = value;
			outMetric.Send(&m, 1, tag);
		};
		send(AIS::KEY_NOISE_FLOOR, noise.level);
		if (noise.load >= 0.0f)
			send(AIS::KEY_CHANNEL_LOAD, noise.load);
		send(AIS::KEY_PEAK, noise.peak);
	}

	bool NoiseFloor::Add(float x)
	{
		static const float share[5] = {0.0f, 0.05f, 0.1f, 0.55f, 1.0f};
		static const float LOAD_DB = 6.0f;

		if (have_level && x > point + LOAD_DB)
			above++;

		if (count < 5)
		{
			int i = count;
			for (; i > 0 && q[i - 1] > x; i--)
				q[i] = q[i - 1];
			q[i] = x;
			n[count] = count + 1;
			count++;
			return false;
		}

		int k;
		if (x < q[0])
		{
			q[0] = x;
			k = 0;
		}
		else if (x >= q[4])
		{
			q[4] = x;
			k = 3;
		}
		else
			for (k = 0; x >= q[k + 1]; k++)
				;
		for (int i = k + 1; i < 5; i++)
			n[i]++;
		count++;

		for (int i = 1; i <= 3; i++)
		{
			const float off = 1.0f + (float)(count - 1) * share[i] - (float)n[i];
			if ((off >= 1.0f && n[i + 1] - n[i] > 1) || (off <= -1.0f && n[i - 1] - n[i] < -1))
			{
				const int d = off > 0.0f ? 1 : -1;
				const float up = (q[i + 1] - q[i]) / (float)(n[i + 1] - n[i]);
				const float down = (q[i] - q[i - 1]) / (float)(n[i] - n[i - 1]);
				float h = q[i] + (float)d / (float)(n[i + 1] - n[i - 1]) * ((float)(n[i] - n[i - 1] + d) * up + (float)(n[i + 1] - n[i] - d) * down);
				if (!(q[i - 1] < h && h < q[i + 1]))
					h = q[i] + (d > 0 ? up : -down);
				q[i] = h;
				n[i] += d;
			}
		}

		if (count < BLOCKS)
			return false;

		load = have_level ? 100.0f * (float)above / BLOCKS : -1.0f;
		point = q[2];
		const float busy = load > 0.0f ? load : 0.0f;
		const float below = 0.553f - 0.00249f * busy - 0.0000525f * busy * busy;
		level = point + (below > 0.0f ? below : 0.0f);
		peak = q[4];
		have_level = true;
		count = 0;
		above = 0;
		return true;
	}

	void Engine::Receive(const CFLOAT32 *data, int len, TAG &tag)
	{
		while (len > 0)
		{
			const int n = MIN(BLOCK_SIZE - fill, len);

			memcpy(raw + BLOCK_SIZE + fill, data, n * sizeof(CFLOAT32));

			fill += n;
			data += n;
			len -= n;

			if (fill == BLOCK_SIZE)
			{
				processBlock(tag);
				fill = 0;
			}
		}
	}
}
