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

#include <cstring>

#include "AIS-catcher.h"
#include "Network.h"
#include "Convert.h"
#include "Parse.h"
#include "Helper.h"
#include "Logger.h"

namespace IO
{
	// streamed into a log line, which binds a reference: without a definition
	// only an optimizing build folds it and -O0 fails to link
	const size_t HTTPStreamer::MSG_LIST_MAX;

#ifdef _WIN32
	static class WSA
	{
	public:
		WSA()
		{
			WSADATA wsaData;
			WSAStartup(MAKEWORD(2, 2), &wsaData);
		}

		~WSA() { WSACleanup(); }
	} _wsa;
#endif

	void HTTPStreamer::Start()
	{
		http.setStats(&stats);
		http.setTimeout(TIMEOUT);

		if (!running)
		{

			running = true;
			terminate = false;

			run_thread = std::thread(&HTTPStreamer::process, this);
			std::string filter_str = filter.Get();
			Debug() << "HTTP: start thread (" << Util::Parse::URLForLog(url) << ")" << (!filter_str.empty() ? ", " + filter_str : "");
		}
	}

	void HTTPStreamer::Stop()
	{
		if (running)
		{

			running = false;
			terminate = true;
			run_thread.join();

			Debug() << "HTTP: stop thread (" << Util::Parse::URLForLog(url) << ").";
		}
	}

	void HTTPStreamer::Receive(const JSON::JSON *data, int len, TAG &tag)
	{

		for (int i = 0; i < len; i++)
		{
			const AIS::Message &msg = *(AIS::Message *)data[i].binary;
			if (filter.include(msg, tag) == AIS::Filter::Result::Included)
			{
				const std::lock_guard<std::mutex> lock(msg_list_mutex);
				count(msg);
				stats.messages++;

				if (protocol == UploadProtocol::NMEA)
				{
					for (const auto &nmea : msg.sentences())
						enqueue(nmea);
				}
				else
				{
					std::string s;
					builder.stringify(data[i], s);
					enqueue(std::move(s));
				}
			}
		}
	}

	void HTTPStreamer::Receive(const AIS::GPS *data, int len, TAG &tag)
	{
		if (!filter.includeGPS() || len <= 0 || !data[len - 1].hasPosition())
			return;
		const std::lock_guard<std::mutex> lock(msg_list_mutex);
		lat = std::to_string(data[len - 1].getLat());
		lon = std::to_string(data[len - 1].getLon());
	}

	void HTTPStreamer::post()
	{
		// Post even when send_list is empty: the station heartbeat (lat/lon,
		// receiver info) keeps aggregators alive between message bursts.
		std::list<std::string> send_list;
		std::string lat_snap, lon_snap;
		int pos_snap, drop_snap;

		{
			const std::lock_guard<std::mutex> lock(msg_list_mutex);
			send_list.splice(send_list.begin(), msg_list);
			lat_snap = lat;
			lon_snap = lon;
			pos_snap = pos_count;
			drop_snap = dropped_count;
			msg_count = pos_count = dropped_count = 0;
		}

		const size_t sent = send_list.size();

		post_body.clear();
		int r;

		if (protocol == UploadProtocol::AISCATCHER || protocol == UploadProtocol::AIRFRAMES)
		{
			const std::string now = Util::Convert::toTimeStr(std::time(0));

			JSON::Writer w(post_body);
			w.beginObject()
				.kv("protocol", protocol_string)
				.kv("encodetime", now)
				.kv_raw_opt("stationid", stationid)
				.kv_raw_opt("station_lat", lat_snap)
				.kv_raw_opt("station_lon", lon_snap)
				.key("receiver")
				.beginObject()
				.kv("description", "AIS-catcher " VERSION)
				.kv("version", VERSION_NUMBER)
				.kv_raw_opt("engine", model)
				.kv_raw_opt("setting", model_setting)
				.endObject()
				.key("device")
				.beginObject()
				.kv_raw_opt("product", product)
				.kv_raw_opt("vendor", vendor)
				.kv_raw_opt("serial", serial)
				.kv_raw_opt("setting", device_setting)
				.endObject()
				.key("msgs")
				.beginArray();
			for (const auto &m : send_list)
				w.raw_val(m);
			w.endArray().endObject().finish();

			r = http.Post(post_body, gzip, false, "");
		}
		else if (UploadProtocol::APRS == protocol)
		{
			const std::string now = Util::Convert::toTimeStr(std::time(0));

			JSON::Writer w(post_body);
			w.beginObject().kv("protocol", "jsonais").kv("encodetime", now).key("groups").beginArray().beginObject().key("path").beginArray().beginObject().kv_raw_opt("name", stationid).kv_raw_opt("url", url_json).endObject().endArray().key("msgs").beginArray();

			for (const auto &m : send_list)
				w.raw_val(m);

			w.endArray().endObject().endArray().endObject().finish();

			r = http.Post(post_body, gzip, true, "jsonais");
		}
		else
		{
			for (const auto &m : send_list)
			{
				post_body += m;
				post_body += '\n';
			}

			r = http.Post(post_body, gzip, false, "");
		}

		if (drop_snap && !dropped_warned)
		{
			dropped_warned = true;
			Warning() << "HTTP Client [" << Util::Parse::URLForLog(url) << "]: batch over " << MSG_LIST_MAX << " messages, " << drop_snap
					  << " dropped. Lower 'interval' (now " << INTERVAL << "s).";
		}

		std::string counts = std::to_string(sent) + " messages";
		if (drop_snap)
			counts += ", " + std::to_string(drop_snap) + " dropped";
		counts += ", " + std::to_string(pos_snap) + " positions";

		const bool failed = r < 200 || r > 299;
		failing = failed;
		// a post that failed lost its batch
		if (failed)
			stats.dropped += (uint64_t)sent;
		if (!failed && !show_response)
			return;

		std::string reply = r >= 100 ? http.getResponse().substr(0, 200) : std::string();
		for (char &c : reply)
			if ((unsigned char)c < 32)
				c = ' ';
		reply.erase(reply.find_last_not_of(' ') + 1);

		const std::string line = "HTTP Client [" + Util::Parse::URLForLog(url) + "]: " + (failed ? IO::httpStatusString(r) : "return code " + std::to_string(r)) +
								 " (" + counts + ")" + (reply.empty() ? "" : ": " + reply);
		if (failed)
			Error() << line;
		else
			Info() << line;
	}

	void HTTPStreamer::process()
	{
		do
		{
			for (int i = 0; i < INTERVAL && !terminate; i++)
				SleepSystem(1000);
			if (!url.empty())
				post();
		} while (!terminate);
	}

	Setting &HTTPStreamer::applyKey(AIS::Keys key, const std::string &arg)
	{
		switch (key)
		{
		// the uploads are built from the JSON stream: a format of the message stream would send nothing
		case AIS::KEY_SETTING_MSGFORMAT:
			OutputMessage::applyKey(key, arg);
			if (!usesJSONStream())
				throw std::runtime_error("HTTP: msgformat " + arg + " is not one an HTTP output sends; for NMEA lines use protocol NMEA");
			break;
		case AIS::KEY_SETTING_JSON:
			Warning() << "HTTP: the json option is ignored; an HTTP output always sends JSON";
			break;
		case AIS::KEY_SETTING_URL:
			http.setURL(arg);
			url = Util::Parse::URLWithoutCredentials(arg);
			url_json = JSON::Writer::escape(url);
			break;
		case AIS::KEY_SETTING_USERPWD:
			http.setUserPwd(arg);
			break;
		case AIS::KEY_SETTING_SSL_VERIFY:
		{
			bool v = Util::Parse::Switch(arg);
			http.setVerifyCertificates(v);
			if (!v)
				Warning() << "HTTP [" << Util::Parse::URLForLog(url) << "]: TLS certificate verification disabled (ssl_verify off)";
			break;
		}
		case AIS::KEY_SETTING_ID:
		case AIS::KEY_SETTING_CALLSIGN:
		case AIS::KEY_SETTING_STATIONID:
			stationid = JSON::Writer::escape(arg);
			break;
		case AIS::KEY_SETTING_INTERVAL:
			INTERVAL = Util::Parse::Integer(arg, 1, 60 * 60 * 24);
			break;
		case AIS::KEY_SETTING_TIMEOUT:
			TIMEOUT = Util::Parse::Integer(arg, 1, 30);
			break;
		case AIS::KEY_SETTING_MODEL:
			model = JSON::Writer::escape(arg);
			break;
		case AIS::KEY_SETTING_MODEL_SETTING:
			model_setting = JSON::Writer::escape(arg);
			break;
		case AIS::KEY_SETTING_PRODUCT:
			product = JSON::Writer::escape(arg);
			break;
		case AIS::KEY_SETTING_VENDOR:
			vendor = JSON::Writer::escape(arg);
			break;
		case AIS::KEY_SETTING_SERIAL:
			serial = JSON::Writer::escape(arg);
			break;
		case AIS::KEY_SETTING_LAT:
			lat = std::to_string(Util::Parse::Float(arg));
			break;
		case AIS::KEY_SETTING_LON:
			lon = std::to_string(Util::Parse::Float(arg));
			break;
		case AIS::KEY_SETTING_DEVICE_SETTING:
			device_setting = JSON::Writer::escape(arg);
			break;
		case AIS::KEY_SETTING_GZIP:
			gzip = Util::Parse::Switch(arg);
			if (gzip && !zip.installed())
				throw std::runtime_error("HTTP: ZLIB not installed");
			break;
		case AIS::KEY_SETTING_RESPONSE:
			show_response = Util::Parse::Switch(arg);
			break;
		case AIS::KEY_SETTING_PROTOCOL:
		{
			std::string a = arg;
			Util::Convert::toUpper(a);

			if (a == "AISCATCHER")
			{
				protocol_string = "jsonaiscatcher";
				protocol = UploadProtocol::AISCATCHER;
			}
			else if (a == "MINIMAL")
			{
				builder.setMap(JSON_DICT_MINIMAL);
				protocol_string = "jsonaiscatcher";
				protocol = UploadProtocol::AISCATCHER;
			}
			else if (a == "AIRFRAMES")
			{
				builder.setMap(JSON_DICT_MINIMAL);
				protocol_string = "airframes";
				protocol = UploadProtocol::AIRFRAMES;
				gzip = zip.installed();
				INTERVAL = 30;
			}
			else if (a == "LIST")
			{
				protocol = UploadProtocol::LIST;
			}
			else if (a == "NMEA")
			{
				protocol = UploadProtocol::NMEA;
			}
			else if (a == "APRS")
			{
				builder.setMap(JSON_DICT_APRS);
				protocol = UploadProtocol::APRS;
			}
			else
				throw std::runtime_error("HTTP: error - unknown protocol");
			break;
		}
		default:
			return OutputMessage::applyKey(key, arg);
		}
		return *this;
	}

	UDPStreamer::~UDPStreamer()
	{
		Stop();
	}

	// under the lock. The address found and a socket to it take the place of what there was;
	// on an error, which is returned, what there was stays
	std::string UDPStreamer::open(std::unique_ptr<Net::AddressInfo> found)
	{
		if (!found->isSuccess())
			return "address and/or port not valid: " + found->getErrorMessage();

		const struct addrinfo *a = found->get();
		SOCKET s = socket(a->ai_family, a->ai_socktype, a->ai_protocol);
		if (s == -1)
			return "cannot create socket";

		int on = 1;
		if (!Net::setNonBlocking(s) || (broadcast && setsockopt(s, SOL_SOCKET, SO_BROADCAST, (char *)&on, sizeof(on)) < 0))
		{
			Net::closeSocket(s);
			return "cannot configure socket";
		}

		if (sock != -1)
			Net::closeSocket(sock);
		sock = s;
		address = std::move(found);
		up = true;
		return "";
	}

	void UDPStreamer::Start()
	{
		std::string info = "UDP: open socket for host: " + host + ", port: " + port;
		info += ", persist: " + Util::Convert::toString(persistent);
		if (broadcast)
			info += ", broadcast: true";
		if (reset > 0)
			info += ", reset: " + std::to_string(reset);

		Info() << info << ", " << startInfo();

		std::lock_guard<std::mutex> lock(mtx);
		if (sock != -1)
			throw std::runtime_error("UDP: internal error, socket already defined.");

		last_lookup = Net::Clock::now();
		const struct addrinfo hints = Net::lookupHints(SOCK_DGRAM, IPPROTO_UDP);
		const std::string error = open(std::unique_ptr<Net::AddressInfo>(new Net::AddressInfo(host, port, &hints)));
		if (error.empty())
			return;
		if (!persistent)
			throw std::runtime_error("UDP (" + host + ":" + port + "): " + error);
		Warning() << "UDP (" << host << ":" << port << "): " << error << ". Nothing is sent to it; retrying.";
	}

	void UDPStreamer::poll()
	{
		std::unique_lock<std::mutex> lock(mtx, std::try_to_lock);
		if (!lock.owns_lock())
			return;

		if (std::unique_ptr<Net::AddressInfo> found = resolver.take())
		{
			const bool was_down = sock == -1;
			const std::string error = open(std::move(found));
			// the pause counts from the result, not from the start of the lookup
			last_lookup = Net::Clock::now();
			if (error.empty())
			{
				failures = 0;
				Info() << "UDP (" << host << ":" << port << "): " << (was_down ? "host found, sending" : "socket recreated");
			}
			else
			{
				failures++;
				(was_down || failures > 1 ? Debug() : Warning()) << "UDP (" << host << ":" << port << "): " << error << (was_down ? ", retrying." : ", socket kept.");
			}
		}

		// a lookup while there is no address, and one every `reset` minutes
		const int wait = sock == -1 ? Protocol::backoff(failures) : 60 * reset;
		if (wait > 0 && Net::secondsSince(last_lookup) > wait)
		{
			last_lookup = Net::Clock::now();
			resolver.start(host, port, Net::lookupHints(SOCK_DGRAM, IPPROTO_UDP));
		}
	}

	void UDPStreamer::Stop()
	{
		std::lock_guard<std::mutex> lock(mtx);
		if (sock != -1)
		{
			Debug() << "UDP: close socket for host: " << host << ", port: " << port;
			Net::closeSocket(sock);
			sock = -1;
		}
		up = false;
		address.reset();
		resolver.cancel();
	}

	Setting &UDPStreamer::applyKey(AIS::Keys key, const std::string &arg)
	{
		switch (key)
		{
		case AIS::KEY_SETTING_HOST:
			host = arg;
			break;
		case AIS::KEY_SETTING_PORT:
			port = arg;
			break;
		case AIS::KEY_SETTING_BROADCAST:
			broadcast = Util::Parse::Switch(arg);
			break;
		case AIS::KEY_SETTING_RESET:
			reset = Util::Parse::Integer(arg, 1, 24 * 60);
			break;
		case AIS::KEY_SETTING_PERSIST:
			persistent = Util::Parse::Switch(arg);
			break;
		case AIS::KEY_SETTING_UUID:
			setUUID(arg);
			break;
		default:
			return OutputMessage::applyKey(key, arg);
		}
		return *this;
	}

	// TCP output to server

	void TCPClientStreamer::Start()
	{
		std::string info = "TCP feed: open socket for host: " + host + ", port: " + port;
		info += ", persist: " + Util::Convert::toString(persistent);
		info += ", keep_alive: " + Util::Convert::toString(keep_alive);
		if (reset > 0)
			info += ", reset: " + std::to_string(reset);
		info += ", " + startInfo() + ", status: ";

		// Set up TCP connection
		tcp.setStats(&stats);
		tcp.setOptionKey(AIS::KEY_SETTING_HOST, host);
		tcp.setOptionKey(AIS::KEY_SETTING_PORT, port);
		tcp.setOptionKey(AIS::KEY_SETTING_TIMEOUT, std::to_string(persistent ? 0 : CONNECT_TIMEOUT));
		tcp.setOptionKey(AIS::KEY_SETTING_KEEP_ALIVE, Util::Convert::toString(keep_alive));
		if (reset > 0)
			tcp.setOptionKey(AIS::KEY_SETTING_RESET, std::to_string(reset));

		session = &tcp;

		if (session->connect() && session->waitConnected(persistent ? 2 : 0))
			Info() << info << "connected";
		else if (persistent)
			Info() << info << "pending";
		else
		{
			Info() << info << "failed";
			throw std::runtime_error("TCP feed cannot connect to " + host + " port " + port);
		}
	}

	void TCPClientStreamer::polled()
	{
		if (!persistent && !session->isConnected() && !session->isConnecting() && !stop_requested)
		{
			Critical() << "TCP feed: connection lost, requesting termination.";
			stop_requested = true;
			StopRequest(true);
		}
	}

	Setting &TCPClientStreamer::applyKey(AIS::Keys key, const std::string &arg)
	{
		switch (key)
		{
		case AIS::KEY_SETTING_HOST:
			host = arg;
			break;
		case AIS::KEY_SETTING_PORT:
			port = arg;
			break;
		case AIS::KEY_SETTING_KEEP_ALIVE:
			keep_alive = Util::Parse::Switch(arg);
			break;
		case AIS::KEY_SETTING_PERSIST:
			persistent = Util::Parse::Switch(arg);
			break;
		case AIS::KEY_SETTING_RESET:
			reset = Util::Parse::Integer(arg, 0, 3600);
			break;
		case AIS::KEY_SETTING_UUID:
			setUUID(arg);
			break;
		default:
			return OutputMessage::applyKey(key, arg);
		}
		return *this;
	}

	HubStreamer::HubStreamer() : SessionStreamer("Hub")
	{
		SetKey(AIS::KEY_SETTING_DESCRIPTION, "Community Feed")
			.SetKey(AIS::KEY_SETTING_MSGFORMAT, "COMMUNITY_HUB")
			.SetKey(AIS::KEY_SETTING_FILTER, "on")
			.SetKey(AIS::KEY_SETTING_GPS, "off")
			.SetKey(AIS::KEY_SETTING_REMOVE_EMPTY, "on")
			.SetKey(AIS::KEY_SETTING_OWN_INTERVAL, "10")
			.SetKey(AIS::KEY_SETTING_INCLUDE_SAMPLE_START, "on");
	}

	void HubStreamer::Start()
	{
		tcp.setStats(&stats);
		tcp.setOptionKey(AIS::KEY_SETTING_HOST, AISCATCHER_URL);
		tcp.setOptionKey(AIS::KEY_SETTING_PORT, AISCATCHER_PORT);
		tcp.setOptionKey(AIS::KEY_SETTING_TIMEOUT, "0");
		tcp.setOptionKey(AIS::KEY_SETTING_KEEP_ALIVE, "on");
		tcp.setOptionKey(AIS::KEY_SETTING_RESET, "180");

		hub.setUUID(uuid);
		session = tcp.add(&hub);

		session->connect();
		bool ready = session->waitConnected(2);

		last_send = Net::Clock::now();
		Info() << "Hub feed: open socket for host: " << AISCATCHER_URL << ", port: " << AISCATCHER_PORT << ", " << startInfo() << ", status: " << (ready ? "connected" : "pending");
	}

	void HubStreamer::polled()
	{
		if (session->isConnected() && Net::secondsSince(last_send) >= KEEPALIVE_S)
		{
			last_send = Net::Clock::now();
			hub.keepAlive();
		}
	}

	Setting &HubStreamer::applyKey(AIS::Keys key, const std::string &arg)
	{
		if (key == AIS::KEY_SETTING_UUID)
		{
			setUUID(arg);
			return *this;
		}
		return OutputMessage::applyKey(key, arg);
	}

	void TCPlistenerStreamer::Start()
	{
		Info() << "TCP listener: open at port " << port << ", " << startInfo();

		TCPServer::setStats(&stats);

		if (!TCPServer::start(port))
		{
			throw std::runtime_error("TCP listener: cannot start server at port " + std::to_string(port) + ".");
		}
	}

	Setting &TCPlistenerStreamer::applyKey(AIS::Keys key, const std::string &arg)
	{
		switch (key)
		{
		case AIS::KEY_SETTING_PORT:
			port = Util::Parse::Integer(arg, 0, 0xFFFF);
			break;
		case AIS::KEY_SETTING_TIMEOUT:
			timeout = Util::Parse::Integer(arg);
			break;
		default:
			return OutputMessage::applyKey(key, arg);
		}
		return *this;
	}

	void MQTTStreamer::Start()
	{
		const std::string info = Util::Convert::toString(protocol) + " feed: " + session->getHost() + ", port: " + session->getPort() + ", " + startInfo();

		tcp.setStats(&stats);
		tls.setStats(&stats);

		switch (protocol)
		{

		case PROTOCOL::TLS:
			session = tcp.add(&tls);
			break;
		case PROTOCOL::MQTT:
			session = tcp.add(&mqtt);
			break;
		case PROTOCOL::MQTTS:
			session = tcp.add(&tls);
			session = tls.add(&mqtt);
			break;
		case PROTOCOL::WS:
			session = tcp.add(&ws);
			break;
		case PROTOCOL::WSMQTT:

			session = tcp.add(&ws);
			session = ws.add(&mqtt);

			ws.setOptionKey(AIS::KEY_SETTING_PROTOCOLS, "mqtt");
			ws.setOptionKey(AIS::KEY_SETTING_BINARY, "on");
			break;
		case PROTOCOL::WSSMQTT:

			session = tcp.add(&tls);
			session = tls.add(&ws);
			session = ws.add(&mqtt);

			ws.setOptionKey(AIS::KEY_SETTING_PROTOCOLS, "mqtt");
			ws.setOptionKey(AIS::KEY_SETTING_BINARY, "on");
			break;
		case PROTOCOL::CAN:
#if defined(__linux__) && !defined(__ANDROID__)
			can.setInterface(tcp.getHost());
			session = can.add(&node);
			break;
#else
			throw std::runtime_error("NMEA2000: a CAN interface is written on Linux only.");
#endif
		default:
			break;
		}

		session->connect();
		Info() << info << ", status: " << (session->waitConnected(2) ? "connected" : "pending");
	}

	Setting &MQTTStreamer::applyKey(AIS::Keys key, const std::string &arg)
	{
		switch (key)
		{
		case AIS::KEY_SETTING_URL:
		{
			std::string prot, host, port, path, username, password;
			Util::Parse::URL(arg, prot, username, password, host, port, path);

			ws.setPath(path);
			if (!host.empty())
				SetKey(AIS::KEY_SETTING_HOST, host);
			if (!port.empty())
				SetKey(AIS::KEY_SETTING_PORT, port);
			if (!prot.empty())
				SetKey(AIS::KEY_SETTING_PROTOCOL, prot);
			if (!username.empty())
				SetKey(AIS::KEY_SETTING_USERNAME, username);
			if (!password.empty())
				SetKey(AIS::KEY_SETTING_PASSWORD, password);
			break;
		}
		case AIS::KEY_SETTING_PROTOCOL:
		{
			std::string a = arg;
			if (!Util::Parse().Protocol(a, protocol))
				throw std::runtime_error("MQTT output: unknown protocol: " + arg);
#ifndef HASOPENSSL
			if (protocol == PROTOCOL::TLS || protocol == PROTOCOL::MQTTS || protocol == PROTOCOL::WSSMQTT)
				throw std::runtime_error("MQTT output: " + arg + " needs a build with OpenSSL.");
#endif

			switch (protocol)
			{
			case PROTOCOL::NONE:
			case PROTOCOL::MQTT:
			case PROTOCOL::WS:
			case PROTOCOL::WSMQTT:
			case PROTOCOL::TXT:
			case PROTOCOL::TLS:
			case PROTOCOL::TCP:
			case PROTOCOL::WSSMQTT:
			case PROTOCOL::MQTTS:
				break;
			case PROTOCOL::CAN:
				fmt = MessageFormat::N2K;
				break;
			default:
				throw std::runtime_error("MQTT output: unsupported protocol: " + arg);
			}
			break;
		}
		case AIS::KEY_SETTING_TOPIC:
			mqtt.setOptionKey(AIS::KEY_SETTING_TOPIC, arg);
			topic_template.set(arg);
			break;
		default:
			if (!tcp.setOptionKey(key, arg) && !mqtt.setOptionKey(key, arg) && !ws.setOptionKey(key, arg) && !tls.setOptionKey(key, arg))
				return OutputMessage::applyKey(key, arg);
			break;
		}
		return *this;
	}
}
