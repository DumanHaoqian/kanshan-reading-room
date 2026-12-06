"""语音输入: a short recording from the chat box, turned into text by Doubao.

The browser records a 16 kHz mono WAV clip. The server streams its samples to
Doubao's 流式语音识别 2.0 (WebSocket, 流式输入、整句输出) and returns the
sentence. The key comes from DOUBAO_API_KEY (new-console API key, sent as
X-Api-Key) and never leaves this process. Only the standard library is used.
"""
import base64
import gzip
import json
import os
import socket
import ssl
import struct
import uuid
import zlib

HOST = "openspeech.bytedance.com"
PATH = "/api/v3/sauc/bigmodel_nostream"
# 豆包流式语音识别模型 2.0, billed by the hour. DOUBAO_ASR_RESOURCE can name another.
RESOURCE_ID = "volc.seedasr.sauc.duration"
TIMEOUT = 20
RATE = 16000
CHUNK = RATE * 2 // 5  # 200 ms of 16-bit samples
# 60 seconds of 16 kHz mono 16-bit WAV is about 1.9 MB.
AUDIO_LIMIT = 2 * 1024 * 1024
BODY_LIMIT = 4 * ((AUDIO_LIMIT + 2) // 3) + 1024
REPLY_LIMIT = 256 * 1024
SILENT = {20000003, 45000002}
NOT_GRANTED = 45000030

# The binary protocol's message kinds and flags.
FULL_REQUEST, AUDIO, SERVER_REPLY, SERVER_ERROR = 0x1, 0x2, 0x9, 0xF
LAST = 0x2


class VoiceError(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status


def is_configured():
    return bool(os.environ.get("DOUBAO_API_KEY", "").strip())


def clip(data):
    """The WAV bytes of a request {"audio": "<base64>"}, checked before any call."""
    audio = data.get("audio") if isinstance(data, dict) else None
    if not isinstance(audio, str) or not audio:
        raise VoiceError(400, "没有收到录音。")
    if len(audio) > BODY_LIMIT:
        raise VoiceError(413, "这段录音太长了，请分几次说。")
    try:
        raw = base64.b64decode(audio, validate=True)
    except ValueError as exc:
        raise VoiceError(400, "录音内容无效，请重试。") from exc
    if len(raw) > AUDIO_LIMIT:
        raise VoiceError(413, "这段录音太长了，请分几次说。")
    if len(raw) < 44 or raw[:4] != b"RIFF" or raw[8:12] != b"WAVE":
        raise VoiceError(415, "录音需要是 WAV 格式。")
    return raw


def samples(raw):
    """The 16 kHz mono 16-bit PCM inside a WAV file, wherever its chunks sit."""
    fmt, offset = None, 12
    while offset + 8 <= len(raw):
        name, size = raw[offset:offset + 4], struct.unpack("<I", raw[offset + 4:offset + 8])[0]
        body = raw[offset + 8:offset + 8 + size]
        if name == b"fmt " and len(body) >= 16:
            fmt = struct.unpack("<HHIIHH", body[:16])
        elif name == b"data":
            if not fmt or (fmt[0], fmt[1], fmt[2], fmt[5]) != (1, 1, RATE, 16):
                raise VoiceError(415, "录音需要是 16 kHz 单声道 16 位 PCM。")
            return body[:len(body) // 2 * 2]
        offset += 8 + size + (size & 1)
    raise VoiceError(415, "录音里没有声音数据。")


# --- A minimal WebSocket client (RFC 6455), enough for one short exchange. ---

def open_socket():
    raw = socket.create_connection((HOST, 443), timeout=TIMEOUT)
    try:
        return ssl.create_default_context().wrap_socket(raw, server_hostname=HOST)
    except BaseException:
        raw.close()
        raise


def handshake(sock, key, resource):
    sock.sendall((f"GET {PATH} HTTP/1.1\r\nHost: {HOST}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
                  f"Sec-WebSocket-Key: {base64.b64encode(os.urandom(16)).decode()}\r\nSec-WebSocket-Version: 13\r\n"
                  f"X-Api-Key: {key}\r\nX-Api-Resource-Id: {resource}\r\nX-Api-Connect-Id: {uuid.uuid4()}\r\n\r\n")
                 .encode("latin-1"))
    head = b""
    while b"\r\n\r\n" not in head:
        chunk = sock.recv(1024)
        if not chunk or len(head) > 16384:
            raise VoiceError(502, "豆包语音暂时无法识别，请稍后重试。")
        head += chunk
    status = head.split(b"\r\n", 1)[0].split(b" ")
    code = int(status[1]) if len(status) > 1 and status[1].isdigit() else 0
    if code in (401, 403):
        raise VoiceError(503, "豆包语音拒绝了密钥：请检查 DOUBAO_API_KEY，并确认已开通流式语音识别 2.0。")
    if code == 429:
        raise VoiceError(429, "语音识别请求过于频繁，请稍后再试。")
    if code != 101:
        raise VoiceError(502, "豆包语音暂时无法识别，请稍后重试。")
    return head.split(b"\r\n\r\n", 1)[1]


class Frames:
    def __init__(self, sock, pending=b""):
        self.sock, self.buffer = sock, pending

    def exact(self, n):
        while len(self.buffer) < n:
            chunk = self.sock.recv(65536)
            if not chunk:
                raise ConnectionError("Doubao closed the connection")
            self.buffer += chunk
        data, self.buffer = self.buffer[:n], self.buffer[n:]
        return data

    def send(self, payload, opcode=0x2):
        n, mask = len(payload), os.urandom(4)
        head = bytes([0x80 | opcode])
        head += bytes([0x80 | n]) if n < 126 else bytes([0xFE]) + struct.pack(">H", n) if n < 65536 \
            else bytes([0xFF]) + struct.pack(">Q", n)
        key = (mask * (n // 4 + 1))[:n]
        masked = (int.from_bytes(payload, "big") ^ int.from_bytes(key, "big")).to_bytes(n, "big") if n else b""
        self.sock.sendall(head + mask + masked)

    def receive(self):
        """The next whole binary message, or None once the server closes."""
        message = b""
        while True:
            b0, b1 = self.exact(2)
            n = b1 & 0x7F
            if n == 126:
                n = struct.unpack(">H", self.exact(2))[0]
            elif n == 127:
                n = struct.unpack(">Q", self.exact(8))[0]
            if n > REPLY_LIMIT:
                raise VoiceError(502, "豆包语音返回了过长的结果。")
            mask = self.exact(4) if b1 & 0x80 else b""
            data = self.exact(n)
            if mask:
                data = bytes(byte ^ mask[i % 4] for i, byte in enumerate(data))
            opcode = b0 & 0x0F
            if opcode == 0x8:
                return None
            if opcode == 0x9:
                self.send(data, 0xA)
                continue
            if opcode in (0x0, 0x1, 0x2):
                message += data
                if len(message) > REPLY_LIMIT:
                    raise VoiceError(502, "豆包语音返回了过长的结果。")
                if b0 & 0x80:
                    return message


# --- Doubao's binary messages: a 4-byte header, a size, and a gzip payload. ---

def pack(kind, flags, payload, is_json):
    body = gzip.compress(payload)
    return bytes([0x11, (kind << 4) | flags, (0x10 if is_json else 0x00) | 0x01, 0]) + struct.pack(">I", len(body)) + body


def unpack(message):
    if len(message) < 8:
        raise ValueError("short message")
    kind, flags = message[1] >> 4, message[1] & 0x0F
    serial, compressed = message[2] >> 4, message[2] & 0x0F
    rest = message[(message[0] & 0x0F) * 4:]
    if flags & 0x1:
        rest = rest[4:]  # sequence number
    if kind == SERVER_ERROR:
        code, size = struct.unpack(">II", rest[:8])
        return kind, flags, {"code": code, "message": rest[8:8 + size].decode("utf-8", "replace")}
    size = struct.unpack(">I", rest[:4])[0]
    payload = rest[4:4 + size]
    if compressed == 1:
        payload = gzip.decompress(payload)
    return kind, flags, json.loads(payload) if serial == 1 and payload else {}


def transcribe(raw):
    key = os.environ.get("DOUBAO_API_KEY", "").strip()
    if not key:
        raise VoiceError(503, "语音输入尚未启用：请在服务端配置 DOUBAO_API_KEY。")
    pcm = samples(raw)
    if not pcm:
        return ""
    resource = os.environ.get("DOUBAO_ASR_RESOURCE", "").strip() or RESOURCE_ID
    request = {"user": {"uid": "kanshan-reader"},
               "audio": {"format": "pcm", "codec": "raw", "rate": RATE, "bits": 16, "channel": 1},
               "request": {"model_name": "bigmodel", "enable_itn": True, "enable_punc": True}}
    try:
        sock = open_socket()
    except TimeoutError as exc:
        raise VoiceError(504, "语音识别超时，请重试。") from exc
    except OSError as exc:
        raise VoiceError(502, "服务端暂时无法连接豆包语音，请稍后重试。") from exc
    try:
        frames = Frames(sock, handshake(sock, key, resource))
        frames.send(pack(FULL_REQUEST, 0, json.dumps(request).encode("utf-8"), True))
        chunks = [pcm[i:i + CHUNK] for i in range(0, len(pcm), CHUNK)]
        for i, chunk in enumerate(chunks):
            frames.send(pack(AUDIO, LAST if i == len(chunks) - 1 else 0, chunk, False))
        text = ""
        while True:
            message = frames.receive()
            if message is None:
                raise VoiceError(502, "豆包语音没有给出结果，请重试。")
            kind, flags, body = unpack(message)
            if kind == SERVER_ERROR:
                if body["code"] in SILENT:
                    return ""
                if body["code"] == NOT_GRANTED:
                    raise VoiceError(503, "豆包语音拒绝了密钥：请确认这个 DOUBAO_API_KEY 已开通流式语音识别 2.0。")
                raise VoiceError(502, "豆包语音暂时无法识别，请稍后重试。")
            if kind != SERVER_REPLY:
                continue
            result = body.get("result")
            if isinstance(result, dict) and isinstance(result.get("text"), str):
                text = result["text"]
            if flags & LAST:
                return text.strip()
    except TimeoutError as exc:
        raise VoiceError(504, "语音识别超时，请重试。") from exc
    except (ValueError, KeyError, TypeError, struct.error, zlib.error, EOFError, OSError) as exc:
        raise VoiceError(502, "豆包语音暂时无法识别，请稍后重试。") from exc
    finally:
        try:
            sock.close()
        except OSError:
            pass
