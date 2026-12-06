"""语音输入: the clip checks, the stream sent to Doubao, and the endpoint."""
import base64
from contextlib import closing
import gzip
import http.client
import json
import os
from pathlib import Path
import struct
import sys
import threading
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import kanshan_server as app
import kanshan_voice as voice


def wav(samples=1600):
    data = b"\x00\x00" * samples
    return (b"RIFF" + struct.pack("<I", 36 + len(data)) + b"WAVEfmt " + struct.pack("<IHHIIHH", 16, 1, 1, 16000, 32000, 2, 16)
            + b"data" + struct.pack("<I", len(data)) + data)


def server_message(text=None, flags=0x1, seq=1, error=None):
    """One of Doubao's binary replies, as its WebSocket frame."""
    if error is not None:
        detail = "失败".encode()
        message = bytes([0x11, 0xF0, 0x10, 0]) + struct.pack(">II", error, len(detail)) + detail
    else:
        body = gzip.compress(json.dumps({"result": {"text": text or ""}}).encode())
        message = bytes([0x11, 0x90 | flags, 0x11, 0]) + (struct.pack(">i", seq) if flags & 1 else b"") \
            + struct.pack(">I", len(body)) + body
    return ws_frame(message)


def ws_frame(payload, opcode=0x2):
    n = len(payload)
    return bytes([0x80 | opcode]) + (bytes([n]) if n < 126 else bytes([126]) + struct.pack(">H", n)) + payload


class FakeSocket:
    """Plays Doubao's side from a script and keeps what the client sent."""
    def __init__(self, status="101 Switching Protocols", replies=()):
        self.incoming = f"HTTP/1.1 {status}\r\nUpgrade: websocket\r\n\r\n".encode() + b"".join(replies)
        self.sent, self.closed = b"", False

    def sendall(self, data):
        self.sent += data

    def recv(self, n):
        data, self.incoming = self.incoming[:n], self.incoming[n:]
        return data

    def close(self):
        self.closed = True

    def client_frames(self):
        """The handshake text, then each unmasked frame as (opcode, payload)."""
        head, rest = self.sent.split(b"\r\n\r\n", 1)
        frames = []
        while rest:
            opcode, n = rest[0] & 0x0F, rest[1] & 0x7F
            at = 2
            if n == 126:
                n, at = struct.unpack(">H", rest[2:4])[0], 4
            elif n == 127:
                n, at = struct.unpack(">Q", rest[2:10])[0], 10
            mask, data = rest[at:at + 4], rest[at + 4:at + 4 + n]
            frames.append((opcode, bytes(b ^ mask[i % 4] for i, b in enumerate(data))))
            rest = rest[at + 4 + n:]
        return head.decode(), frames


def doubao_message(payload):
    kind, flags = payload[1] >> 4, payload[1] & 0x0F
    size = struct.unpack(">I", payload[4:8])[0]
    return kind, flags, gzip.decompress(payload[8:8 + size])


class TranscribeTest(unittest.TestCase):
    def call(self, sock, key="test-key", clip=None):
        with patch.dict(os.environ, {"DOUBAO_API_KEY": key, "DOUBAO_ASR_RESOURCE": ""}), \
                patch.object(voice, "open_socket", return_value=sock):
            return voice.transcribe(clip or wav(16000))

    def test_streams_the_samples_with_the_new_console_key_and_reads_the_final_sentence(self):
        sock = FakeSocket(replies=[server_message(""), server_message("看山"), server_message(" 看山你好。 ", flags=0x3, seq=-3)])
        self.assertEqual(self.call(sock), "看山你好。")
        self.assertTrue(sock.closed)
        head, frames = sock.client_frames()
        self.assertTrue(head.startswith("GET /api/v3/sauc/bigmodel_nostream HTTP/1.1"))
        self.assertIn("X-Api-Key: test-key", head)
        self.assertIn("X-Api-Resource-Id: volc.seedasr.sauc.duration", head)
        self.assertNotIn("X-Api-App-Key", head)
        messages = [doubao_message(payload) for opcode, payload in frames]
        kind, flags, request = messages[0]
        self.assertEqual((kind, flags), (0x1, 0))
        self.assertEqual(json.loads(request)["audio"], {"format": "pcm", "codec": "raw", "rate": 16000, "bits": 16, "channel": 1})
        audio = messages[1:]
        self.assertEqual(b"".join(chunk for _, _, chunk in audio), b"\x00\x00" * 16000, "the samples without the header")
        self.assertEqual([flags for _, flags, _ in audio], [0] * (len(audio) - 1) + [0x2], "only the last is marked last")
        self.assertTrue(all(len(chunk) <= voice.CHUNK for _, _, chunk in audio))

    def test_a_ping_is_answered_and_the_other_resource_can_be_named(self):
        sock = FakeSocket(replies=[ws_frame(b"hi", 0x9), server_message("好", flags=0x3)])
        with patch.dict(os.environ, {"DOUBAO_API_KEY": "k", "DOUBAO_ASR_RESOURCE": "volc.seedasr.sauc.concurrent"}), \
                patch.object(voice, "open_socket", return_value=sock):
            self.assertEqual(voice.transcribe(wav()), "好")
        head, frames = sock.client_frames()
        self.assertIn("X-Api-Resource-Id: volc.seedasr.sauc.concurrent", head)
        self.assertIn((0xA, b"hi"), frames)

    def test_silence_is_an_empty_answer_and_failures_are_explained(self):
        self.assertEqual(self.call(FakeSocket(replies=[server_message(error=20000003)])), "")
        cases = [(FakeSocket("403 Forbidden"), 503), (FakeSocket("500 Internal Server Error"), 502),
                 (FakeSocket(replies=[server_message(error=45000030)]), 503),
                 (FakeSocket(replies=[server_message(error=55000031)]), 502),
                 (FakeSocket(replies=[server_message("半句")]), 502),
                 (FakeSocket(replies=[ws_frame(b"\x03\xe8", 0x8)]), 502),
                 (FakeSocket(replies=[ws_frame(b"\x11\x91")]), 502)]
        for sock, status in cases:
            with self.subTest(status=status), self.assertRaises(voice.VoiceError) as ctx:
                self.call(sock)
            self.assertEqual(ctx.exception.status, status)
            self.assertTrue(sock.closed)
        for problem, status in ((TimeoutError(), 504), (OSError("unreachable"), 502)):
            with self.subTest(problem=problem), patch.dict(os.environ, {"DOUBAO_API_KEY": "k"}), \
                    patch.object(voice, "open_socket", side_effect=problem), self.assertRaises(voice.VoiceError) as ctx:
                voice.transcribe(wav())
            self.assertEqual(ctx.exception.status, status)

    def test_without_a_key_nothing_is_sent(self):
        with patch.dict(os.environ, {"DOUBAO_API_KEY": ""}), patch.object(voice, "open_socket") as opened, \
                self.assertRaises(voice.VoiceError) as ctx:
            voice.transcribe(wav())
        self.assertEqual(ctx.exception.status, 503)
        opened.assert_not_called()

    def test_only_a_16khz_mono_wav_clip_within_the_limit_is_accepted(self):
        self.assertEqual(voice.clip({"audio": base64.b64encode(wav()).decode()}), wav())
        too_long = base64.b64encode(b"RIFF" + b"\x00" * 4 + b"WAVE" + b"\x00" * voice.AUDIO_LIMIT).decode()
        for data, status in [({}, 400), ({"audio": 3}, 400), ({"audio": "not base64!"}, 400),
                             ({"audio": base64.b64encode(b"OggS" + b"\x00" * 60).decode()}, 415),
                             ({"audio": too_long}, 413)]:
            with self.subTest(status=status), self.assertRaises(voice.VoiceError) as ctx:
                voice.clip(data)
            self.assertEqual(ctx.exception.status, status)
        # Extra chunks before the samples are skipped; other sample formats are refused.
        listed = wav()[:36] + b"LIST" + struct.pack("<I", 3) + b"abc\x00" + wav()[36:]
        self.assertEqual(voice.samples(listed), b"\x00\x00" * 1600)
        stereo = wav()[:22] + struct.pack("<H", 2) + wav()[24:]
        for clip in (stereo, wav()[:24] + struct.pack("<I", 44100) + wav()[28:], wav()[:36]):
            with self.assertRaises(voice.VoiceError) as ctx:
                voice.samples(clip)
            self.assertEqual(ctx.exception.status, 415)


class EndpointTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = app.make_server(port=0)
        cls.worker = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.worker.start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.worker.join()
        cls.server.server_close()

    def fetch(self, method, path, data=None):
        with closing(http.client.HTTPConnection("127.0.0.1", self.server.server_port)) as conn:
            body = json.dumps(data).encode() if data is not None else None
            conn.request(method, path, body=body, headers={"Content-Type": "application/json"})
            result = conn.getresponse()
            return result.status, json.loads(result.read())

    def test_status_says_whether_voice_is_on(self):
        for key, on in (("", False), ("test-key", True)):
            with self.subTest(on=on), patch.dict(os.environ, {"DOUBAO_API_KEY": key}):
                self.assertIs(self.fetch("GET", "/api/kanshan/status")[1]["voice"], on)

    def test_a_clip_comes_back_as_text_and_a_bad_one_never_reaches_doubao(self):
        clip = base64.b64encode(wav()).decode()
        with patch.object(voice, "transcribe", return_value="继续读下一页") as transcribe:
            self.assertEqual(self.fetch("POST", "/api/kanshan/transcribe", {"audio": clip}), (200, {"text": "继续读下一页"}))
            self.assertEqual(transcribe.call_args.args[0], wav())
            status, body = self.fetch("POST", "/api/kanshan/transcribe", {"audio": "bm90IGEgd2F2IGF0IGFsbA=="})
            self.assertEqual(status, 415)
            self.assertEqual(transcribe.call_count, 1)
        with patch.object(voice, "transcribe", side_effect=voice.VoiceError(503, "语音输入尚未启用")):
            self.assertEqual(self.fetch("POST", "/api/kanshan/transcribe", {"audio": clip}), (503, {"error": "语音输入尚未启用"}))


if __name__ == "__main__":
    unittest.main()
