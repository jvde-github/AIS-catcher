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

#pragma once
#include <algorithm>
#include <iostream>
#include <fstream>
#include <string.h>
#include <memory>
#include <utility>
#include <vector>

#include "Statistics.h"
#include "Writer.h"

template <int N, int INTERVAL>
class History : public StreamIn<JSON::JSON>
{
	std::mutex mtx;

	struct
	{
		long int time = {};
		MessageStatistics stat;
	} history[N];

	int start, end;

	void create(long int t)
	{
		history[end].time = t;
		history[end].stat.Clear();
	}

	bool readInteger(std::ifstream &file, int &dest, int check = -1)
	{
		file.read((char *)&dest, sizeof(int));
		if (check != -1 && dest != check)
			return false;
		return true;
	}

public:
	virtual ~History() {}
	void setCutoff(int cutoff)
	{
		for (int i = 0; i < N; i++)
			history[i].stat.setCutoff(cutoff);
	}

	History()
	{
		Clear();
	}

	void Clear()
	{
		std::lock_guard<std::mutex> l{this->mtx};

		start = end = 0;
		create((long int)time(nullptr) / (long int)INTERVAL);
	}

	// Several histories as one, in place of this one's: the slots of one time
	// add up, and the newest N times stay. The parts must not change meanwhile.
	void combine(const std::vector<History *> &parts)
	{
		std::lock_guard<std::mutex> l{this->mtx};

		std::vector<std::pair<long int, MessageStatistics *>> slots;
		for (History *h : parts)
			for (int idx = h->start;; idx = (idx + 1) % N)
			{
				slots.push_back(std::make_pair(h->history[idx].time, &h->history[idx].stat));
				if (idx == h->end)
					break;
			}
		std::stable_sort(slots.begin(), slots.end(),
						 [](const std::pair<long int, MessageStatistics *> &a, const std::pair<long int, MessageStatistics *> &b) { return a.first < b.first; });

		start = end = 0;
		if (slots.empty())
		{
			create((long int)time(nullptr) / (long int)INTERVAL);
			return;
		}
		create(slots.front().first);
		for (const auto &s : slots)
		{
			if (s.first > history[end].time)
			{
				end = (end + 1) % N;
				create(s.first);
				if (start == end)
					start = (start + 1) % N;
			}
			history[end].stat.add(*s.second);
		}
	}

	void Receive(const JSON::JSON *j, int len, TAG &tag)
	{
		std::lock_guard<std::mutex> l{this->mtx};

		for (int i = 0; i < len; i++)
		{
			if (!j[i].binary)
				return;

			const AIS::Message *msg = (AIS::Message *)j[i].binary;
			long int tm = ((long int)msg->getRxTimeUnix()) / (long int)INTERVAL;
			long int tp = ((long int)tag.previous_signal) / (long int)INTERVAL;
			// anyone's last reception is the later of the two, whichever these figures count by
			long int ta = ((long int)MAX(tag.previous_signal, tag.station_previous_signal)) / (long int)INTERVAL;

			if (history[end].time < tm)
			{
				end = (end + 1) % N;
				create(tm);
				if (start == end)
					start = (start + 1) % N;
			}

			history[end].stat.Add(*msg, tag, tm != tp, tm != ta);
		}
	}

	bool Save(std::ofstream &file)
	{
		std::lock_guard<std::mutex> l{this->mtx};

		const int k = (end - start + N) % N + 1;
		const int header[] = {0x4f80b, 1, (int)sizeof(history), INTERVAL, k, 0, k - 1};
		file.write((const char *)header, sizeof(header));

		for (int j = 0; j < k; j++)
		{
			const int idx = (start + j) % N;
			file.write((const char *)&history[idx].time, sizeof(history[idx].time));
			history[idx].stat.Save(file);
		}

		return (bool)file;
	}

	bool Load(std::ifstream &file)
	{
		std::lock_guard<std::mutex> l{this->mtx};

		int tmp, n, start_in, end_in;

		if (!(readInteger(file, tmp, 0x4f80b) && readInteger(file, tmp, 1) && readInteger(file, tmp) && readInteger(file, tmp, INTERVAL) && readInteger(file, n)) || n < 1 || n > 100000)
			return false;

		readInteger(file, start_in, -1);
		readInteger(file, end_in, -1);

		if (start_in < 0 || start_in >= n || end_in < 0 || end_in >= n)
			return false;

		const int count = (end_in - start_in + n) % n + 1, k = MIN(count, N);
		MessageStatistics skipped;
		long int skipped_time;
		for (int i = 0; i < n; i++)
		{
			const int p = (i - start_in + n) % n - (count - k);
			const bool kept = p >= 0 && p < k;
			if (!file.read((char *)(kept ? &history[p].time : &skipped_time), sizeof(skipped_time)) || !(kept ? history[p].stat : skipped).Load(file))
			{
				start = end = 0;
				create((long int)time(nullptr) / (long int)INTERVAL);
				return false;
			}
		}
		start = 0;
		end = k - 1;
		return true;
	}

	// for figures restored without their ships: the slot under way would count its vessels again
	void clearVessels()
	{
		std::lock_guard<std::mutex> l{this->mtx};
		history[end].stat.clearVessels();
	}

	// messages a slot over the last N slots up to now, the one under way left out; a quiet slot counts as none
	float getAverage()
	{
		std::lock_guard<std::mutex> l{this->mtx};

		const long int now = (long int)time(nullptr) / (long int)INTERVAL;
		const long int from = MAX((long int)history[start].time, now - N);
		float sum = 0.0f;

		for (int idx = start;; idx = (idx + 1) % N)
		{
			if (history[idx].time >= from && history[idx].time < now)
				sum += history[idx].stat.getCount();
			if (idx == end)
				break;
		}
		return now > from ? sum / (now - from) : 0.0f;
	}

	// a minute heard in, counted in the slot under way
	void addActiveMinute()
	{
		std::lock_guard<std::mutex> l{this->mtx};
		history[end].stat.addActiveMinute();
	}

	// f(figures, whether nothing was heard in it) of the last whole slot: the
	// newest kept until a message opens the next, the one before it after that
	template <typename F>
	void withLastSlot(F f)
	{
		std::lock_guard<std::mutex> l{this->mtx};

		long int tm = (long int)std::time(nullptr) / (long int)INTERVAL - 1;
		const int before = (end + N - 1) % N;
		if (history[end].time == tm)
			f(history[end].stat, false);
		else if (start != end && history[before].time >= tm)
			f(history[before].stat, false);
		else
			f(history[0].stat, true);
	}

	// Each slot from the oldest kept to the current one, oldest first, as
	// f(its start in seconds since 1970, its figures, whether nothing was heard in it)
	template <typename F>
	void forEachSlot(F f, int count = N)
	{
		std::lock_guard<std::mutex> l{this->mtx};

		long int tm_now = ((long int)time(nullptr)) / (long int)INTERVAL;
		std::vector<std::pair<long int, int>> slots;
		long int tm = tm_now;
		for (int i = MIN(count, N), idx = end; i > 0; i--, tm--)
		{
			const bool empty = history[idx].time < tm;
			slots.push_back(std::make_pair(tm, empty ? -1 : idx));
			if (!empty)
			{
				if (idx == start)
					break;
				idx = (idx + N - 1) % N;
			}
		}
		for (auto it = slots.rbegin(); it != slots.rend(); ++it)
			f(it->first * (long int)INTERVAL, history[it->second < 0 ? end : it->second].stat, it->second < 0);
	}
};
