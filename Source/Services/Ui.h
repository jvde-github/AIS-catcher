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

#include <functional>
#include <map>
#include <vector>

#include "Http.h"
#include "MapTiles.h"
#include "PluginStore.h"
#include "SiteConfig.h"
#include "StationRegistry.h"
#include "Tracker.h"

namespace Services
{
	// The viewer's files and its own, undocumented endpoints. It answers only for these: the rest is /api/v1's.
	class Ui : public Service
	{
	public:
		Ui(const Context &context);

		int scope(const Request &request) const override;
		bool handle(const Request &request, Response &response) override;
		std::string methods(const Request &request) const override { return request.path == "/api/decode" ? "GET, HEAD, POST" : "GET, HEAD"; }

	private:
		Tracker &tracker;
		const ServerSpec &spec;
		std::function<StationRegistry()> stations;
		const ViewerOptions &options;
		// the server's view: the page sees nothing outside it, and only its stations
		const ViewFilter &view;
		// what the station owner adds to the page, and the map tiles it serves
		PluginStore plugins;
		struct Tiles
		{
			std::shared_ptr<MapTiles> source;
			bool overlay;
		};
		std::vector<Tiles> maps;
		std::function<SystemFacts()> facts;
		// the station the page draws: the one in focus, or the only one, when it shares where it is
		bool drawnStation(const std::vector<int> &focus, StationRegistry::Station &at);
		void openTiles(const std::vector<std::string> &lists, bool overlay, bool mbtiles);
		bool tile(const std::string &path, Response &response);
		// PMTiles archives by the file name in their address, read by a plugin in byte ranges
		std::map<std::string, std::string> archives;
		// the part last sent: its response points into it
		std::string archive_part;
		void openArchives(const std::vector<std::string> &paths);
		bool archive(const Request &request, Response &response);

		// what the page needs to know before its first request
		std::string pageConfig(bool versioned = true, bool panel = false);
		// the page's title: the configured one, else the only station's name
		std::string title();
		std::string configVersion();
		bool viewerData(const Request &request, Response &response);
		std::string statJSON(const std::vector<int> &focus, const DB::Keep &keep);
		// The stations in the page's `stations`, numbers separated by commas; none, or -1, for all. Its ships are
		// those they heard within the time a ship stays on the map.
		std::vector<int> focusOf(const Request &request);
		// whose figures the page reads: the stations in focus, else the server's
		// stations; empty for everything
		std::vector<int> figuresOf(const std::vector<int> &focus) const;
		DB::Keep keepFor(const std::vector<int> &focus);
	};
}
