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

#ifdef HASRTLSDR

#include <cstring>
#include <cstdlib>

#include "RTLSDR.h"
#include "Logger.h"
#include "Message.h"

namespace Device
{

	//---------------------------------------
	// Device RTLSDR

	static const char *libusbErrorName(int rc)
	{
		switch (rc)
		{
		case 0:    return "success";
		case -1:   return "I/O error";
		case -2:   return "invalid parameter";
		case -3:   return "access denied";
		case -4:   return "no such device";
		case -5:   return "not found / no compatible driver";
		case -6:   return "resource busy";
		case -7:   return "timeout";
		case -8:   return "overflow";
		case -9:   return "pipe error";
		case -10:  return "interrupted";
		case -11:  return "out of memory";
		case -12:  return "not supported";
		case -99:  return "other error";
		default:   return "unknown";
		}
	}

	void RTLSDR::Open(uint64_t h)
	{
		int rc = rtlsdr_open(&dev, (uint32_t)h);
		if (rc != 0)
			throw std::runtime_error("RTLSDR: cannot open device (error " + std::to_string(rc) + ": " + libusbErrorName(rc) + ").");

		Device::Open(h);

		char v[256] = {0}, p[256] = {0}, s[256] = {0};
		rtlsdr_get_usb_strings(dev, v, p, s);

		product = std::string(p);
		serial = std::string(s);
		vendor = std::string(v);
	}

#ifdef HASRTL_ANDROID
	void RTLSDR::OpenWithFileDescriptor(int f)
	{
		int rc = rtlsdr_open_android(&dev, f);
		if (rc != 0)
			throw std::runtime_error("RTLSDR: cannot open device (error " + std::to_string(rc) + ": " + libusbErrorName(rc) + ").");

		Device::Open(f);

		char v[256] = {0}, p[256] = {0}, s[256] = {0};
		rtlsdr_get_usb_strings(dev, v, p, s);

		product = std::string(p);
		serial = std::string(s);
		vendor = std::string(v);
	}
#endif

	void RTLSDR::Close()
	{
		Device::Close();

		if (dev)
		{
			if (bias_tee)
				setBiasTee(0);

			rtlsdr_close(dev);
			dev = nullptr;
		}
	}

	void RTLSDR::Play()
	{
		fifo.Init(BUFFER_SIZE, BUFFER_COUNT);

		applySettings();

		Device::Play();

		rtlsdr_reset_buffer(dev);

		async_thread = std::thread(&RTLSDR::RunAsync, this);
		run_thread = std::thread(&RTLSDR::Run, this);

		SleepSystem(10);
	}

	void RTLSDR::Stop()
	{
		if (Device::isStreaming())
		{
			Device::Stop();
			fifo.Halt();

			if (async_thread.joinable())
			{
				rtlsdr_cancel_async(dev);
				async_thread.join();
			}
			if (run_thread.joinable())
				run_thread.join();
		}
	}

	void RTLSDR::RunAsync()
	{
		rtlsdr_read_async(dev, (rtlsdr_read_async_cb_t) & (RTLSDR::callback_static), this, 0, BUFFER_SIZE);

		// did we terminate too early?
		if (isStreaming())
		{
			Error() << "RTLSDR: lost device. Terminating.";
			lost = true;
		}
	}

	void RTLSDR::Run()
	{
		try
		{
			while (isStreaming())
			{
				if (fifo.Wait())
				{
					RAW r = {Format::CU8, fifo.Front(), fifo.BlockSize()};

					Send(&r, 1, tag);
					fifo.Pop();
				}
				else
				{
					if (isStreaming())
						Error() << "RTLSDR: timeout.";
				}
			}
		}
		catch (std::exception &e)
		{
			Error() << "RTLSDR Run: " << e.what();
			StopRequest(true);
		}
	}

	void RTLSDR::callback(CU8 *buf, int len)
	{
		if (isStreaming() && !fifo.Push((char *)buf, len))
			Error() << "RTLSDR: buffer overrun.";
	}

	void RTLSDR::callback_static(CU8 *buf, uint32_t len, void *ctx)
	{
		((RTLSDR *)ctx)->callback(buf, len);
	}

	void RTLSDR::setTuner_GainMode(int a)
	{
		if (rtlsdr_set_tuner_gain_mode(dev, a) != 0)
			throw std::runtime_error("RTLSDR: cannot set gain mode.");
	}

	void RTLSDR::setRTL_AGC(int a)
	{
		if (rtlsdr_set_agc_mode(dev, a) != 0)
			throw std::runtime_error("RTLSDR: cannot set RTL AGC.");
	}

	void RTLSDR::setBiasTee(int a)
	{
#ifndef HASRTLSDR_BIASTEE
		throw std::runtime_error("RTLSDR: bias tee not supported in this version of librtlsdr.");
#else
		if (rtlsdr_set_bias_tee(dev, a) != 0)
			throw std::runtime_error("RTLSDR: cannot set bias tee.");
#endif
	}

	void RTLSDR::setBandwidth(int a)
	{
#ifndef HASRTLSDR_TUNERBW
		if (a != DEFAULT_BANDWIDTH)
			Warning() << "RTLSDR: setting of bandwidth not supported in this version of librtlsdr, ignoring.";
#else
		if (rtlsdr_set_tuner_bandwidth(dev, a) != 0)
			Warning() << "RTLSDR: tuner bandwidth of " << a / 1000 << "K not accepted, the tuner keeps its own.";
#endif
	}

	void RTLSDR::setTuner_Gain(FLOAT32 a)
	{
		int g = (int)(a * 10);

		if (rtlsdr_set_tuner_gain_mode(dev, 1) != 0)
			throw std::runtime_error("RTLSDR: cannot set gain mode.");

		int nGains = rtlsdr_get_tuner_gains(dev, nullptr);
		if (nGains <= 0 || nGains > 1000)
			throw std::runtime_error("RTLSDR: cannot get tuner gains.");

		std::vector<int> gains(nGains);
		rtlsdr_get_tuner_gains(dev, gains.data());

		int gain = gains[0];

		for (const auto &h : gains)
			if (std::abs(h - g) < std::abs(g - gain))
				gain = h;

		if (rtlsdr_set_tuner_gain(dev, gain) != 0)
			throw std::runtime_error("RTLSDR: cannot set tuner gain.");
	}

	void RTLSDR::setFrequencyCorrection(int ppm)
	{
		if (ppm != 0 && rtlsdr_set_freq_correction(dev, ppm) < 0)
			throw std::runtime_error("RTLSDR: cannot set ppm error.");
	}

	void RTLSDR::applySettings()
	{
		if (rtlsdr_set_center_freq(dev, frequency) < 0)
			throw std::runtime_error("RTLSDR: cannot set frequency.");
		if (rtlsdr_set_sample_rate(dev, sample_rate) < 0)
			throw std::runtime_error("RTLSDR: cannot set sample rate.");

		setFrequencyCorrection(freq_offset);
		setTuner_GainMode(tuner_AGC ? 0 : 1);

		if (!tuner_AGC)
			setTuner_Gain(tuner_Gain);
		if (RTL_AGC)
			setRTL_AGC(1);
		if (bias_tee)
			setBiasTee(1);
		if (tuner_bandwidth)
			setBandwidth(tuner_bandwidth);
	}

	void RTLSDR::getDeviceList(std::vector<Description> &DeviceList)
	{
		int DeviceCount = rtlsdr_get_device_count();

		for (int i = 0; i < DeviceCount; i++)
		{
			char v[256] = {0}, p[256] = {0}, s[256] = {0};
			int rc = rtlsdr_get_device_usb_strings(i, v, p, s);
			if (rc != 0)
			{
				Info() << "RTLSDR: device " << i << " present but not accessible (error "
					   << rc << ": " << libusbErrorName(rc) << "); may need a WinUSB driver.";
				continue;
			}
			DeviceList.push_back(Description(v, p, s, (uint64_t)i, Type::RTLSDR));
		}
	}

	Setting &RTLSDR::applyKey(AIS::Keys key, const std::string &arg)
	{
		switch (key)
		{
		case AIS::KEY_SETTING_TUNER:
		{
			double temp;
			tuner_AGC = Util::Parse::AutoFloat(arg, 0, 50, temp);
			tuner_Gain = (FLOAT32)temp;
			break;
		}
		case AIS::KEY_SETTING_BUFFER_COUNT:
			BUFFER_COUNT = Util::Parse::Integer(arg, 1, 100);
			break;
		case AIS::KEY_SETTING_RTLAGC:
			RTL_AGC = Util::Parse::Switch(arg);
			break;
		case AIS::KEY_SETTING_BIASTEE:
			bias_tee = Util::Parse::Switch(arg);
			break;
		default:
			Device::applyKey(key, arg);
			break;
		}
		return *this;
	}

	void RTLSDR::report(std::vector<AIS::Metric> &values)
	{
		if (tuner_AGC)
			return;
		AIS::Metric m;
		m.key = AIS::KEY_GAIN;
		m.value = tuner_Gain;
		values.push_back(m);
	}

	std::string RTLSDR::Get()
	{
		std::string str = " tuner " + Util::Convert::toString(tuner_AGC, tuner_Gain);
		str += " rtlagc " + Util::Convert::toString(RTL_AGC) + " biastee " + Util::Convert::toString(bias_tee);
		str += " buffer_count " + std::to_string(BUFFER_COUNT);

		return Device::Get() + str;
	}
}

#endif
