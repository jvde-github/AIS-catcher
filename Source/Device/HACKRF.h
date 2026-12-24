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

#include "Device.h"

#ifdef HASHACKRF

#include <hackrf.h>

namespace Device
{
	class HACKRF : public Device
	{

		int LNA_Gain = 8;
		int VGA_Gain = 20;
		bool preamp = false;

		hackrf_device *device = nullptr;
		static hackrf_device_list_t *list;
		std::string serial;

		static int callback_static(hackrf_transfer *tf);
		void callback(uint8_t *, int);

		void applySettings();

	public:
		HACKRF() : Device(Format::CS8, 6144000, Type::HACKRF, "HACKRF") { continuous = true; }

		void Open(uint64_t h);
		void Close();
		void Play();
		void Stop();

		bool isStreaming()
		{
			if (!Device::isStreaming())
				return false;
			if (hackrf_is_streaming(device) != HACKRF_TRUE)
				lost = true;
			return !lost;
		}

		void getDeviceList(std::vector<Description> &DeviceList);

		std::string getProduct() { return "HACKRF"; }
		std::string getVendor() { return "Great Scott Gadgets"; }
		std::string getSerial() { return serial; }

		void setFormat(Format f) {}

		Setting &applyKey(AIS::Keys key, const std::string &arg);
		std::string Get();
	};
}

#else // HASHACKRF

namespace Device
{
	class HACKRF : public Unavailable
	{
	public:
		HACKRF() : Unavailable("HACKRF", "HASHACKRF", Type::HACKRF) {}
	};
}

#endif // HASHACKRF
