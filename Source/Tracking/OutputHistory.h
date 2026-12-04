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

#include <cstdint>
#include <ctime>
#include <fstream>
#include <vector>

// A day of what each output sent, in entries of ten minutes: what its counters moved by and how many of the
// readings found it online. An output is known by its key, so its entries stay its own when the list of
// outputs changes and when the program starts again.
class OutputHistory
{
public:
	// CAPACITY: the most entries that are held, a day of over a hundred outputs
	enum { SLOT_S = 600, DAY_S = 86400, CAPACITY = 16384 };

	struct Entry
	{
		uint32_t key = 0, time = 0, bytes = 0, messages = 0, dropped = 0;
		uint8_t reconnects = 0, online = 0, readings = 0, spare = 0;
	};

	static_assert(sizeof(Entry) == 24, "an entry goes into the backup as it is");

	// an output as it is now, its counters since it started
	struct Reading
	{
		uint32_t key;
		uint64_t bytes, messages, dropped, reconnects;
		bool online;
	};

	void read(std::time_t now, const std::vector<Reading> &outputs)
	{
		const uint32_t slot = (uint32_t)(now - now % SLOT_S);
		std::vector<uint32_t> listed;
		for (const auto &o : outputs)
			listed.push_back(o.key);
		if (listed != keys)
		{
			keys.swap(listed);
			changed = (uint32_t)now > changed ? (uint32_t)now : changed + 1;
		}
		std::vector<Open> next;
		for (const auto &o : outputs)
		{
			// two outputs that send the same way to the same place are one here: the first
			if (find(next, o.key))
				continue;
			Open x;
			x.e.key = o.key;
			x.e.time = slot;
			x.now = o;
			const Open *was = find(open, o.key);
			if (was && was->e.time == slot)
				x.e = was->e;
			// one not read before, or read by the program that ran before this one, counts from zero
			const Reading before = was ? was->now : Reading();
			x.e.bytes = sum(x.e.bytes, moved(o.bytes, before.bytes), UINT32_MAX);
			x.e.messages = sum(x.e.messages, moved(o.messages, before.messages), UINT32_MAX);
			x.e.dropped = sum(x.e.dropped, moved(o.dropped, before.dropped), UINT32_MAX);
			x.e.reconnects = (uint8_t)sum(x.e.reconnects, moved(o.reconnects, before.reconnects), UINT8_MAX);
			x.e.readings = (uint8_t)sum(x.e.readings, 1, UINT8_MAX);
			x.e.online = (uint8_t)sum(x.e.online, o.online ? 1 : 0, UINT8_MAX);
			next.push_back(x);
		}
		// ten minutes that are over are kept; an output that is gone waits for the end of its ten minutes, and
		// goes on with its entry if it is back before, from zero: it is made anew
		for (const auto &was : open)
		{
			const Open *still = find(next, was.e.key);
			if (still && still->e.time == was.e.time)
				continue;
			if (!still && was.e.time == slot && next.size() < CAPACITY)
			{
				next.push_back(was);
				next.back().now = Reading();
			}
			else
				keep(was.e);
		}
		open.swap(next);
		std::size_t old = 0;
		while (old < ring.size() && (std::time_t)ring[old].time + SLOT_S + DAY_S <= now)
			old++;
		ring.erase(ring.begin(), ring.begin() + old);
	}

	// the last day from `from` on, oldest first, the ten minutes still running last
	std::vector<Entry> list(std::time_t now, uint32_t from) const
	{
		std::vector<Entry> out = closed(now, from);
		for (const auto &o : open)
			if (wanted(o.e, now, from))
				out.push_back(o.e);
		return out;
	}

	// when the list of outputs last became another one, or the program began: a reader that holds the history
	// by an output's place in the list has another output's from then on
	uint32_t listChanged() const { return changed; }

	// only the last day: an output that was taken away is out of the backup a day later. The ten minutes still
	// running go along, for a program that starts again within them.
	bool save(std::ofstream &f, std::time_t now) const
	{
		std::vector<Entry> kept = closed(now, 0);
		const uint32_t n = (uint32_t)kept.size();
		for (const auto &o : open)
			if (wanted(o.e, now, 0))
				kept.push_back(o.e);
		const uint32_t running = (uint32_t)kept.size() - n;
		return f.write((const char *)&n, sizeof(n)) && f.write((const char *)&running, sizeof(running)) &&
			   (kept.empty() || f.write((const char *)kept.data(), (std::streamsize)(kept.size() * sizeof(Entry))));
	}

	bool load(std::ifstream &f)
	{
		uint32_t n = 0, running = 0;
		if (!f.read((char *)&n, sizeof(n)) || !f.read((char *)&running, sizeof(running)) || n > CAPACITY || running > CAPACITY)
			return false;
		std::vector<Entry> kept(n);
		std::vector<Open> began(running);
		if (n && !f.read((char *)kept.data(), (std::streamsize)(n * sizeof(Entry))))
			return false;
		for (auto &o : began)
			if (!f.read((char *)&o.e, sizeof(Entry)))
				return false;
		ring.swap(kept);
		open.swap(began);
		return true;
	}

private:
	struct Open
	{
		Entry e;
		Reading now = Reading(); // all zero for one that came from the backup
	};
	std::vector<Entry> ring; // the ten minutes that are over, oldest first; what is older than a day goes
	std::vector<Open> open;	 // those still running, one for each output
	std::vector<uint32_t> keys; // of the outputs as last read, in their order
	uint32_t changed = 0;

	static bool wanted(const Entry &e, std::time_t now, uint32_t from)
	{
		return e.time >= from && (std::time_t)e.time <= now && (std::time_t)e.time + SLOT_S + DAY_S > now;
	}
	std::vector<Entry> closed(std::time_t now, uint32_t from) const
	{
		std::vector<Entry> out;
		for (const auto &e : ring)
			if (wanted(e, now, from))
				out.push_back(e);
		return out;
	}
	static const Open *find(const std::vector<Open> &in, uint32_t key)
	{
		for (const auto &o : in)
			if (o.e.key == key)
				return &o;
		return nullptr;
	}
	// a counter that went back began again: an output that was started anew
	static uint64_t moved(uint64_t now, uint64_t was) { return now >= was ? now - was : now; }
	static uint32_t sum(uint64_t a, uint64_t b, uint64_t most) { return (uint32_t)(a + b < most ? a + b : most); }
	// the oldest makes room when it is full
	void keep(const Entry &e)
	{
		if (ring.size() == CAPACITY)
			ring.erase(ring.begin());
		ring.push_back(e);
	}
};
