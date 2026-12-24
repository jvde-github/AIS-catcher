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

#include "NMEA.h"
#include "Parse.h"
#include "Convert.h"
#include "Helper.h"
#include "SWAR.h"
#include "Logger.h"
#include <climits>
#include <cmath>
#include <cstdint>

namespace AIS
{
	// Accept upstream timestamps only between 2000-01-01 and 2050-01-01, otherwise treat as unset (#596).
	static inline int64_t validTOA(int64_t toa_ns)
	{
		return (toa_ns > 946684800000000000LL && toa_ns < 2524608000000000000LL) ? toa_ns : 0;
	}

	// decimal seconds to the microsecond: a double holds about 0.24 us today, finer digits
	// would be noise. Exact times come as toa_ns
	static inline int64_t toaFromSeconds(double s)
	{
		if (!(s > 0 && s < 9e9))
			return 0;
		double whole = std::floor(s);
		return validTOA((int64_t)whole * 1000000000LL + (int64_t)std::llround((s - whole) * 1e6) * 1000);
	}

	static inline int64_t toaFromMicros(int64_t us)
	{
		return (us > 0 && us < 9000000000000000LL) ? validTOA(us * 1000) : 0;
	}

	// toa_ns: an integer, or a string of digits from senders whose numbers are doubles
	static int64_t toaFromNanos(const JSON::Value &v)
	{
		if (v.isInt())
			return validTOA(v.getInt64());

		const std::string &s = v.getString();
		if (s.empty() || s.size() > 19)
			return 0;
		int64_t ns = 0;
		for (char c : s)
		{
			if (c < '0' || c > '9' || ns > (INT64_MAX - (c - '0')) / 10)
				return 0;
			ns = ns * 10 + (c - '0');
		}
		return validTOA(ns);
	}

	void NMEA::reset()
	{
		state = ParseState::FIND_START;
		line.clear();
	}

	void NMEA::clean(const AIVDM &ref)
	{
		auto i = queue.begin();
		uint64_t now = (uint64_t)rxtime_cache;
		while (i != queue.end())
		{
			if (ref.match_key == i->match_key || (i->timestamp + 3 < now))
				i = queue.erase(i);
			else
				i++;
		}
	}

	int NMEA::search()
	{
		for (auto it = queue.rbegin(); it != queue.rend(); it++)
			if (matches(aivdm, *it))
				return it->number;
		return 0;
	}

	void NMEA::initMsg(char channel, int src, int64_t toa, long long start_idx, long long end_idx)
	{
		msg.clear();
		msg.setRxTimeUnix(rxtime_cache);
		msg.setTOA(toa);
		msg.setOrigin(channel, src, own_mmsi);
		msg.setStartIdx(start_idx);
		msg.setEndIdx(end_idx);
	}

	void NMEA::setStamp(bool)
	{
		static bool warned = false;
		if (!warned)
		{
			Warning() << "NMEA: 'stamp' setting is deprecated and ignored: rxtime is always stamped on receive; upstream time is captured in 'toa'";
			warned = true;
		}
	}

	void NMEA::assembleAIS(TAG &tag)
	{
		int src = (station_fixed || mctx.station == -1) ? station : mctx.station;

		// Multi-part: check sequence continuity
		int result = search();
		if (aivdm.number != result + 1)
		{
			clean(aivdm);
			if (aivdm.number != 1)
				return;
		}

		if (queue.size() >= 64)
			queue.erase(queue.begin());
		queue.push_back(aivdm);

		if (aivdm.number != aivdm.count)
			return;

		// All parts collected — assemble and send
		initMsg(aivdm.channel(), src, mctx.toa);

		int parts = 0;
		msg.beginNMEA();
		for (auto &it : queue)
		{
			if (matches(aivdm, it))
			{
				tag.quality |= it.message_quality;
				addline(it);
				if (!cfg_regenerate)
					msg.pushNMEA(it.sentence);
				parts++;
			}
		}

		if (parts == aivdm.count && msg.validate(tag))
		{
			if (cfg_regenerate)
				msg.buildNMEA(tag, aivdm.match_key & 0x0F);
			Send(&msg, 1, tag);
		}
		else
			warnAIS(WARN_INVALID_MSG, "invalid message", aivdm.sentence.data(), (int)aivdm.sentence.size());

		clean(aivdm);
	}

	void NMEA::addline(const AIVDM &a)
	{
		msg.appendPayload(a.sentence.data() + a.data_offset, a.data_len);
		if (a.count == a.number)
			msg.reduceLength(a.fillbits);
	}

	void NMEA::split(const std::string &s, size_t offset /*= 0*/)
	{
		splitStr = &s;
		splitCount = 0;
		splitDelim[0] = (int)offset - 1;

		const char *ptr = s.data() + offset + 1;
		const char *end = s.data() + s.size();

		// Phase 1: scan size_t words for '*' to find checksum boundary
		// and accumulate XOR checksum, while recording comma positions
		size_t cs_accum = 0;
		const char *p = ptr;
		constexpr size_t mask_star = SWAR::mask('*');
		constexpr size_t mask_comma = SWAR::mask(',');

		// Process size_t-aligned chunks
		while (p + sizeof(size_t) <= end && splitCount < 16)
		{
			size_t word;
			memcpy(&word, p, sizeof(size_t));

			// Check for '*' in this word
			if (SWAR::has_byte(word, mask_star))
				break;

			// Accumulate checksum (all bytes before '*')
			cs_accum ^= word;

			// Check for commas in this word
			if (SWAR::has_byte(word, mask_comma))
			{
				for (size_t j = 0; j < sizeof(size_t) && splitCount < 16; j++)
				{
					if (p[j] == ',')
						splitDelim[++splitCount] = (int)(p - s.data() + j);
				}
			}

			p += sizeof(size_t);
		}

		// Fold the size_t XOR accumulator down to a single byte
		int cs = 0;
		for (size_t k = 0; k < sizeof(size_t); k++)
			cs ^= (int)((cs_accum >> (k * 8)) & 0xFF);

		// Byte-at-a-time tail (remainder + everything after the break)
		bool past_star = false;
		for (; p < end && splitCount < 16; p++)
		{
			char c = *p;
			if (c == '*')
			{
				past_star = true;
				continue;
			}
			if (!past_star)
				cs ^= c;
			if (c == ',')
				splitDelim[++splitCount] = (int)(p - s.data());
		}

		splitChecksum = cs;
		splitDelim[++splitCount] = (int)s.size();
	}

	static bool parse_uint(const char *p, int len, int64_t &out)
	{
		if (len <= 0 || len > 18)
			return false;
		int64_t v = 0;
		for (int i = 0; i < len; i++)
		{
			if (p[i] < '0' || p[i] > '9')
				return false;
			v = v * 10 + (p[i] - '0');
		}
		out = v;
		return true;
	}

	int NMEA::partInt(int i) const
	{
		const char *p = partPtr(i);
		int len = partLen(i);
		bool neg = (len > 0 && p[0] == '-');
		int64_t v;
		if (!parse_uint(p + neg, len - neg, v) || v > INT_MAX)
			return 0;
		return neg ? -(int)v : (int)v;
	}

	// stackoverflow variant (need to find the reference)
	double NMEA::GpsToDecimal(const char *nmeaPos, int nmeaLen, char quadrant, bool &error)
	{
		double v = 0;
		if (nmeaPos && nmeaLen > 5)
		{
			char integerPart[3 + 1];
			int digitCount = (nmeaPos[4] == '.' ? 2 : 3);
			memcpy(integerPart, nmeaPos, digitCount);
			integerPart[digitCount] = 0;
			nmeaPos += digitCount;

			int degrees = atoi(integerPart);
			if (degrees == 0 && integerPart[0] != '0')
			{
				error |= true;
				return 0;
			}

			double minutes = atof(nmeaPos);
			if ((minutes == 0 && nmeaPos[0] != '0') || minutes >= 60.0)
			{
				error |= true;
				return 0;
			}

			v = degrees + minutes / 60.0;

			double limit = (quadrant == 'N' || quadrant == 'S') ? 90.0 : 180.0;
			if (!isFinite(v) || v < 0.0 || v > limit)
			{
				error |= true;
				return 0;
			}

			if (quadrant == 'W' || quadrant == 'S')
				v = -v;
		}
		else
			error = true;
		return v;
	}

	bool NMEA::processGPS(const std::string &s, TAG &tag, const char *name,
						  int min_fields, int max_fields,
						  int lat_idx, int ns_idx, int lon_idx, int ew_idx,
						  int fix_idx, int status_idx)
	{
		if (!cfg_GPS)
			return true;

		split(s);

		if (splitCount < min_fields || splitCount > max_fields)
		{
			if (shouldWarn(WARN_GPS_FIELD_COUNT))
				Warning() << name << ": expected " << min_fields << " fields, got " << splitCount;
			return false;
		}

		int last = splitCount - 1;
		int checksum = partLen(last) > 2 ? (hexDigitValue(partAt(last, partLen(last) - 2)) * 16) | hexDigitValue(partAt(last, partLen(last) - 1)) : -1;
		if (checksum != splitChecksum)
		{
			if (shouldWarn(WARN_GPS_CHECKSUM))
				Warning() << name << ": checksum mismatch";
			if (cfg_crc_check)
				return false;
		}

		// GGA fix quality: accept 1 (GPS), 2 (DGPS), 3 (PPS), 4 (RTK fixed), 5 (RTK float); 0 (invalid),
		// 6 (dead reckoning), 7 (manual) and 8 (simulation) are not measured positions.
		if (fix_idx >= 0)
		{
			int fix = partInt(fix_idx);
			if (fix < 1 || fix > 5)
				return false;
		}

		// A/V status flag (RMC/GLL): a GNSS without a fix still outputs its
		// last stored position flagged 'V' — must not be applied.
		if (status_idx >= 0 && (partEmpty(status_idx) || partAt(status_idx, 0) != 'A'))
			return false;

		if (partEmpty(ns_idx) || partEmpty(ew_idx))
			return false;

		bool error = false;
		double lat = GpsToDecimal(partPtr(lat_idx), partLen(lat_idx), partAt(ns_idx, 0), error);
		double lon = GpsToDecimal(partPtr(lon_idx), partLen(lon_idx), partAt(ew_idx, 0), error);

		if (error)
		{
			if (shouldWarn(WARN_GPS_COORDS))
				Warning() << name << ": invalid coordinates";
			return false;
		}

		sendGPS(GPS(lat, lon, s, false), tag);
		return true;
	}

	bool NMEA::processAIS(const char *data, int len, TAG &tag)
	{
		if (len < 18 || (data[0] != '$' && data[0] != '!'))
			return false;

		const char *p = data;

		if (memcmp(p + 3, "VDM", 3) != 0 && memcmp(p + 3, "VDO", 3) != 0)
			return true;

		char t1 = p[1], t2 = p[2];
		if (!(t1 >= 'A' && t1 <= 'Z') || (!(t2 >= 'A' && t2 <= 'Z') && !(t2 >= '0' && t2 <= '9')))
		{
			warnAIS(WARN_AIS_TALKER, "invalid talker ID", data, len);
			return false;
		}

		if (p[6] != ',' || p[8] != ',' || p[10] != ',' || p[7] < '1' || p[7] > '9' || p[9] < '1' || p[9] > '9')
		{
			warnAIS(WARN_AIS_HEADER, "malformed header", data, len);
			return false;
		}

		// Parse from back: ,F*HH
		const char *end = p + len;
		if (!isHexDigit(end[-1]) || !isHexDigit(end[-2]) || end[-3] != '*' || end[-5] != ',')
		{
			warnAIS(WARN_AIS_TAIL, "malformed tail", data, len);
			return false;
		}
		int checksum = (hexDigitValue(end[-2]) * 16) | hexDigitValue(end[-1]);
		char fillbits_ch = end[-4];
		if (fillbits_ch < '0' || fillbits_ch > '5')
		{
			warnAIS(WARN_AIS_FILLBITS, "invalid fillbits", data, len);
			return false;
		}

		// Fields 3 (ID) and 4 (channel): 0 or 1 char each
		const char *q = p + 11;
		char id_ch = 0;
		if (*q != ',')
			id_ch = *q++;
		if (*q != ',' || (id_ch && !isdigit((unsigned char)id_ch)))
		{
			warnAIS(WARN_AIS_ID, "invalid ID field", data, len);
			return false;
		}
		q++;

		char channel_ch = '?';
		// the sentence goes out as it came, inside JSON too: only a letter or digit stands here
		if (*q != ',')
		{
			channel_ch = *q++;
			if (!isalnum((unsigned char)channel_ch))
			{
				warnAIS(WARN_AIS_CHANNEL, "invalid channel field", data, len);
				return false;
			}
		}

		if (*q != ',')
		{
			warnAIS(WARN_AIS_CHANNEL, "invalid channel field", data, len);
			return false;
		}
		q++;

		const char *payload_end = end - 5;
		if (q > payload_end)
		{
			warnAIS(WARN_AIS_PAYLOAD, "empty payload", data, len);
			return false;
		}

		// Valid AIS payload bytes: [0x30..0x57] or [0x60..0x77]. Bitwise | (not ||)
		// keeps this branchless so GCC can auto-vectorize.
		for (const char *r = q; r < payload_end; r++)
		{
			unsigned c = (unsigned char)*r;
			unsigned ok = ((c - '0') < 0x28u) | ((c - '`') < 0x18u);
			if (!ok)
			{
				if (c == ',')
					warnAIS(WARN_AIS_PAYLOAD, "too many parts", data, len);
				else
					warnAIS(WARN_AIS_PAYLOAD, "invalid payload character", data, len);
				return false;
			}
		}

		// SWAR XOR checksum over [p+1, end-3).
		size_t cs_acc = 0;
		const char *r = p + 1;
		const char *cs_end = end - 3;
		while (r + sizeof(size_t) <= cs_end)
		{
			size_t w;
			memcpy(&w, r, sizeof(w));
			cs_acc ^= w;
			r += sizeof(size_t);
		}

#if SIZE_MAX > 0xFFFFFFFFu
		cs_acc ^= cs_acc >> 32;
#endif
		cs_acc ^= cs_acc >> 16;
		cs_acc ^= cs_acc >> 8;
		int cs = (int)(cs_acc & 0xFF);
		while (r < cs_end)
			cs ^= *r++;

		int src = (station_fixed || mctx.station == -1) ? station : mctx.station;
		int fillbits = fillbits_ch - '0';
		uint16_t message_quality = 0;

		if (checksum != cs)
		{
			warnAIS(WARN_NMEA_CHECKSUM, "checksum mismatch", data, len);
			if (cfg_crc_check)
				return true;
			message_quality = MESSAGE_QUALITY_CHECKSUM;
		}

		// Single-part: decode and send directly, no aivdm construction
		if (p[7] == '1')
		{
			tag.quality |= message_quality;

			initMsg(channel_ch, src, mctx.toa, mctx.ssc, mctx.ssc + mctx.sl);
			msg.appendPayload(q, (int)(payload_end - q));
			msg.reduceLength(fillbits);

			if (msg.validate(tag))
			{
				if (cfg_regenerate)
					msg.buildNMEA(tag);
				else
				{
					msg.beginNMEA();
					msg.pushNMEA(data, len);
				}
				Send(&msg, 1, tag);
			}
			else
				warnAIS(WARN_INVALID_MSG, "invalid message", data, len);
			return true;
		}

		// Multi-part: construct aivdm and hand off to fragment assembler
		aivdm.reset(rxtime_cache);
		aivdm.count = p[7] - '0';
		aivdm.number = p[9] - '0';
		uint8_t id = id_ch ? (id_ch - '0') : 0;

		if (mctx.groupId != 0)
			aivdm.match_key = (1u << 31) | ((uint32_t)(mctx.groupId & 0x7FFF) << 16) | ((uint32_t)(uint8_t)channel_ch << 8) | (uint32_t)(id & 0x0F);
		else
			aivdm.match_key = ((uint32_t)(uint8_t)t1 << 24) | ((uint32_t)(uint8_t)t2 << 16) | ((uint32_t)(uint8_t)channel_ch << 8) | ((uint32_t)aivdm.count << 4) | id;

		aivdm.data_offset = (int)(q - data);
		aivdm.data_len = (int)(payload_end - q);
		aivdm.fillbits = fillbits;
		aivdm.message_quality = message_quality;

		splitChecksum = cs;
		aivdm.sentence.assign(data, len);

		assembleAIS(tag);
		return true;
	}

	static double number(const JSON::Value &v, double missing)
	{
		return v.isFloat() ? v.getFloat() : v.isInt() ? (double)v.getInt() : missing;
	}

	static int integer(const JSON::Value &v, int missing)
	{
		const double d = number(v, missing);
		return d > INT_MIN && d < INT_MAX ? (int)d : missing;
	}

	void NMEA::processJSONsentence(TAG &tag)
	{
		tag.clear();
		mctx.reset();

		if (line[0] != '{')
			return;

		try
		{
			parser.parse_into(jsonDoc, line);

			enum
			{
				CLS_UNKNOWN,
				CLS_AIS,
				CLS_TPV,
				CLS_SKY,
				CLS_ERROR,
				CLS_WARNING,
				CLS_INFO,
				CLS_METRIC
			} cls = CLS_UNKNOWN;
			enum
			{
				DEV_UNKNOWN,
				DEV_AIS_CATCHER,
				DEV_DAISY_CATCHER
			} dev = DEV_UNKNOWN;

			bool uuid_match = uuid.empty();
			const std::string *message = nullptr;
			const std::string *topic = nullptr;
			const JSON::JSON *payload = nullptr;
			const JSON::Value *nmea_array = nullptr;
			double tpv_lat = 0, tpv_lon = 0;
			bool has_lat = false, has_lon = false;
			const JSON::Value *satellites = nullptr;
			const std::string *tpv_time = nullptr;
			float hdop = -1;

			// the most exact upstream time wins, whatever the order of the fields
			int toa_rank = 0;
			auto offerTOA = [&](int rank, int64_t ns)
			{
				if (rank > toa_rank && ns)
				{
					mctx.toa = ns;
					toa_rank = rank;
				}
			};

			for (const auto &p : jsonDoc.getMembers())
			{
				switch (p.Key())
				{
				case AIS::KEY_CLASS:
				{
					const auto &s = p.Get().getString();
					if (s == "AIS")
						cls = CLS_AIS;
					else if (s == "TPV")
						cls = CLS_TPV;
					else if (s == "SKY")
						cls = CLS_SKY;
					else if (s == "error")
						cls = CLS_ERROR;
					else if (s == "warning")
						cls = CLS_WARNING;
					else if (s == "info")
						cls = CLS_INFO;
					else if (s == "metric")
						cls = CLS_METRIC;
					break;
				}
				case AIS::KEY_UUID:
					if (!uuid.empty())
						uuid_match = (p.Get().getString() == uuid);
					break;
				case AIS::KEY_DEVICE:
				{
					const auto &s = p.Get().getString();
					if (s == "AIS-catcher")
						dev = DEV_AIS_CATCHER;
					else if (s == "dAISy-catcher")
						dev = DEV_DAISY_CATCHER;
					break;
				}
				case AIS::KEY_SIGNAL_POWER:
				case AIS::KEY_DBM:
				case AIS::KEY_RSSI:
					tag.level = p.Get().getFloat(LEVEL_UNDEFINED);
					break;
				case AIS::KEY_QUALITY:
					tag.quality |= (uint16_t)p.Get().getInt();
					break;
				case AIS::KEY_PPM:
				case AIS::KEY_FO:
					tag.ppm = p.Get().getFloat(PPM_UNDEFINED);
					break;
				case AIS::KEY_RXUXTIME:
					offerTOA(1, toaFromSeconds(p.Get().getFloat()));
					break;
				case AIS::KEY_TOA:
					offerTOA(2, toaFromSeconds(p.Get().getFloat()));
					break;
				case AIS::KEY_TOA_NS:
					offerTOA(3, toaFromNanos(p.Get()));
					break;
				case AIS::KEY_STATION_ID:
					mctx.station = p.Get().getInt();
					break;
				case AIS::KEY_VERSION:
					tag.version = p.Get().getInt();
					break;
				case AIS::KEY_HARDWARE:
					tag.hardware = p.Get().getString();
					break;
				case AIS::KEY_DRIVER:
					tag.driver = (Type)p.Get().getInt();
					break;
				case AIS::KEY_SAMPLE_START_COUNT:
					mctx.ssc = p.Get().getInt();
					break;
				case AIS::KEY_SAMPLE_LENGTH:
					mctx.sl = p.Get().getInt();
					break;
				case AIS::KEY_IPV4:
					tag.ipv4 = p.Get().getInt();
					break;
				case AIS::KEY_TOPIC:
					topic = &p.Get().getString();
					break;
				case AIS::KEY_STATION:
				case AIS::KEY_API_KEY:
					if (p.Get().isObject())
						payload = &p.Get().getObject();
					break;
				case AIS::KEY_MESSAGE:
					message = &p.Get().getString();
					break;
				case AIS::KEY_NMEA:
					if (p.Get().isArray())
						nmea_array = &p.Get();
					break;
				case AIS::KEY_LAT:
					tpv_lat = number(p.Get(), 0);
					has_lat = true;
					break;
				case AIS::KEY_LON:
					tpv_lon = number(p.Get(), 0);
					has_lon = true;
					break;
				case AIS::KEY_GPSD_SATELLITES:
					if (p.Get().isArray())
						satellites = &p.Get();
					break;
				case AIS::KEY_GPSD_HDOP:
					hdop = (float)number(p.Get(), -1);
					break;
				case AIS::KEY_GPSD_MODE:
					gpsd_mode = integer(p.Get(), 0);
					break;
				case AIS::KEY_GPSD_TIME:
					if (p.Get().isString())
						tpv_time = &p.Get().getString();
					break;
				}
			}

			// an out of range figure, as 1e999, adds up to NaN
			if (!isFinite(tag.level) || tag.level < -1000 || tag.level > 1000)
				tag.level = LEVEL_UNDEFINED;
			if (!isFinite(tag.ppm) || tag.ppm < -1000 || tag.ppm > 1000)
				tag.ppm = PPM_UNDEFINED;

			bool known_dev = (dev == DEV_AIS_CATCHER || dev == DEV_DAISY_CATCHER);

			if (cls == CLS_AIS && known_dev && uuid_match && nmea_array)
			{
				mctx.groupId = 0;
				queue.clear();
				for (const auto &v : nmea_array->getArray())
				{
					const std::string &vs = v.getString();
					processAIS(vs.data(), (int)vs.size(), tag);
				}
			}

			if (known_dev && message && !message->empty())
			{
				auto driver = Util::Parse::DeviceTypeString(tag.driver);
				// the sender's text: one short line, nothing for a terminal to act on
				std::string text = message->substr(0, 256);
				for (char &ch : text)
					if ((unsigned char)ch < 0x20 || ch == 0x7f)
						ch = ' ';
				if (cls == CLS_ERROR)
					Error() << "[" << driver << "]: " << text;
				else if (cls == CLS_WARNING)
					Warning() << "[" << driver << "]: " << text;
				else
					Info() << "[" << driver << "]: " << text;
			}

			// a control line, read where CONTROL is on: the topic names the object beside it, a station or a key
			if (cfg_control && topic && payload && uuid_match && (*topic == "station" || *topic == "key"))
			{
				Control ctl;
				ctl.topic = *topic == "station" ? AIS::KEY_STATION : AIS::KEY_API_KEY;
				ctl.payload = payload;
				outControl.Send(&ctl, 1, tag);
			}

			if (cls == CLS_METRIC && uuid_match)
				processMetric(jsonDoc.root, tag);

			// gpsd repeats the TPV as each sentence comes in: a new time opens the next cycle
			if (cls == CLS_TPV && cfg_GPS && tpv_time && *tpv_time != gpsd_time)
			{
				gpsd_time = *tpv_time;
				sendSKY(tag);
			}

			if (cls == CLS_TPV && cfg_GPS && has_lat && has_lon && isValidCoord(tpv_lat, tpv_lon))
			{
				GPS gps(tpv_lat, tpv_lon, line, true);
				outGPS.Send(&gps, 1, tag);
			}

			// gpsd's sky: the satellites only every few reports, the rest carry the precision alone,
			// and one of those, or a sky smaller than the last, closes the cycle too
			if (cls == CLS_SKY && cfg_GPS)
			{
				if (!satellites || satellites->getArray().size() < gpsd_sky.satellites.size())
					sendSKY(tag);
				if (satellites)
					processSKY(*satellites, hdop);
			}
		}
		catch (std::exception const &e)
		{
			if (shouldWarn(WARN_JSON_PARSE))
				Warning() << "JSON: " << e.what();
		}
	}

	bool NMEA::processBinaryPacket(TAG &tag)
	{
		tag.clear();

		size_t idx = 0;
		size_t plen = line.length();

		// Returns 0..255 on success, -1 on EOF, -2 on bad 0xad escape.
		auto getByte = [&]() -> int
		{
			if (idx >= plen)
				return -1;
			uint8_t byte = line[idx++];
			if (byte != 0xad)
				return byte;
			if (idx >= plen)
				return -1;
			switch ((uint8_t)line[idx++])
			{
			case 0xae: return '\n';
			case 0xaf: return '\r';
			case 0xad: return 0xad;
			default:   return -2;
			}
		};

		auto warnFail = [&](int v, const char *ctx)
		{
			if (shouldWarn(WARN_BINARY_SHORT))
				Warning() << "binary: " << (v == -1 ? "packet too short" : "bad escape") << ctx;
		};

		int v;
		if ((v = getByte()) != 0xac)
		{
			if (v < 0) warnFail(v, "");
			else if (shouldWarn(WARN_BINARY_SHORT)) Warning() << "binary: invalid header";
			return false;
		}
		if ((v = getByte()) != 0x00)
		{
			if (v < 0) warnFail(v, "");
			else if (shouldWarn(WARN_BINARY_SHORT)) Warning() << "binary: invalid header";
			return false;
		}

		v = getByte();
		if (v < 0) { warnFail(v, " in flags"); return false; }
		uint8_t flags = (uint8_t)v;

		uint64_t timestamp = 0;
		for (int i = 0; i < 8; i++)
		{
			v = getByte();
			if (v < 0) { warnFail(v, " in timestamp"); return false; }
			timestamp = (timestamp << 8) | v;
		}

		if (flags & 0x01)
		{
			int h = getByte(), l = getByte(), p = getByte();
			if ((h | l | p) < 0) { warnFail(h < 0 ? h : (l < 0 ? l : p), " in signal info"); return false; }
			tag.level = (int16_t)((h << 8) | l) / 10.0f;
			tag.ppm = (int8_t)p / 10.0f;
		}

		int src = station;
		if (flags & 0x04)
		{
			uint32_t id = 0;
			for (int i = 0; i < 4; i++)
			{
				v = getByte();
				if (v < 0) { warnFail(v, " in station id"); return false; }
				id = (id << 8) | (uint32_t)v;
			}
			if (!station_fixed)
				src = (int)id;
			// a multiplexed frame says nothing about the sender's software or hardware
			tag.version = 0;
			tag.driver = Type::NONE;
			tag.hardware.clear();
		}
		if (flags & 0x10)
		{
			int h = getByte(), l = getByte();
			if ((h | l) < 0) { warnFail(h < 0 ? h : l, " in quality"); return false; }
			tag.quality = (uint16_t)((h << 8) | l);
		}

		int ch = getByte(), lh = getByte(), ll = getByte();
		if ((ch | lh | ll) < 0) { warnFail(ch < 0 ? ch : (lh < 0 ? lh : ll), " in header"); return false; }
		int length_bits = (lh << 8) | ll;

		if (length_bits <= 0 || length_bits > MAX_AIS_LENGTH)
		{
			if (shouldWarn(WARN_BINARY_LENGTH))
				Warning() << "binary: invalid message length " << length_bits;
			return false;
		}

		bool valid_channel = (ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9') || ch == '?';
		if (!valid_channel)
		{
			if (shouldWarn(WARN_BINARY_SHORT))
				Warning() << "binary: invalid channel byte " << ch;
			return false;
		}

		// the sender's time of arrival (Message::getBinaryNMEA): nanoseconds when flag 0x20 is set,
		// from senders before it the sender's own stamp in microseconds
		initMsg((char)ch, src, (flags & 0x20) ? validTOA((int64_t)timestamp) : toaFromMicros((int64_t)timestamp));

		int nbytes = (length_bits + 7) / 8;

		// No 0xad in the region means the next nbytes bytes are the literal payload.
		if (idx + (size_t)nbytes <= plen && !std::memchr(line.data() + idx, 0xad, nbytes))
		{
			msg.setBytes((const uint8_t *)line.data() + idx, nbytes);
			idx += nbytes;
		}
		else
		{
			for (int i = 0; i < nbytes; i++)
			{
				v = getByte();
				if (v < 0) { warnFail(v, " in payload"); return false; }
				msg.setByteRaw(i, (uint8_t)v);
			}
		}
		msg.setLength(length_bits);

		if (flags & 0x02)
		{
			uint16_t calc_crc = Util::Helper::CRC16((const uint8_t *)line.data(), idx);
			int ch2 = getByte(), cl2 = getByte();
			if ((ch2 | cl2) < 0) { warnFail(ch2 < 0 ? ch2 : cl2, " in CRC"); return false; }
			uint16_t recv_crc = (ch2 << 8) | cl2;
			if (recv_crc != calc_crc)
			{
				if (shouldWarn(WARN_BINARY_CRC))
					Warning() << "binary: CRC mismatch";
				if (cfg_crc_check)
					return false;
				tag.quality |= MESSAGE_QUALITY_CHECKSUM;
			}
		}

		if (!msg.validate(tag))
		{
			if (shouldWarn(WARN_BINARY_VALIDATION))
				Warning() << "binary: message validation failed (type " << msg.type() << ", length " << msg.getLength() << ")";
			return false;
		}
		msg.buildNMEA(tag);
		Send(&msg, 1, tag);
		return true;
	}

	bool NMEA::parseTagBlock(const std::string &s, int &nmeaStart)
	{
		// Format: \s:source,c:timestamp,g:seq-total-id*checksum\!AIVDM,...
		const char *data = s.data();
		int len = (int)s.size();

		int tagEnd = 1;
		while (tagEnd < len && data[tagEnd] != '\\')
			tagEnd++;
		if (tagEnd >= len)
		{
			if (shouldWarn(WARN_TAG_NO_CLOSE))
				Warning() << "tag block: no closing backslash [" << s << "]";
			return false;
		}

		nmeaStart = tagEnd + 1;
		if (nmeaStart >= len)
		{
			if (shouldWarn(WARN_TAG_NO_NMEA))
				Warning() << "tag block: no NMEA sentence after tag block";
			return false;
		}

		const char *p = data + 1;
		const char *pEnd = data + tagEnd;

		// Find checksum '*' from the end
		const char *star = pEnd;
		while (star > p && star[-1] != '*')
			star--;

		const char *contentEnd = pEnd;
		if (star > p)
		{
			star--;
			contentEnd = star;

			if (star + 3 <= pEnd)
			{
				int expected = (hexDigitValue(star[1]) * 16) | hexDigitValue(star[2]);
				int actual = 0;
				for (const char *q = p; q < star; q++)
					actual ^= *q;
				if (expected != actual)
				{
					if (shouldWarn(WARN_TAG_CHECKSUM))
						Warning() << "tag block: checksum mismatch";
					if (cfg_crc_check)
						return false;
				}
			}
		}

		// Parse comma-delimited fields via pointer walk
		const char *field = p;
		while (field < contentEnd)
		{
			const char *fEnd = field;
			while (fEnd < contentEnd && *fEnd != ',')
				fEnd++;

			int fLen = (int)(fEnd - field);
			if (fLen >= 3 && field[1] == ':')
			{
				const char *val = field + 2;
				int vLen = fLen - 2;

				switch (field[0])
				{
				case 's':
				{
					int64_t n;
					if (vLen > 1 && val[0] == 's' && parse_uint(val + 1, vLen - 1, n))
						mctx.station = (int)n;
					break;
				}
				case 'c':
				{
					if (memchr(val, '.', vLen))
					{
						char *end;
						double ts = strtod(val, &end);
						if (end > val)
							mctx.toa = toaFromSeconds(ts);
					}
					else
					{
						int64_t raw;
						if (parse_uint(val, vLen, raw))
							mctx.toa = raw > 100000000000LL ? toaFromMicros(raw) : toaFromSeconds((double)raw);
					}
					break;
				}
				case 'g':
				{
					int dash2 = -1;
					for (int i = 0, seen = 0; i < vLen; i++)
					{
						if (val[i] == '-' && ++seen == 2)
						{
							dash2 = i;
							break;
						}
					}
					int64_t n;
					if (dash2 >= 0 && parse_uint(val + dash2 + 1, vLen - dash2 - 1, n))
						mctx.groupId = (int)n;
					break;
				}
				}
			}
			field = fEnd + 1;
		}

		return true;
	}

	typedef std::pair<const char *, int> Field;

	static bool fields(const char *data, int len, std::vector<Field> &out)
	{
		int star = 1, sum = 0;
		for (; star < len && data[star] != '*'; star++)
			sum ^= (unsigned char)data[star];
		if (star + 2 >= len || !Util::Convert::isHexDigit(data[star + 1]) || !Util::Convert::isHexDigit(data[star + 2]) ||
			Util::Convert::hexDigitValue(data[star + 1]) * 16 + Util::Convert::hexDigitValue(data[star + 2]) != sum)
			return false;
		out.clear();
		for (int i = 1, start = 1; i <= star; i++)
			if (i == star || data[i] == ',')
			{
				out.emplace_back(data + start, i - start);
				start = i + 1;
			}
		return true;
	}

	static int number(const Field &f, int missing)
	{
		int n = 0, digits = 0;
		for (; digits < f.second && digits < 6 && f.first[digits] >= '0' && f.first[digits] <= '9'; digits++)
			n = n * 10 + (f.first[digits] - '0');
		return digits ? n : missing;
	}

	static int talkerSystem(const char *data)
	{
		static const struct { char talker[3]; int system; } talkers[] = {{"GP", Sky::GPS}, {"GL", Sky::GLONASS}, {"GA", Sky::GALILEO},
			{"GB", Sky::BEIDOU}, {"BD", Sky::BEIDOU}, {"GQ", Sky::QZSS}, {"QZ", Sky::QZSS}, {"GI", Sky::NAVIC}};
		for (const auto &t : talkers)
			if (data[1] == t.talker[0] && data[2] == t.talker[1])
				return t.system;
		return Sky::OTHER;
	}

	// the band of an NMEA 4.11 signal id; a sentence without one is taken as L1
	static int band(int system, int signal)
	{
		switch (system)
		{
		case Sky::GPS:
		case Sky::QZSS:
		case Sky::SBAS:
			return signal == 7 || signal == 8 ? Sky::L5 : signal >= 5 || (signal == 4 && system == Sky::GPS) ? Sky::L2 : Sky::L1;
		case Sky::GALILEO:
			return signal == 1 || signal == 3 ? Sky::L5 : signal == 2 || signal == 4 || signal == 5 ? Sky::L2 : Sky::L1;
		case Sky::GLONASS:
			return signal == 3 || signal == 4 ? Sky::L2 : Sky::L1;
		case Sky::BEIDOU:
			return signal == 5 || signal == 7 ? Sky::L5 : signal == 6 || signal >= 8 ? Sky::L2 : Sky::L1;
		case Sky::NAVIC:
			return signal == 5 ? Sky::L1 : Sky::L5;
		}
		return Sky::L1;
	}

	void NMEA::addSatellite(Sky &into, int system, int id, int elevation, int azimuth, int b, int signal, bool used)
	{
		auto known = std::find_if(into.satellites.begin(), into.satellites.end(), [&](const Sky::Satellite &o) { return o.system == system && o.id == id; });
		if (known == into.satellites.end())
		{
			if (into.satellites.size() >= 128)
				return;
			into.satellites.push_back(Sky::Satellite{system, id, elevation, azimuth, {-1, -1, -1}, used});
			known = into.satellites.end() - 1;
		}
		if (known->elevation < 0 || known->azimuth < 0)
		{
			known->elevation = elevation;
			known->azimuth = azimuth;
		}
		known->signal[b] = MAX(known->signal[b], signal);
		known->used |= used;
	}

	void NMEA::processGSV(const char *data, int len)
	{
		std::vector<Field> f;
		if (!cfg_GPS || !fields(data, len, f) || f.size() < 4)
			return;
		const int system = talkerSystem(data);
		// NMEA 4.11 ends the sentence with the signal id, one hex digit
		const Field &last = f.back();
		const int signal = (f.size() - 4) % 4 == 1 && last.second == 1 && Util::Convert::isHexDigit(last.first[0]) ? Util::Convert::hexDigitValue(last.first[0]) : 0;
		for (std::size_t g = 4; g + 3 < f.size(); g += 4)
		{
			const int id = number(f[g], -1);
			if (id < 0)
				continue;
			const int sys = system == Sky::GPS && id > 32 ? (int)Sky::SBAS : system;
			// GLONASS is numbered 65 to 96 in NMEA, by its slot 1 to 32 elsewhere
			addSatellite(sky, sys, sys == Sky::GLONASS && id > 64 ? id - 64 : id, number(f[g + 1], -1), number(f[g + 2], -1), band(sys, signal), number(f[g + 3], -1), false);
		}
	}

	// gpsd's gnssid is u-blox's: 0 GPS, 1 SBAS, 2 Galileo, 3 BeiDou, 5 QZSS, 6 GLONASS, 7 NavIC; sigid 0 is L1
	// everywhere. An older gpsd gives only the PRN, a range per system. Fed NMEA 4.11, gpsd 3.25 sends a SKY per
	// system, each with the systems before it, without the sigid of GPS L5 and Galileo E5a: a satellite heard
	// twice without one is taken as L1 first, the second band after.
	void NMEA::processSKY(const JSON::Value &list, float hdop)
	{
		static const int systems[] = {Sky::GPS, Sky::SBAS, Sky::GALILEO, Sky::BEIDOU, Sky::OTHER, Sky::QZSS, Sky::GLONASS, Sky::NAVIC};
		Sky next;
		for (const auto &v : list.getArray())
		{
			if (!v.isObject())
				continue;
			int prn = -1, gnssid = -1, svid = -1, sigid = -1, elevation = -1, azimuth = -1, signal = -1;
			bool used = false;
			for (const auto &p : v.getObject().getMembers())
				switch (p.Key())
				{
				case AIS::KEY_GPSD_PRN: prn = integer(p.Get(), -1); break;
				case AIS::KEY_GPSD_GNSSID: gnssid = integer(p.Get(), -1); break;
				case AIS::KEY_GPSD_SVID: svid = integer(p.Get(), -1); break;
				case AIS::KEY_GPSD_SIGID: sigid = integer(p.Get(), -1); break;
				case AIS::KEY_GPSD_EL: elevation = (int)std::lround(number(p.Get(), -1)); break;
				case AIS::KEY_GPSD_AZ: azimuth = (int)std::lround(number(p.Get(), -1)); break;
				case AIS::KEY_GPSD_SS: signal = (int)std::lround(number(p.Get(), -1)); break;
				case AIS::KEY_GPSD_USED: used = p.Get().isBool() && p.Get().getBool(); break;
				}
			int system = Sky::OTHER, id = svid;
			if (gnssid >= 0 && gnssid < 8 && svid > 0)
				system = systems[gnssid];
			else if (prn > 0)
			{
				static const struct { int from, to, system, base; } ranges[] = {{1, 32, Sky::GPS, 0}, {33, 64, Sky::SBAS, 0}, {65, 96, Sky::GLONASS, 64},
					{120, 158, Sky::SBAS, 0}, {193, 202, Sky::QZSS, 192}, {201, 237, Sky::BEIDOU, 200}, {301, 336, Sky::GALILEO, 300}, {401, 437, Sky::BEIDOU, 400}};
				id = prn;
				for (const auto &r : ranges)
					if (prn >= r.from && prn <= r.to)
					{
						system = r.system;
						id = prn - r.base;
						break;
					}
			}
			if (id <= 0)
				continue;
			int b = Sky::L1;
			if (sigid > 0)
				switch (system)
				{
				case Sky::GPS: b = sigid >= 6 ? Sky::L5 : Sky::L2; break;
				case Sky::QZSS: b = sigid >= 8 ? Sky::L5 : sigid >= 4 ? Sky::L2 : Sky::L1; break;
				case Sky::GALILEO: b = sigid >= 5 ? Sky::L2 : sigid >= 3 ? Sky::L5 : Sky::L1; break;
				case Sky::BEIDOU: b = sigid == 4 || sigid == 7 || sigid == 8 ? Sky::L5 : sigid == 2 || sigid == 3 || sigid >= 9 ? Sky::L2 : Sky::L1; break;
				case Sky::GLONASS: b = sigid >= 2 ? Sky::L2 : Sky::L1; break;
				case Sky::NAVIC: b = Sky::L5; break;
				}
			else if (sigid < 0)
			{
				auto seen = std::find_if(next.satellites.begin(), next.satellites.end(), [&](const Sky::Satellite &o) { return o.system == system && o.id == id; });
				if (seen != next.satellites.end() && seen->signal[Sky::L1] >= 0)
					b = system == Sky::GLONASS ? Sky::L2 : Sky::L5;
			}
			addSatellite(next, system, id, elevation, azimuth, b, signal, used);
		}
		if (next.satellites.empty())
			return;
		next.fix = gpsd_mode;
		next.hdop = hdop > 0 && hdop < 99 ? hdop : -1;
		gpsd_sky = next;
		gpsd_pending = true;
	}

	// the cycle's last SKY is its whole sky: sent when the next cycle opens with a TPV
	void NMEA::sendSKY(TAG &tag)
	{
		if (!gpsd_pending)
			return;
		gpsd_pending = false;
		GPS gps(line);
		gps.sky = &gpsd_sky;
		outGPS.Send(&gps, 1, tag);
	}

	void NMEA::processGSA(const char *data, int len)
	{
		std::vector<Field> f;
		if (!cfg_GPS || !fields(data, len, f) || f.size() < 18)
			return;
		sky.fix = MAX(sky.fix, number(f[2], 0));
		const float hdop = (float)std::atof(std::string(f[16].first, f[16].second).c_str());
		if (hdop > 0 && hdop < 99)
			sky.hdop = hdop;
		const int system = f.size() > 18 ? number(f[18], Sky::OTHER) : talkerSystem(data);
		for (int i = 3; i < 15; i++)
		{
			const int id = number(f[i], -1);
			if (id < 0 || sky_used.size() >= 128)
				continue;
			if (id > 64 && id <= 96 && (system == Sky::GLONASS || system == Sky::OTHER))
				sky_used.emplace_back(Sky::GLONASS, id - 64);
			else
				sky_used.emplace_back(system, id);
		}
	}

	void NMEA::sendGPS(GPS gps, TAG &tag)
	{
		const std::time_t now = std::time(nullptr);
		const bool told = !sky.satellites.empty() || ((!sky_used.empty() || sky.fix) && now - sky_sent > 10);
		if (!told && !gps.hasPosition())
			return;
		if (!told)
		{
			outGPS.Send(&gps, 1, tag);
			return;
		}
		for (auto &s : sky.satellites)
			for (const auto &u : sky_used)
				s.used |= u.second == s.id && (u.first == s.system || (u.first == Sky::OTHER && s.system != Sky::GLONASS) || (u.first == Sky::GPS && s.system == Sky::SBAS));
		gps.sky = &sky;
		outGPS.Send(&gps, 1, tag);
		sky = Sky();
		sky_used.clear();
		sky_sent = now;
	}

	void NMEA::sendMetric(Metric &m, int key, double value, TAG &tag)
	{
		if (!isFinite(value) || value <= -1e9 || value >= 1e9)
			return;
		m.key = key;
		m.value = value;
		outMetric.Send(&m, 1, tag);
	}

	void NMEA::processMetric(const JSON::JSON &line, TAG &tag)
	{
		Metric m;
		m.station = station_fixed ? station : -1;
		for (const auto &p : line.getMembers())
			switch (p.Key())
			{
			case AIS::KEY_CHANNEL:
				m.channel = p.Get().getString().empty() ? 0 : p.Get().getString()[0];
				break;
			case AIS::KEY_WINDOW:
				m.window = (int)p.Get().getInt();
				break;
			case AIS::KEY_UNIT:
				m.unit = p.Get().getCString();
				break;
			case AIS::KEY_STATION_ID:
				if (!station_fixed)
					m.station = (int)p.Get().getInt(-1);
				break;
			}
		for (const auto &p : line.getMembers())
			if (p.Key() != AIS::KEY_WINDOW && p.Key() != AIS::KEY_STATION_ID && (p.Get().isFloat() || p.Get().isInt()))
				sendMetric(m, p.Key(), p.Get().getFloat(), tag);
	}

	void NMEA::processMET(const char *data, int len, TAG &tag)
	{
		static const int keys[] = {AIS::KEY_NOISE_FLOOR, AIS::KEY_CHANNEL_LOAD, AIS::KEY_PEAK};
		std::vector<Field> f;
		if (!fields(data, len, f) || f.size() < 9)
			return;
		const std::string unit(f[5].first, f[5].second);
		Metric m;
		m.channel = f[3].second ? f[3].first[0] : 0;
		m.window = number(f[4], 0);
		m.unit = unit.c_str();
		for (int i = 0; i < 3; i++)
		{
			const std::string text(f[6 + i].first, f[6 + i].second);
			char *end = nullptr;
			const double value = std::strtod(text.c_str(), &end);
			if (!text.empty() && end == text.c_str() + text.size())
				sendMetric(m, keys[i], value, tag);
		}
	}

	bool NMEA::processNMEAline(const char *data, int len, TAG &tag)
	{
		if (len <= 5)
			return true;

		if (len > 12 && memcmp(data + 1, "PWEGA,,MET,", 11) == 0)
		{
			processMET(data, len, tag);
			return true;
		}

		const char *id = data + 3;

		if (memcmp(id, "VDM", 3) == 0)
			return processAIS(data, len, tag);
		if (memcmp(id, "VDO", 3) == 0 && cfg_VDO)
			return processAIS(data, len, tag);
		if (memcmp(id, "GSV", 3) == 0)
		{
			processGSV(data, len);
			return true;
		}
		if (memcmp(id, "GSA", 3) == 0)
		{
			processGSA(data, len);
			return true;
		}
		bool ok;
		gps_line.assign(data, len);
		if (memcmp(id, "GGA", 3) == 0)
			ok = processGPS(gps_line, tag, "GGA", 15, 15, 2, 3, 4, 5, 6);
		else if (memcmp(id, "RMC", 3) == 0)
			ok = processGPS(gps_line, tag, "RMC", 12, 14, 3, 4, 5, 6, -1, 2);
		else if (memcmp(id, "GLL", 3) == 0)
			ok = processGPS(gps_line, tag, "GLL", 8, 8, 1, 2, 3, 4, -1, 6);
		else
			return true;

		sendGPS(GPS(gps_line), tag);
		return ok;
	}

	bool NMEA::processTagBlock(const std::string &s, TAG &tag)
	{
		tag.clear();
		mctx.reset();

		int nmeaStart;

		if (!parseTagBlock(s, nmeaStart))
			return false;

		return processNMEAline(s.data() + nmeaStart, (int)s.size() - nmeaStart, tag);
	}

	void NMEA::findStart()
	{
		while (pos < bufsize && (unsigned char)buf[pos] <= ' ')
			pos++;
		if (pos >= bufsize)
			return;

		char c = buf[pos];
		switch (c)
		{
		case '{':
			state = ParseState::JSON;
			count = 1;
			quoted = escaped = false;
			break;
		case '\\':
			state = ParseState::TAG_BLOCK;
			break;
		case '$':
		case '!':
			state = ParseState::NMEA;
			break;
		case (char)0xac:
			state = ParseState::BINARY;
			break;
		default:
			state = ParseState::SKIP_TO_EOL;
			return;
		}
		line += c;
		pos++;
	}

	void NMEA::scanLine(TAG &tag)
	{
		int limit = MIN(bufsize, pos + (int)(MAX_NMEA_LINE + 1 - line.size()));
		int start = pos;

		// NMEA sentences and tag blocks contain no whitespace; break on any byte <= ' '.
		SWAR_SKIP_AT(buf, pos, limit, SWAR::has_byte_lt(word, 0x21));
		while (pos < limit && (unsigned char)buf[pos] > ' ')
			pos++;

		if (pos > start)
			line.append(buf + start, pos - start);

		if (pos < bufsize && pos < limit)
		{
			pos++;

			if (state == ParseState::NMEA)
			{
				tag.clear();
				mctx.reset();
				processNMEAline(line.data(), (int)line.size(), tag);
			}
			else
			{
				processTagBlock(line, tag);
			}
			reset();
			return;
		}

		if ((int)line.size() > MAX_NMEA_LINE)
		{
			state = ParseState::SKIP_TO_EOL;
			line.clear();
		}
	}

	AISC_COLD_NOINLINE void NMEA::warnAIS(int bit, const char *msg, const char *ctx, int ctxlen)
	{
		if (shouldWarn(bit))
			Warning() << "AIS: " << msg << " [" << std::string(ctx, ctxlen) << "]";
	}

	AISC_COLD_NOINLINE void NMEA::warnJSONControlChar(char c, const std::string &partial)
	{
		if (shouldWarn(WARN_JSON_NEWLINE))
			Warning() << "NMEA: control char 0x" << std::hex << (int)(unsigned char)c << std::dec
					  << " in uncompleted JSON input [" << partial << "]";
		reset();
	}

	void NMEA::scanJSON(TAG &tag)
	{
		int limit = MIN(bufsize, pos + (int)(MAX_JSON_LINE + 1 - line.size()));
		int start = pos;

		if (!quoted)
			SWAR_SKIP_AT(buf, pos, limit,
						 SWAR::has_byte(word, SWAR::mask('{')) | SWAR::has_byte(word, SWAR::mask('}')) | SWAR::has_byte(word, SWAR::mask('"')) | SWAR::has_byte_lt(word, 0x20));

		while (pos < limit)
		{
			char c = buf[pos++];

			if (quoted && (unsigned char)c >= 0x20)
			{
				quoted = escaped || c != '"';
				escaped = !escaped && c == '\\';
			}
			else if (c == '"')
			{
				quoted = true;
			}
			else if (c == '{')
			{
				count++;
			}
			else if (c == '}')
			{
				--count;
				if (!count)
				{
					line.append(buf + start, pos - start);
					processJSONsentence(tag);
					reset();
					return;
				}
			}
			else if ((unsigned char)c < 0x20)
			{
				line.append(buf + start, pos - 1 - start);
				warnJSONControlChar(c, line);
				return;
			}
		}

		if ((int)(line.size() + pos - start) > MAX_JSON_LINE)
		{
			state = ParseState::SKIP_TO_EOL;
			line.clear();
			return;
		}

		if (pos > start)
			line.append(buf + start, pos - start);
	}

	void NMEA::scanBinary(TAG &tag)
	{
		int limit = MIN(bufsize, pos + (int)(MAX_BINARY_LINE + 1 - line.size()));
		int start = pos;

		SWAR_SKIP_AT(buf, pos, limit, SWAR::has_byte(word, SWAR::mask('\n')));

		while (pos < limit)
		{
			if (buf[pos] == '\n')
				break;
			pos++;
		}

		if (pos > start)
			line.append(buf + start, pos - start);

		if (pos < bufsize && pos < limit)
		{
			pos++;
			processBinaryPacket(tag);
			reset();
			return;
		}

		if ((int)line.size() > MAX_BINARY_LINE)
		{
			state = ParseState::SKIP_TO_EOL;
			line.clear();
		}
	}

	void NMEA::Receive(const RAW *data, int len, TAG &tag)
	{
		std::time(&rxtime_cache);

		for (int j = 0; j < len; j++)
		{
			buf = (const char *)data[j].data;
			bufsize = data[j].size;
			pos = 0;

			while (pos < bufsize)
			{
				switch (state)
				{
				case ParseState::FIND_START:
					findStart();
					break;
				case ParseState::SKIP_TO_EOL:
					while (pos < bufsize && buf[pos] != '\n')
						pos++;
					if (pos < bufsize)
					{
						pos++;
						state = ParseState::FIND_START;
					}
					break;
				case ParseState::NMEA:
				case ParseState::TAG_BLOCK:
					scanLine(tag);
					break;
				case ParseState::JSON:
					scanJSON(tag);
					break;
				case ParseState::BINARY:
					scanBinary(tag);
					break;
				default:
					break;
				}
			}
		}
	}
}
