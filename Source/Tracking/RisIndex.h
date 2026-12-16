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
#include <string>

#include "Common.h"

// Positions of the inland bridges and gauges that Inland AIS names by code only: a bridge by its ISRS location
// code less the UN location (AT00001BRGA119289), a gauge by country and number (ATG0007). Gauges of AT, CZ and
// bridges of AT, incorporated from the RIS Index of EuRIS (eurisportal.eu).
namespace RisIndex
{
	struct Object
	{
		const char *code;
		FLOAT32 lat, lon;
		const char *name;
	};
	inline const Object *find(const std::string &code)
	{
		// ordered by code
		static const Object objects[] = {
			{"AT00001BRGA118862", 48.14605f, 16.90826f, "Strassenbruecke Hainburg"},
			{"AT00001BRGA119143", 48.14040f, 16.55255f, "Barbarabruecke (Schwechat)"},
			{"AT00001BRGA119177", 48.15759f, 16.51636f, "Rohrbruecke Mannswoerth"},
			{"AT00001BRGA119209", 48.17431f, 16.48126f, "Fussgaengerbruecke KW Freudenau"},
			{"AT00001BRGA119210", 48.17532f, 16.47971f, "Kraftwerksbruecke KW Freudenau"},
			{"AT00001BRGA119249", 48.20123f, 16.44345f, "Ostbahnbruecke (Wien)"},
			{"AT00001BRGA119257", 48.20600f, 16.43542f, "Praterbruecke (Wien)"},
			{"AT00001BRGA119260", 48.20769f, 16.43362f, "Donaustadtbruecke (Wien)"},
			{"AT00001BRGA119289", 48.22706f, 16.40745f, "Reichsbruecke (Wien)"},
			{"AT00001BRGA119304", 48.23791f, 16.39418f, "Brigittenauer Bruecke (Wien)"},
			{"AT00001BRGA119311", 48.24318f, 16.38851f, "Georg-Danzer-Steg (U6-Bruecke)"},
			{"AT00001BRGA119312", 48.24338f, 16.38828f, "Nordbahnbruecke (Wien)"},
			{"AT00001BRGA119317", 48.24717f, 16.38447f, "Floridsdorfer Bruecke (Wien)"},
			{"AT00001BRGA119325", 48.25368f, 16.37823f, "Steinitzsteg (Nordsteg)"},
			{"AT00001BRGA119326", 48.25409f, 16.37783f, "Nordbruecke (Wien)"},
			{"AT00001BRGA119493", 48.35221f, 16.24294f, "Schleusenbruecke Greifenstein"},
			{"AT00001BRGA119632", 48.33586f, 16.05898f, "Strassen- und Eisenbahnbruecke Tulln"},
			{"AT00001BRGA119655", 48.33478f, 16.02762f, "Strassenbruecke Tulln-West (Rosenbruecke)"},
			{"AT00001BRGA119798", 48.37726f, 15.85795f, "Schleusenbruecke Altenwoerth"},
			{"AT00001BRGA119913", 48.38465f, 15.72115f, "Donaubruecke Traismauer"},
			{"AT00001BRGA119998", 48.40292f, 15.62489f, "Strassenbruecke Krems"},
			{"AT00001BRGA120015", 48.40221f, 15.60147f, "Eisenbahnbruecke Krems"},
			{"AT00001BRGA120018", 48.40359f, 15.59671f, "Hafenbruecke Sportboothafen Krems"},
			{"AT00001BRGA120035", 48.39802f, 15.57487f, "Strassenbruecke Stein - Mautern"},
			{"AT00001BRGA120344", 48.24205f, 15.34587f, "Strassenbruecke Melk"},
			{"AT00001BRGA120381", 48.22620f, 15.30360f, "Schleusenbruecke Melk"},
			{"AT00001BRGA120436", 48.21590f, 15.23016f, "Strassenbruecke Poechlarn"},
			{"AT00001BRGA120601", 48.18974f, 15.07428f, "Schleusenbruecke Persenbeug"},
			{"AT00001BRGA120604", 48.19143f, 15.07198f, "Kranbruecke Schleuse Ybbs-Persenbeug"},
			{"AT00001BRGA120808", 48.21109f, 14.85657f, "Strassenbruecke Grein"},
			{"AT00001BRGA121110", 48.23789f, 14.53140f, "Strassen- und Eisenbahnbruecke Mauthausen"},
			{"AT00001BRGA121194", 48.25007f, 14.43258f, "Schleusenbruecke Abwinden-Asten"},
			{"AT00001BRGA121276", 48.28658f, 14.34351f, "Eisenbahnbruecke Steyregg"},
			{"AT00001BRGA121277", 48.28704f, 14.34331f, "Strassenbruecke Steyregg"},
			{"AT00001BRGA121335", 48.31942f, 14.29913f, "Voest-Bruecke (Linz)"},
			{"AT00001BRGA121351", 48.30825f, 14.28484f, "Nibelungenbruecke (Linz)"},
			{"AT00001BRGA121470", 48.31899f, 14.14935f, "Schleusenbruecke Ottensheim-Wilhering"},
			{"AT00001BRGA121599", 48.36254f, 14.02586f, "Strassenbruecke Aschach"},
			{"AT00001BRGA121627", 48.38470f, 14.02142f, "Schleusenbruecke Aschach"},
			{"AT00001BRGA121630", 48.38668f, 14.01962f, "Fussgaengerbruecke Schleuse Aschach"},
			{"AT00001BRGA121941", 48.46591f, 13.79545f, "Strassenbruecke Niederranna"},
			{"AT00001BRGA220945", 48.16938f, 14.69386f, "Schleusenbruecke Wallsee-Mitterkirchen"},
			{"AT00001BRGA221335", 48.31919f, 14.29877f, "Bypassbruecke 1 Voest-Bruecke (Linz)"},
			{"AT00001BRGA221338", 48.31697f, 14.29583f, "Neue Donaubruecke Linz - NDL"},
			{"AT00001BRGA321335", 48.31961f, 14.29944f, "Bypassbruecke 2 Voest-Bruecke (Linz)"},
			{"AT00002BRGA100000", 48.25773f, 16.37130f, "Schleusenbruecke Nussdorf (bergseitig)"},
			{"AT00002BRGA100001", 48.25695f, 16.37117f, "Schleusenbruecke Nussdorf (talseitig)"},
			{"AT00002BRGA100008", 48.25554f, 16.37094f, "Knoten Nussdorf Bruecke 1 Eisenbahnbruecke"},
			{"AT00002BRGA100009", 48.25444f, 16.37098f, "Knoten Nussdorf Bruecke 2"},
			{"AT00002BRGA100010", 48.25393f, 16.37121f, "Knoten Nussdorf Bruecke 3"},
			{"AT00002BRGA100012", 48.25177f, 16.37216f, "Nussdorfer Steg"},
			{"AT00002BRGA100013", 48.25107f, 16.37220f, "Knoten Nussdorf Bruecke 4"},
			{"AT00002BRGA100014", 48.25053f, 16.37213f, "Knoten Nussdorf Bruecke 5"},
			{"AT00002BRGA100021", 48.24461f, 16.36758f, "Heiligenstaedter Bruecke"},
			{"AT00002BRGA100027", 48.23976f, 16.36376f, "Doeblinger Steg"},
			{"AT00002BRGA100031", 48.23632f, 16.36200f, "Guertelbruecke"},
			{"AT00002BRGA100032", 48.23566f, 16.36179f, "Spittelauer Bruecke (Strassenbruecke)"},
			{"AT00002BRGA100042", 48.22731f, 16.36555f, "Friedensbruecke"},
			{"AT00002BRGA100047", 48.22343f, 16.36820f, "Rossauer Steg (Siemens-Nixdorf-Steg)"},
			{"AT00002BRGA100051", 48.21974f, 16.36905f, "Rossauer Bruecke"},
			{"AT00002BRGA100053", 48.21875f, 16.37025f, "Augartenbruecke"},
			{"AT00002BRGA100059", 48.21433f, 16.37499f, "Salztorbruecke"},
			{"AT00002BRGA100061", 48.21274f, 16.37701f, "Marienbruecke"},
			{"AT00002BRGA100063", 48.21216f, 16.37896f, "Schwedenbruecke"},
			{"AT00002BRGA100066", 48.21197f, 16.38303f, "Aspernbruecke"},
			{"AT00002BRGA100073", 48.21318f, 16.39132f, "Franzensbruecke"},
			{"AT00002BRGA100074", 48.21289f, 16.39244f, "Schnellbahnbruecke"},
			{"AT00002BRGA100082", 48.20598f, 16.39726f, "Rotundenbruecke"},
			{"AT00002BRGA100088", 48.20238f, 16.40218f, "Erdberger Steg"},
			{"AT00002BRGA100098", 48.19667f, 16.41071f, "Stadionbruecke"},
			{"AT00002BRGA100102", 48.19423f, 16.41424f, "Erdberger Bruecke Rampe 2"},
			{"AT00002BRGA100104", 48.19298f, 16.41637f, "Erdberger Bruecke"},
			{"AT00002BRGA100106", 48.19180f, 16.41837f, "Erdberger Bruecke Rampe 1"},
			{"AT00002BRGA100107", 48.19079f, 16.42007f, "Gaswerksteg"},
			{"AT00002BRGA100117", 48.18654f, 16.43131f, "Ostbahnbruecke"},
			{"AT00002BRGA100118", 48.18614f, 16.43267f, "Kabelsteg"},
			{"AT00002BRGA100133", 48.18072f, 16.45122f, "Schraegseilbruecke (Ostautobahn)"},
			{"AT00002BRGA100143", 48.17701f, 16.46394f, "Seitenhafenbruecke"},
			{"AT00002BRGA100156", 48.17129f, 16.47916f, "Freudenauer Hafenbruecke"},
			{"AT00002BRGA100157", 48.17107f, 16.47973f, "Freudenauer Hafenbruecke (Eisenbahnbruecke)"},
			{"AT00002BRGA200001", 48.25653f, 16.37111f, "Schleusenkanal Eisenbahnbruecke"},
			{"AT00002BRGA200032", 48.23555f, 16.36176f, "Spittelauer Bruecke (U6)"},
			{"AT00002BRGA300001", 48.25667f, 16.37113f, "Schleusenkanal Strassenbruecke"},
			{"AT00002BRGA300032", 48.23544f, 16.36173f, "Spittelauer Steg"},
			{"AT00003BRGA119201", 48.17177f, 16.48009f, "Freudenauer Hafenbruecke (Eisenbahnbruecke)"},
			{"AT00003BRGA119202", 48.17190f, 16.47970f, "Freudenauer Hafenbruecke"},
			{"AT00004BRGA119981", 48.40223f, 15.64686f, "Strassenbruecke Hafen Krems"},
			{"AT00005BRGA121272", 48.28197f, 14.34358f, "Hafenbruecke Voestalpine Werkshafen Linz"},
			{"AT00006BRGA120940", 48.16526f, 14.70556f, "Strassenbruecke Altarm Wallsee"},
			{"AT00008BRGA119168", 48.15789f, 16.52713f, "Rohrbruecke Tankhafen Lobau"},
			{"AT00011BRGA100045", 48.21107f, 16.96452f, "Fahrradbruecke der Freiheit"},
			{"AT00025BRGA100006", 48.25767f, 16.36943f, "Eisenbahnbruecke Donaukanal"},
			{"AT00025BRGA119334", 48.25924f, 16.36918f, "Schemerlbruecke"},
			{"ATG0001", 48.58198f, 13.50321f, "Achleiten"},
			{"ATG0002", 48.32997f, 14.18136f, "Wilhering"},
			{"ATG0003", 48.23901f, 14.53254f, "Mauthausen"},
			{"ATG0004", 48.17941f, 15.08449f, "Ybbs"},
			{"ATG0005", 48.38232f, 15.46251f, "Kienstock"},
			{"ATG0006", 48.32729f, 16.33419f, "Korneuburg"},
			{"ATG0007", 48.11544f, 16.80554f, "Wildungsmauer"},
			{"ATG0008", 48.22737f, 14.85717f, "Grein"},
			{"ATG0012", 48.16654f, 16.98378f, "Thebnerstrassl"},
			{"ATG0014", 48.39779f, 15.51830f, "Duernstein"},
			{"ATG0015", 48.21196f, 16.37862f, "Schwedenbruecke"},
			{"CZG0001", 50.78211f, 14.20944f, "Decin"},
			{"CZG0005", 50.02706f, 14.39665f, "Praha-Chuchle"},
			{"CZG0013", 50.65367f, 14.04257f, "Usti nad Labem"},
			{"CZG0014", 50.35221f, 14.46925f, "Melnik (water level)"},
			{"CZG0015", 48.93252f, 17.29639f, "Straznice"},
			{"CZG0016", 49.30160f, 17.39939f, "Kromeriz"},
			{"CZG0017", 49.13248f, 17.50198f, "Spytihnev"},
			{"CZG0018", 50.23776f, 14.59271f, "Kostelec nad Labem"},
			{"CZG0019", 50.04501f, 15.57197f, "Prelouc"},
		};
		const Object *end = objects + sizeof(objects) / sizeof(objects[0]);
		const Object *at = std::lower_bound(objects, end, code, [](const Object &o, const std::string &c) { return c.compare(o.code) > 0; });
		return at != end && code == at->code ? at : nullptr;
	}
}
