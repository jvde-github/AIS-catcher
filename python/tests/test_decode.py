import concurrent.futures
import json
import os
import subprocess
import sys
import sysconfig
import textwrap

import aiscat


SAMPLE_A = b"!AIVDM,1,1,,A,15MgK45P3@G?fl0E`JbR0OwT0@MS,0*4E\r\n"
SAMPLE_B = b"!AIVDM,1,1,,B,177KQJ5000G?tO`K>RA1wUbN0TKH,0*5C\r\n"
SAMPLE_TYPE5 = (
    b"!AIVDM,2,1,4,A,55O0W7`00001L@gCWGA2uItLth@DqtL5@F22220j1h742t0Ht0000000,0*08\r\n"
    b"!AIVDM,2,2,4,A,000000000000000,2*20\r\n"
)
SAMPLE_TYPE26_MAX = (
    b"!AIVDM,4,1,7,A,J1mg=5AEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEE,0*69\r\n"
    b"!AIVDM,4,2,7,A,EEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEE,0*17\r\n"
    b"!AIVDM,4,3,7,A,EEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEE,0*16\r\n"
    b"!AIVDM,4,4,7,A,EEEEE@4SA@,4*76\r\n"
)
# The same 1068 armored bits with zero fill bits declared; checksum adjusted.
SAMPLE_TYPE26_TOO_LONG = SAMPLE_TYPE26_MAX.replace(b",4*76\r\n", b",0*72\r\n")


SAMPLES_ATON_NAME = (
    (b"!AIVDM,1,1,,A,EfjHCJBW7a:4@97W0h64ST:47bawjd<d@rReh1088;RP01B,2*28\r\n", "NORTH RONA LIGHTHOUSE"),
    (b"!AIVDM,1,1,,B,E>q7CQL`bPW@=47bh;PW@Jh40Wh4?n8P76BG020@@@RWHQ1CQp1U@0,4*76\r\n",
     "QUAN ZHOU WAN 5 HAO DENG FU"),
    (b"!AIVDM,2,1,9,A,E>jMjcwb42h7QRPW@1V2PW:`@Hh;`4qp:kfoCrOGwpev688=d<3H0PDT,0*6A\r\n"
     b"!AIVDM,2,2,9,A,RADP,0*18\r\n", "THE OCEAN CLEANUP 1   600M BARRIER"),
    (b"!AIVDM,1,1,,,E>jHCD09b92PVh6WWa4W3h77hHR02u0p>oC0P1088;Rf006H2,2*2F\r\n", "STREAM MOORING NO 1D"),
    # the second one again, its name ended by a '@' after its first two words
    (b"!AIVDM,1,1,,B,E>q7CQL`bPW@=47bP;PW@Jh40Wh4?n8P76BG020@@@RWHQ1CQp1U@0,4*4E\r\n", "QUAN ZHOU"),
)


def unescape_binary_packet(packet):
    decoded = bytearray()
    index = 0
    while index < len(packet):
        value = packet[index]
        if value == 0xAD:
            index += 1
            value = {0xAD: 0xAD, 0xAE: 0x0A, 0xAF: 0x0D}[packet[index]]
        decoded.append(value)
        index += 1
    return bytes(decoded)


def test_decode_type1():
    dec = aiscat.Decoder()
    n = dec.feed(SAMPLE_A)
    assert n >= 1, f"expected >= 1 pending, got {n}"
    msg = dec.next()
    assert msg is not None
    assert msg.get("type") == 1
    assert msg.get("mmsi") == 366730000
    assert abs(msg["lat"] - 37.803802) < 1e-3
    assert abs(msg["lon"] - (-122.392532)) < 1e-3
    # Meta envelope should be stripped
    for stripped in ("class", "device", "version", "scaled", "signalpower", "ppm", "nmea"):
        assert stripped not in msg, f"expected {stripped!r} to be stripped"
    print(msg)


def test_decode_two_sentences():
    dec = aiscat.Decoder()
    dec.feed(SAMPLE_A + SAMPLE_B)
    msgs = []
    m = dec.next()
    while m is not None:
        msgs.append(m)
        m = dec.next()
    assert len(msgs) == 2, f"expected 2 messages, got {len(msgs)}"
    print(f"decoded {len(msgs)} messages")
    for m in msgs:
        print(" ", m)


def test_decode_max_length_type26():
    dec = aiscat.Decoder()
    assert dec.feed(SAMPLE_TYPE26_MAX) == 1
    msg = dec.next()
    assert msg is not None
    assert msg["type"] == 26
    assert msg["mmsi"] == 123456789
    assert msg["radio"] == 0x12345

    binary_dec = aiscat.Decoder(format="binary")
    assert binary_dec.feed(SAMPLE_TYPE26_MAX) == 1
    encoded_packet = binary_dec.next()
    packet = unescape_binary_packet(encoded_packet)
    assert packet[:2] == b"\xac\x00"
    assert int.from_bytes(packet[12:14], "big") == 1064

    binary_roundtrip = aiscat.Decoder()
    assert binary_roundtrip.feed(encoded_packet) == 1
    roundtrip_msg = binary_roundtrip.next()
    assert roundtrip_msg["type"] == 26
    assert roundtrip_msg["radio"] == 0x12345

    oversized_dec = aiscat.Decoder()
    assert oversized_dec.feed(SAMPLE_TYPE26_TOO_LONG) == 0
    assert oversized_dec.next() is None


def test_decode_aton_name_extension():
    for sentences, name in SAMPLES_ATON_NAME:
        msg = aiscat.decode(*sentences.split())
        assert msg["type"] == 21
        assert msg["name"] == name, f"expected {name!r}, got {msg['name']!r}"


def sentence(*fields):
    """One !AIVDM sentence from (value, bits) pairs, text as six-bit characters."""
    bits = ""
    for value, size in fields:
        if isinstance(value, str):
            value = value.ljust(size // 6, "@")
            bits += "".join(format(ord(c) & 63, "06b") for c in value)
        else:
            bits += format(value & ((1 << size) - 1), "0%db" % size)
    fill = -len(bits) % 6
    bits += "0" * fill
    six = [int(bits[i:i + 6], 2) for i in range(0, len(bits), 6)]
    body = "AIVDM,1,1,,A,%s,%d" % ("".join(chr(v + 48 if v < 40 else v + 56) for v in six), fill)
    check = 0
    for c in body:
        check ^= ord(c)
    return "!%s*%02X" % (body, check)


def broadcast(dac, fid, *fields):
    return aiscat.decode(sentence((8, 6), (0, 2), (2442000, 30), (0, 2), (dac, 10), (fid, 6), *fields))


def test_decode_clearance_time():
    header = (6, 6), (0, 2), (2442000, 30), (0, 2), (244123456, 30), (0, 2), (1, 10), (18, 6)
    when = (77, 10), (3, 4), (14, 5), (9, 5), (45, 6)
    msg = aiscat.decode(sentence(*header, *when, ("EUROPOORT 7", 120), ("NLRTM", 30),
                                 (int(4.05 * 60000), 25), (int(-51.95 * 60000), 24), (0, 43)))
    assert (msg["linkage_id"], msg["month"], msg["day"], msg["hour"], msg["minute"]) == (77, 3, 14, 9, 45)
    assert (msg["berth_name"], msg["port_locode"]) == ("EUROPOORT 7", "NLRTM")
    assert abs(msg["berth_lon"] - 4.05) < 1e-4 and abs(msg["berth_lat"] + 51.95) < 1e-4

    msg = aiscat.decode(sentence(*header, (0, 10), (0, 4), (0, 5), (24, 5), (60, 6), ("", 120), ("", 30),
                                 (181 * 60000, 25), (91 * 60000, 24), (0, 43)))
    assert not {"linkage_id", "month", "day", "hour", "minute", "berth_lon", "berth_lat"} & set(msg)


def test_decode_convoy():
    msg = broadcast(200, 11, (0, 3), (300, 9), (12345678, 27), (1, 2), (0, 27), (0, 2), (2310001, 27), (3, 2), (0, 5))
    assert msg["convoy_formation"] == 300
    assert msg["convoy_barges"] == "12345678,1;02310001,3"
    assert "convoy_barges" not in broadcast(200, 11, (0, 3), (5, 9))


def test_decode_us_area_notice():
    lon, lat = (int(-70.5 * 600000), 28), (int(42.25 * 600000), 27)
    msg = broadcast(366, 22, (9, 10), (1, 7), (6, 4), (2, 5), (23, 5), (59, 6), (1440, 18),
                    (0, 3), (1, 2), lon, lat, (4, 3), (250, 12), (0, 15),
                    (1, 3), (2, 2), lon, lat, (12, 8), (34, 8), (45, 9), (0, 5),
                    (2, 3), (0, 2), lon, lat, (4000, 12), (10, 9), (350, 9),
                    (5, 3), ("WHALES", 84), (0, 3), (0, 1))
    assert msg["area_shapes"] == ("c,-70.50000,42.25000,2500;r,-70.50000,42.25000,1200,3400,45;"
                                  "s,-70.50000,42.25000,4000,10,350")
    assert (msg["area_notice_type"], msg["area_notice_duration"], msg["area_notice_name"]) == (1, 1440, "WHALES")


def test_decode_us_area_notice_samples():
    # the sample data published with area notice 2.3 in IALA's register
    for sentences, kind, duration, shapes, text in (
        ((b"!AIVDM,1,1,0,A,85M:Ih1KUQU6jAs85`0MKFaH;k4>42l0000,2*0E",), 13, 2880, "c,-71.93500,41.23667,1800", None),
        ((b"!AIVDM,1,1,0,A,85M:Ih1KUQVhjAs80e1MKJCh;iDq1@:2`00,2*12",), 97, 360, "r,-71.91000,41.14167,400,200,42", None),
        ((b"!AIVDM,1,1,0,A,85M:Ih1KUQW5BAs80e2eKiP8;hoV06BgL80,2*5E",), 10, 360, "s,-71.75167,41.11667,5000,175,225", None),
        ((b"!AIVDM,2,1,0,A,85M:Ih1KUQ`tBAs85`0=KshH;iLe4000031JvP=uo0`GVBo8C0OA<000000000,0*0F",
          b"!AIVDM,2,2,0,A,05D5CDP<9>5Pi0000,2*00"), 120, 2880, "c,-71.68167,41.14833,0", "TEST LINE 1"),
    ):
        msg = aiscat.decode(*sentences)
        assert (msg["mmsi"], msg["dac"], msg["fid"]) == (366123456, 366, 22)
        assert (msg["month"], msg["day"], msg["hour"], msg["minute"]) == (9, 4, 15, 25)
        assert (msg["area_notice_type"], msg["area_notice_duration"]) == (kind, duration)
        assert msg.get("area_notice_name") == text
        assert ("data" in msg) == (kind == 120)  # its two polylines are only in the payload
        got, want = msg["area_shapes"].split(","), shapes.split(",")
        assert got[0] == want[0] and len(got) == len(want)
        assert all(abs(float(a) - float(b)) < 2e-5 for a, b in zip(got[1:], want[1:]))


def test_country_codes():
    for mmsi, code in ((244123456, "NL"), (550123456, "TL"), (638123456, "SS"), (608123456, "SH"), (618123456, "TF"),
                       (635123456, "TF"), (823212345, "GB"), (111232506, "GB"), (992351234, "GB"), (970123456, None)):
        msg = aiscat.decode(sentence((1, 6), (0, 2), (mmsi, 30), (0, 130)), country=True)
        assert msg.get("country_code") == code, mmsi


# Free-threading: independent Decoders must work on different threads. On GIL builds these pass trivially.

def test_import_does_not_enable_gil():
    if not sysconfig.get_config_var("Py_GIL_DISABLED"):
        return

    code = """
import sys
import aiscat
assert not sys._is_gil_enabled()
"""
    env = os.environ.copy()
    env.pop("PYTHON_GIL", None)
    subprocess.run([sys.executable, "-c", textwrap.dedent(code)], check=True, env=env)


def test_independent_decoders_from_multiple_threads():
    if sysconfig.get_config_var("Py_GIL_DISABLED"):
        assert not sys._is_gil_enabled()

    def worker(iterations):
        dec = aiscat.Decoder()
        count = 0
        for i in range(iterations):
            dec.feed(SAMPLE_A if i % 2 == 0 else SAMPLE_B)
            while True:
                msg = dec.next()
                if msg is None:
                    break
                assert msg["type"] == 1
                count += 1
        return count

    iterations = 1000
    workers = 4
    with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as executor:
        counts = list(executor.map(worker, [iterations] * workers))

    assert counts == [iterations] * workers


def test_multifragment_decoders_from_multiple_threads():
    def worker(iterations):
        dec = aiscat.Decoder()
        count = 0
        for _ in range(iterations):
            dec.feed(SAMPLE_TYPE5)
            msg = dec.next()
            assert msg is not None
            assert msg["type"] == 5
            assert dec.next() is None
            count += 1
        return count

    iterations = 250
    workers = 4
    with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as executor:
        counts = list(executor.map(worker, [iterations] * workers))

    assert counts == [iterations] * workers


def test_json_decoders_from_multiple_threads():
    def worker(iterations):
        dec = aiscat.Decoder(format="json")
        count = 0
        for _ in range(iterations):
            dec.feed(SAMPLE_A)
            msg = dec.next()
            assert msg is not None
            assert json.loads(msg)["type"] == 1
            assert dec.next() is None
            count += 1
        return count

    iterations = 250
    workers = 4
    with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as executor:
        counts = list(executor.map(worker, [iterations] * workers))

    assert counts == [iterations] * workers


def test_nmea_tag_decoders_from_multiple_threads():
    def worker(iterations):
        dec = aiscat.Decoder(format="nmea_tag")
        count = 0
        for _ in range(iterations):
            dec.feed(SAMPLE_TYPE5)
            msg = dec.next()
            assert msg is not None
            assert msg.count(b"!AIVDM") == 2
            assert b"g:1-2-" in msg
            assert b"g:2-2-" in msg
            assert dec.next() is None
            count += 1
        return count

    iterations = 250
    workers = 4
    with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as executor:
        counts = list(executor.map(worker, [iterations] * workers))

    assert counts == [iterations] * workers


if __name__ == "__main__":
    test_decode_type1()
    test_decode_two_sentences()
    test_decode_max_length_type26()
    test_decode_aton_name_extension()
    test_decode_clearance_time()
    test_decode_convoy()
    test_decode_us_area_notice()
    test_decode_us_area_notice_samples()
    test_country_codes()
    test_import_does_not_enable_gil()
    test_independent_decoders_from_multiple_threads()
    test_multifragment_decoders_from_multiple_threads()
    test_json_decoders_from_multiple_threads()
    test_nmea_tag_decoders_from_multiple_threads()
    print("OK")
