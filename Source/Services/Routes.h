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

#include <map>
#include <string>
#include <vector>

#include "Writer.h"

namespace Services
{
	// the API's names, in the order of the tracker's numbers; the filters of /api/v1/vessels take the same names
	extern const char *const VESSEL_CLASSES[];
	extern const int N_VESSEL_CLASSES;
	extern const char *const MMSI_TYPES[];
	extern const int N_MMSI_TYPES;
	extern const char *const NAV_STATUSES[];
	extern const int N_NAV_STATUSES;
	extern const char *const VALIDATED[];
	extern const int N_VALIDATED;
	extern const char *const BINARY_KINDS[];
	extern const int N_BINARY_KINDS;
	// a name's place in one of these tables, -1 when it is none of them
	int indexOf(const char *const *names, int n, const std::string &name);
	// a table's names as a message lists them: "a, b or c"
	std::string listed(const char *const *names, int n);

	// One parameter of a route: in the path or the query, the members of its
	// JSON Schema, what it means. A list takes several values separated by commas.
	struct Param
	{
		const char *name, *in;
		std::string schema;
		const char *description;
		bool required, list;
	};

	// One resource of /api/v1, for the index, the OpenAPI document and the MCP tools. `response` names the schema
	// of its answer, `geojson` the one with format=geojson; `area`: an area_only server offers it too.
	struct Route
	{
		const char *path, *service, *id, *tag, *summary;
		std::vector<Param> params;
		const char *response, *type, *geojson;
		bool area;

		bool takes(const std::string &name) const;
	};

	const std::vector<Route> &routes();
	const Route *route(const std::string &path);

	// where the OpenAPI document, index and paging links put the API: the server's public URL if any, else /api/v1
	inline std::string apiBase(const std::string &public_url) { return public_url.empty() ? "/api/v1" : public_url; }
	inline std::string apiRelative(const std::string &path) { return path.size() > 7 ? path.substr(7) : "/"; }

	// the OpenAPI 3.1 document of the routes the given services offer
	void writeOpenAPI(JSON::Writer &w, const std::vector<std::string> &services, const std::string &public_url = std::string(),
					  bool area_only = false);
	// A JSON Schema object of a route's named parameters, for a tool's input. `brief`: shorter descriptions by
	// name; an empty one leaves the description out, a name not in it keeps the route's
	void writeInputSchema(JSON::Writer &w, const Route &r, const std::vector<std::string> &names,
						  const std::map<std::string, std::string> &brief);
}
