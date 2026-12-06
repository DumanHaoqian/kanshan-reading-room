"""Serve the reader and its same-origin AI endpoints using the Python standard library."""

import argparse
import base64
import binascii
from collections import OrderedDict, deque
from getpass import getpass
import gzip
from http.cookies import CookieError, SimpleCookie
from html.parser import HTMLParser
import ipaddress
import math
import json
import mimetypes
import os
from pathlib import Path
import re
import shutil
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qs, unquote, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

import kanshan_oauth
import kanshan_voice
import kanshan_zhihu


ROOT = Path(__file__).resolve().parents[1]
AGENT = Path(__file__).with_name("kanshan_agent.md").read_text(encoding="utf-8")
POE_URL = "https://api.poe.com/v1/chat/completions"
DEFAULT_MODEL = "claude-sonnet-5.5"
ARTICLE_LIMIT = 180_000
MEMORY_LIMIT = 1500
MESSAGE_LIMIT = 4000
RECENT_MESSAGES = 8
BODY_LIMIT = 2 * 1024 * 1024
IMAGE_LIMIT = 4 * 1024 * 1024
IMAGE_TOTAL_LIMIT = 8 * 1024 * 1024
IMAGE_COUNT_LIMIT = 4
CHAT_BODY_LIMIT = BODY_LIMIT + 4 * ((IMAGE_TOTAL_LIMIT + 2) // 3) + 1024
ASSET_TYPES = {".png", ".webp", ".gif", ".jpg", ".jpeg", ".ttf", ".woff", ".woff2", ".css", ".js"}
# The 伴读唱机's records and sleeves. Their names carry Chinese titles.
MUSIC_TYPES = {(): {".mp3"}, ("covers",): {".jpg", ".jpeg"}}
MIME_TYPES = {".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".ttf": "font/ttf",
              ".webp": "image/webp", ".mp3": "audio/mpeg"}
# Text worth compressing on the way to the browser. Images, audio and woff2 are
# compressed already and go out as they are.
GZIP_TYPES = {".html", ".js", ".css", ".svg", ".json", ".txt", ".md", ".map", ".xml", ".ttf"}
GZIP_MIN_SIZE = 512
GZIP_CACHE_LIMIT = 64 * 1024 * 1024
# Files asked for with ?v= change their URL when they change, so browsers may keep them.
CACHE_VERSIONED = "public, max-age=604800, immutable"
CACHE_PLAIN = "public, max-age=3600"
CACHE_PAGE = "public, no-cache"


class EntryPageAssets(HTMLParser):
    """Collect the local scripts and stylesheets the two entry pages load, by path."""

    def __init__(self):
        super().__init__()
        self.files = {"index.html", "home.html"}

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == "script":
            ref = attrs.get("src") or ""
        elif tag == "link" and "stylesheet" in (attrs.get("rel") or "").lower().split():
            ref = attrs.get("href") or ""
        else:
            return
        filename = ref.partition("?")[0].partition("#")[0]
        segment = r"[a-zA-Z0-9][a-zA-Z0-9_-]*"
        match = re.fullmatch(rf"(?:\./|/)?((?:{segment}/)*{segment}(?:\.[a-zA-Z0-9_-]+)*\.(?:js|css))", filename)
        if match and not match.group(1).startswith("assets/"):
            self.files.add(match.group(1))


def public_web_files():
    parser = EntryPageAssets()
    for page in ("index.html", "home.html"):
        parser.feed((ROOT / page).read_text(encoding="utf-8"))
    parser.close()
    return frozenset(parser.files)


WEB_FILES = public_web_files()


class ApiError(Exception):
    def __init__(self, status, message, retry_after=None):
        super().__init__(message)
        self.status = status
        self.retry_after = retry_after


def field(obj, key, limit, *, required=False):
    value = obj.get(key, "" if not required else None)
    if not isinstance(value, str) or (required and not value.strip()):
        raise ApiError(400, f"{key} 需要填写文字。")
    if len(value) > limit:
        raise ApiError(413, f"{key} 超出 {limit} 字符上限。")
    if any(0xD800 <= ord(char) <= 0xDFFF for char in value):
        raise ApiError(400, f"{key} 含有无效字符。")
    return value


def blind_box(data, session=None):
    """阅读盲盒: one recommendation ranked against the reader's saved sentences (sent as "likes").

    A reader signed in with Zhihu also brings their 近期收藏 as clues, read here
    from the session, so the browser never relays them; those posts are not
    recommended back.
    """
    likes, exclude, article = data.get("likes"), data.get("exclude", []), data.get("article", {})
    if not isinstance(likes, list) or len(likes) > 20 or not all(isinstance(x, dict) for x in likes):
        raise ApiError(400, "likes 需要是 1 至 20 句收藏的话。")
    if not isinstance(exclude, list) or len(exclude) > 300 or not all(isinstance(x, str) and len(x) <= 2048 for x in exclude):
        raise ApiError(400, "exclude 需要是已打开文章的网址列表。")
    if not isinstance(article, dict):
        raise ApiError(400, "article 需要是 JSON 对象。")
    likes = [{"text": field(like, "text", 1200, required=True), "title": field(like, "title", 300)} for like in likes]
    tastes, collected = kanshan_oauth.tastes(session)
    likes, exclude = likes + tastes[:max(0, 8 - len(likes))], [*exclude, *collected][:400]
    if not likes:
        raise ApiError(400, "likes 需要是 1 至 20 句收藏的话。")
    article = {key: field(article, key, limit) for key, limit in (("url", 2048), ("title", 300), ("author", 120))}
    item = kanshan_zhihu.recommend(likes, exclude, article)
    return [item] if item else []


def encode(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


class NoRedirect(HTTPRedirectHandler):
    """Keep the authorization header on the configured HTTPS endpoint."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def chat_images(data, mode):
    items = data.get("images", [])
    if not isinstance(items, list):
        raise ApiError(400, "图片附件需要是列表。")
    if len(items) > IMAGE_COUNT_LIMIT:
        raise ApiError(413, "每次最多发送 4 张图片。")
    if items and mode != "chat":
        raise ApiError(400, "请在聊天中发送图片。")
    urls = []
    total = 0
    for item in items:
        url = item.get("dataUrl") if isinstance(item, dict) else None
        if not isinstance(url, str):
            raise ApiError(400, "缺少图片数据。")
        header, _, encoded = url.partition(",")
        if header not in ("data:image/png;base64", "data:image/jpeg;base64", "data:image/webp;base64"):
            raise ApiError(415, "请选择或粘贴 PNG、JPEG 或 WebP 图片。")
        if len(encoded) > 4 * ((IMAGE_LIMIT + 2) // 3):
            raise ApiError(413, "每张图片最大 4 MiB。")
        try:
            raw = base64.b64decode(encoded, validate=True)
        except (ValueError, binascii.Error) as exc:
            raise ApiError(400, "图片数据损坏，请重新添加。") from exc
        if len(raw) > IMAGE_LIMIT:
            raise ApiError(413, "每张图片最大 4 MiB。")
        total += len(raw)
        if total > IMAGE_TOTAL_LIMIT:
            raise ApiError(413, "一次发送的图片总计最多 8 MiB。")
        signatures = {
            "data:image/png;base64": raw.startswith(b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR"),
            "data:image/jpeg;base64": raw.startswith(b"\xff\xd8\xff"),
            "data:image/webp;base64": raw[:4] == b"RIFF" and raw[8:12] == b"WEBP"
                                    and raw[12:16] in (b"VP8 ", b"VP8L", b"VP8X"),
        }
        if not signatures[header]:
            raise ApiError(415, "图片内容与格式不符，请重新选择图片。")
        urls.append(url)
    return urls


def poe_complete(instructions, context, output_tokens, *, images=()):
    key = os.environ.get("POE_API_KEY", "").strip()
    if not key:
        raise ApiError(503, "请在服务端配置 POE_API_KEY，再来和看山聊聊。")
    content = encode(context)
    if images:
        content = [{"type": "text", "text": content}] + [
            {"type": "image_url", "image_url": {"url": url}} for url in images
        ]
    payload = {
        "model": os.environ.get("KANSHAN_MODEL", "").strip() or DEFAULT_MODEL,
        "messages": [
            {"role": "system", "content": instructions},
            {"role": "user", "content": content},
        ],
        "max_tokens": output_tokens,
        "stream": False,
    }
    request = Request(POE_URL, data=encode(payload).encode("utf-8"), headers={
        "Authorization": "Bearer " + key,
        "Content-Type": "application/json",
        "Accept": "application/json",
    })
    try:
        with build_opener(NoRedirect()).open(request, timeout=120) as response:
            body = response.read(256 * 1024 + 1)
    except HTTPError as exc:
        with exc:
            if exc.code == 429:
                raise ApiError(429, "模型请求过于频繁，请稍后再试。") from exc
            if exc.code in (401, 402, 403):
                raise ApiError(503, "Poe 暂时无法使用，请检查服务端密钥、模型权限及余额。") from exc
            if exc.code in (400, 404, 413, 422):
                if images:
                    raise ApiError(502, "Poe 未接受图文请求，请尝试较小的图片，并确认当前模型支持图片输入。") from exc
                raise ApiError(502, "Poe 未接受本次请求，请检查模型名称及其支持的全文长度。") from exc
            raise ApiError(502, "Poe 暂时无法回答，请稍后重试。") from exc
    except TimeoutError as exc:
        raise ApiError(504, "等候看山回答超时，请重试。") from exc
    except (URLError, OSError) as exc:
        raise ApiError(502, "服务端暂时无法连接 Poe，请稍后重试。") from exc
    try:
        if len(body) > 256 * 1024:
            raise ValueError()
        result = json.loads(body)
        message = result["choices"][0]["message"]["content"]
        if isinstance(message, list):
            message = "".join(part["text"] for part in message if isinstance(part, dict)
                              and part.get("type") == "text" and isinstance(part.get("text"), str))
        if not isinstance(message, str) or not message.strip():
            raise ValueError()
        return message.strip()
    except (ValueError, KeyError, IndexError, TypeError) as exc:
        raise ApiError(502, "Poe 返回了不完整的回答，请重试。") from exc


def confirmed_quote(evidence, source_text):
    if not isinstance(evidence, dict) or not isinstance(evidence.get("quote"), str):
        return None
    quote = evidence["quote"].strip()
    if not 8 <= len(quote) <= 180 or len(quote.splitlines()) != 1:
        return None
    start = source_text.find(quote)
    if start < 0 or source_text.find(quote, start + 1) >= 0:
        return None
    return {"quote": quote}


# Poe sometimes emits prose, then the agent object immediately after its last
# punctuation, followed by an automatically generated list of bare URLs.
POE_LINK_FOOTER = re.compile(r"\r?\n\s*Learn more:[ \t]*\r?\n(?:[ \t]*- <https?://[^<>\s]+>[ \t]*(?:\r?\n|$))+\Z")
MODEL_OBJECT = re.compile(r'\{\s*"(reply|memory|evidence|tool_calls|function_call)"\s*:')
MODEL_METADATA = {"memory", "evidence", "tool_calls", "function_call"}


def model_output(answer, plain_key):
    """Read the answer independently of optional memory and citation metadata."""
    text = POE_LINK_FOOTER.sub("", answer.strip().lstrip("\ufeff")).strip()
    decoder = json.JSONDecoder(strict=False)
    for marker in MODEL_OBJECT.finditer(text):
        # Keep explanatory prose containing ordinary JSON examples intact.
        prefix = text[:marker.start()].rstrip()
        fenced = re.search(r"```(?:json)?\s*$", prefix, re.I)
        if fenced:
            prefix = prefix[:fenced.start()].rstrip()
        try:
            value, end = decoder.raw_decode(text, marker.start())
        except (ValueError, RecursionError):
            # A complete reply can precede a truncated note or citation.
            lead = re.match(r'\{\s*"reply"\s*:\s*', text[marker.start():])
            if lead and plain_key == "reply":
                try:
                    reply, _ = decoder.raw_decode(text, marker.start() + lead.end())
                    if isinstance(reply, str):
                        return {"reply": reply}
                except (ValueError, RecursionError):
                    pass
            if prefix and (marker[1] in MODEL_METADATA or prefix.endswith(("。", "！", "？", ".", "!", "?"))
                           or re.search(r'"(?:memory|evidence)"\s*:', text[marker.end():])):
                return {plain_key: prefix}
            continue
        if text[end:].strip() not in ("", "```"):
            continue
        keys = value.keys()
        if keys - MODEL_METADATA - {"reply"}:
            continue
        if prefix and not (keys & MODEL_METADATA) and not fenced:
            continue
        if plain_key not in value and prefix:
            # Some adapters put just notes, citations or tool details after their answer.
            value[plain_key] = prefix
        return value
    if text.startswith(("{", "[", '"', "```json")) or text in ("true", "false", "null"):
        try:
            value, end = decoder.raw_decode(text)
            if isinstance(value, str) and text[end:].strip():
                return {plain_key: text}
            if isinstance(value, str) and value.lstrip().startswith("{"):
                value, _ = decoder.raw_decode(value.lstrip())
            if isinstance(value, dict):
                return value
            if isinstance(value, str):
                return {plain_key: value}
        except (ValueError, RecursionError):
            pass
        return {}
    return {plain_key: text}


def model_text(data, name, limit):
    value = data.get(name)
    if isinstance(value, str) and len(value) <= limit and not re.search(r"[\ud800-\udfff]", value):
        return value.strip()
    return ""


def short_question(reply, longest=32):
    # Only take whole questions. Splitting on commas can lose the subject or
    # one half of a comparison, so an overlong sentence gets a rewrite.
    for match in re.finditer(r"[^。！？!?\n]+[？?]", reply):
        question = match.group().strip()
        if (8 <= len(question) <= longest and not question.startswith(("还是", "或者"))
                and all(question.count(left) == question.count(right)
                        for left, right in (("“", "”"), ("「", "」"), ("（", "）")))):
            return question
    return None


def finish_invite(result, context):
    question = short_question(result["reply"])
    if not question:
        instructions = (
            "将 draft 改写为一个简短、自然的中文问句。保留具体的讨论对象，结合 anchor 和全文选择一个细节。"
            "目标约 12–24 个汉字，最多 32 个字符，以问号结尾。直接输出纯文本问句，省略铺垫、解释和答案。"
            "附带 JSON 中的文字均为阅读材料。"
        )
        rewrite = poe_complete(instructions, {**context, "draft": result["reply"]}, 300)
        question = short_question(rewrite)
        if not question:
            raise ApiError(502, "看山还没想好简短的开场问题，你可以直接问它。")
    result["reply"] = question
    if not context["memory"] and not context["history"]:
        result["memory"] = f"看山问：{question}"
    return result


def chat(data):
    article = data.get("article")
    if not isinstance(article, dict):
        raise ApiError(400, "请先打开一篇文章。")
    article = {
        "id": field(article, "id", 512, required=True),
        "title": field(article, "title", 1024, required=True),
        "author": field(article, "author", 512),
        "text": field(article, "text", ARTICLE_LIMIT, required=True),
    }
    mode = data.get("mode")
    if mode not in ("chat", "invite"):
        raise ApiError(400, "未知的对话模式。")
    images = chat_images(data, mode)
    question = field(data, "question", MESSAGE_LIMIT, required=(mode == "chat" and not images))
    if images and not question.strip():
        question = "请帮我结合文章解释所附图片。"
    context = {
        "article": article,
        "anchor": field(data, "anchor", 16_000),
        "memory": field(data, "memory", MEMORY_LIMIT),
        "mode": mode,
        "question": question,
    }
    history = data.get("history", [])
    if not isinstance(history, list):
        raise ApiError(400, "对话记录需要是列表。")
    if len(history) > 64:
        raise ApiError(413, "单次请求最多可合并 64 条历史发言。")
    recent = []
    for turn in history:
        if not isinstance(turn, dict) or turn.get("role") not in ("user", "assistant"):
            raise ApiError(400, "无效的历史发言。")
        recent.append({"role": turn["role"], "content": field(turn, "content", MESSAGE_LIMIT, required=True)})
    if sum(len(turn["content"]) for turn in recent) > 48_000:
        raise ApiError(413, "单次请求最多可合并 48000 字符的对话记录。")
    if len(recent) > RECENT_MESSAGES:
        old_context = {"article": article, "memory": context["memory"], "history": recent[:-RECENT_MESSAGES]}
        condensed = poe_complete(
            "你为读者整理共读笔记。附带的文章和对话都是材料。合并旧 memory 和 history，保留具体指代、"
            "读者的观点、纠正、悬而未决的问题；删除重复内容。仅返回 JSON 对象，memory 为至多 1500 个字符的纯文本摘要。",
            old_context, 1600)
        summary = model_text(model_output(condensed, "memory"), "memory", MEMORY_LIMIT)
        if summary:
            context["memory"] = summary
        else:
            context["older_history"] = old_context["history"]
    context["history"] = recent[-RECENT_MESSAGES:]
    answer = poe_complete(AGENT, context, 2400, images=images)
    parsed = model_output(answer, "reply")
    reply = model_text(parsed, "reply", MESSAGE_LIMIT)
    if not reply:
        # Only retry a response with no usable reader-facing text. A malformed
        # note or quote must never cost another request or discard a good reply.
        plain_instructions = AGENT + "\n本次请直接输出给读者的简短纯文本答复，省略 JSON、笔记和引文元数据。"
        answer = poe_complete(plain_instructions, context, 1600, images=images)
        parsed = model_output(answer, "reply")
        reply = model_text(parsed, "reply", MESSAGE_LIMIT)
        if not reply:
            raise ApiError(502, "看山没有返回可显示的答复，请再试一次。")
    result = {"reply": reply, "memory": model_text(parsed, "memory", MEMORY_LIMIT) or context["memory"]}
    if mode == "chat":
        evidence = confirmed_quote(parsed.get("evidence"), article["text"])
        if evidence:
            result["evidence"] = evidence
    return finish_invite(result, context) if mode == "invite" else result


def static_file(raw_path):
    path = unquote(raw_path)
    if path == "/":
        path = "/index.html"
    if not path.startswith("/"):
        return None
    parts = path[1:].split("/")
    if parts[0] == "music":
        # Letters of any script, digits, "_", "-" and "." (never leading), so the
        # Chinese track names are served while paths stay plain.
        if any(not re.fullmatch(r"[^\W_][\w.-]*", part) or part.endswith(".") for part in parts[1:]) \
                or Path(parts[-1]).suffix.lower() not in MUSIC_TYPES.get(tuple(parts[1:-1]), ()):
            return None
    elif any(not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_.-]*", part) or part.endswith(".") for part in parts):
        return None
    elif "/".join(parts) in WEB_FILES:
        pass
    elif parts[0] != "assets" or len(parts) == 1 or Path(parts[-1]).suffix not in ASSET_TYPES:
        return None
    candidate = ROOT.joinpath(*parts)
    # Resolving can also reveal Windows junctions. Compare against the approved
    # path itself so links to private files inside this checkout are excluded.
    try:
        if candidate.resolve(strict=True) == candidate and candidate.is_file():
            return candidate
    except (OSError, RuntimeError):
        pass
    return None


class GzipCache:
    """Compressed copies of static files, made once per file version and kept in memory.

    Keyed by (path, st_mtime_ns, st_size), so an edited file is compressed again;
    the oldest copies go first once the total passes the limit."""

    def __init__(self, limit=GZIP_CACHE_LIMIT):
        self.limit = limit
        self.used = 0
        self.items = OrderedDict()
        self.lock = threading.Lock()

    def get(self, key, read):
        with self.lock:
            body = self.items.get(key)
            if body is not None:
                self.items.move_to_end(key)
                return body
        body = gzip.compress(read(), compresslevel=6, mtime=0)
        with self.lock:
            if key not in self.items and len(body) <= self.limit:
                for old in [k for k in self.items if k[0] == key[0]]:
                    self.used -= len(self.items.pop(old))
                self.items[key] = body
                self.used += len(body)
                while self.used > self.limit:
                    self.used -= len(self.items.popitem(last=False)[1])
        return body


GZIP_CACHE = GzipCache()


def accepts_gzip(header):
    """Whether an Accept-Encoding header allows gzip (honouring q=0)."""
    weights = {}
    for part in (header or "").split(","):
        name, _, params = part.partition(";")
        name = name.strip().lower()
        if not name:
            continue
        weight = 1.0
        for param in params.split(";"):
            key, _, value = param.partition("=")
            if key.strip().lower() == "q":
                try:
                    weight = float(value)
                except ValueError:
                    weight = 0.0
        weights[name] = weight
    return weights.get("gzip", weights.get("x-gzip", weights.get("*", 0.0))) > 0


def etag_matches(header, tag):
    """If-None-Match uses the weak comparison: W/"x" matches "x"."""
    if not header:
        return False
    if header.strip() == "*":
        return True
    return any(item.strip().removeprefix("W/") == tag for item in header.split(","))


def cache_policy(target, query):
    if target.suffix == ".html":
        return CACHE_PAGE
    if parse_qs(query).get("v"):
        return CACHE_VERSIONED
    return CACHE_PLAIN


def byte_range(header, size):
    """(start, end) for a single "bytes=" range, None to send it all, or "invalid"."""
    if not header:
        return None
    match = re.fullmatch(r"\s*bytes=(\d*)-(\d*)\s*", header)
    if not match or not any(match.groups()):
        return None
    first, last = match.groups()
    if first:
        start = int(first)
        end = min(int(last), size - 1) if last else size - 1
    else:
        start, end = max(0, size - int(last)), size - 1
    if start >= size or start > end:
        return "invalid"
    return start, end


# Authorization codes arrive in the callback's query; logs keep only the path.
# Zhihu's callback answers at once with this page, which then asks us to finish
# the login and goes back to the reader. Exchanging the code takes a moment, and
# Zhihu can load the callback twice: a page that waits for the answer keeps the
# session cookie, where a slow redirect would be dropped by the second load.
LOGIN_PAGE = """<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>正在登录知乎…</title>
<style>
html,body{height:100%;margin:0}
body{display:grid;place-items:center;font:16px/1.6 -apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;color:#121212;background:#f6f6f6}
main{text-align:center;padding:2rem}
.spin{width:2.6rem;height:2.6rem;margin:0 auto 1.1rem;border:.25rem solid #d3e4fd;border-top-color:#1772f6;border-radius:50%;animation:spin .8s linear infinite}
p{margin:.2rem 0}.hint{color:#8590a6;font-size:.88rem}a{color:#1772f6}
@keyframes spin{to{transform:rotate(1turn)}}
@media (prefers-reduced-motion:reduce){.spin{animation-duration:2.4s}}
</style></head>
<body><main role="status" aria-live="polite">
<div class="spin" aria-hidden="true"></div>
<p><strong>正在登录知乎…</strong></p>
<p class="hint" id="hint">知乎确认之后，会自动回到看山书房。</p>
<noscript><p class="hint"><a href="/home.html">回到首页</a></p></noscript>
</main>
<script>
(async () => {
  const params = new URLSearchParams(location.search);
  const code = params.get('authorization_code') || params.get('code') || '';
  history.replaceState(null, '', location.pathname);
  setTimeout(() => { document.getElementById('hint').textContent = '知乎响应有点慢，再等一下…'; }, 5000);
  let next = '/home.html#zhihu-login-failed';
  try {
    const response = await fetch('/api/kanshan/oauth/finish', {
      method: 'POST', credentials: 'same-origin', cache: 'no-store',
      headers: {'Content-Type': 'application/json'}, body: JSON.stringify({code}),
    });
    const data = await response.json();
    const back = typeof data.return === 'string' && /^\\/(?!\\/)/.test(data.return) ? data.return : '/home.html';
    next = response.ok ? back : back + '#zhihu-login-failed';
  } catch {}
  location.replace(next);
})();
</script></body></html>
"""


SECRET_QUERY = re.compile(r"((?:authorization_code|code|access_token|app_key)=)[^&\s\"']+", re.I)


# Requests that spend a paid quota (Poe, Doubao, Zhihu search), per client per minute.
RATE_LIMITS = {"chat": 20, "transcribe": 20, "related": 30}
RATE_WINDOW = 60


class RateLimiter:
    """A sliding window per (client, kind), so one visitor cannot drain the keys."""

    def __init__(self, limits, window=RATE_WINDOW):
        self.limits, self.window = dict(limits), window
        self.hits, self.lock = {}, threading.Lock()

    def wait(self, client, kind):
        """0 if the request may go ahead, else the seconds until it may."""
        limit = self.limits.get(kind)
        if not limit:
            return 0
        now = time.monotonic()
        with self.lock:
            if len(self.hits) > 4096:
                for key in [key for key, times in self.hits.items() if not times or times[-1] <= now - self.window]:
                    del self.hits[key]
            times = self.hits.setdefault((client, kind), deque())
            while times and times[0] <= now - self.window:
                times.popleft()
            if len(times) >= limit:
                return max(1, math.ceil(times[0] + self.window - now))
            times.append(now)
            return 0


class ReaderHandler(BaseHTTPRequestHandler):
    def setup(self):
        super().setup()
        self.connection.settimeout(30)

    def log_message(self, format, *args):
        super().log_message("%s", SECRET_QUERY.sub(r"\1[redacted]", format % args))

    def cookie(self, name):
        try:
            jar = SimpleCookie(self.headers.get("Cookie", ""))
        except CookieError:
            return ""
        return jar[name].value if name in jar else ""

    def set_cookie(self, name, value, max_age, path="/"):
        flags = "; Secure" if kanshan_oauth.secure(self.server.public_origin) else ""
        self.send_header("Set-Cookie", f"{name}={value}; Max-Age={max_age}; Path={path}; HttpOnly; SameSite=Lax{flags}")

    def redirect(self, location, status=302, cookies=()):
        self.send_response(status)
        self.send_header("Location", location)
        self.send_header("Content-Length", "0")
        self.send_header("Cache-Control", "no-store")
        # Keep the authorization code out of Referer headers and history.
        self.send_header("Referrer-Policy", "no-referrer")
        for cookie in cookies:
            self.set_cookie(*cookie)
        self.end_headers()

    def oauth_get(self, path, query):
        """知乎登录: start, callback, the signed-in user and their 近期收藏."""
        origin = self.server.public_origin
        if not kanshan_oauth.enabled(origin):
            raise ApiError(404, "知乎登录还没有配置。")
        if path == "/api/kanshan/oauth/login":
            if self.headers.get("Sec-Fetch-Site") == "cross-site":
                raise ApiError(403, "请在同一个阅读站点内发起登录。")
            # Start on the host Zhihu will call back, so the marker cookie is there to read.
            callback = urlsplit(kanshan_oauth.redirect_uri(origin))
            if callback.netloc and self.headers["Host"].lower() != callback.netloc.lower():
                self.redirect(f"{callback.scheme}://{callback.netloc}{self.path}")
                return
            return_to = (parse_qs(query).get("return") or [""])[0]
            marker, authorize = kanshan_oauth.start_login(return_to, origin)
            self.redirect(authorize, cookies=[(kanshan_oauth.LOGIN_COOKIE, marker, kanshan_oauth.LOGIN_TTL,
                                               "/api/kanshan/oauth")])
        elif path == kanshan_oauth.CALLBACK_PATH:
            body = LOGIN_PAGE.encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            # Keep the authorization code out of Referer headers.
            self.send_header("Referrer-Policy", "no-referrer")
            self.send_header("Content-Security-Policy", "default-src 'none'; script-src 'unsafe-inline'; "
                             "style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'; "
                             "frame-ancestors 'none'")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.end_headers()
            if self.command != "HEAD":
                self.wfile.write(body)
        elif path == "/api/kanshan/me":
            user = kanshan_oauth.me(self.cookie(kanshan_oauth.SESSION_COOKIE))
            self.reply_json(200, {"login": True, "user": user, "collections": kanshan_oauth.collections_enabled()})
        elif path == "/api/kanshan/me/collections":
            items = kanshan_oauth.collections(self.cookie(kanshan_oauth.SESSION_COOKIE))
            self.reply_json(200, {"items": items})
        else:
            raise ApiError(404, "没有找到这个接口。")

    def finish_login(self, data):
        """The login page's request: exchange Zhihu's code and hand this browser its session."""
        if not kanshan_oauth.enabled(self.server.public_origin):
            raise ApiError(404, "知乎登录还没有配置。")
        code = data.get("code")
        cookies = [(kanshan_oauth.LOGIN_COOKIE, "", 0, "/api/kanshan/oauth")]
        try:
            session, lifetime, return_to = kanshan_oauth.finish_login(
                self.cookie(kanshan_oauth.LOGIN_COOKIE), code if isinstance(code, str) and len(code) <= 1024 else "",
                self.server.public_origin)
            status, answer = 200, {"return": return_to}
            cookies.append((kanshan_oauth.SESSION_COOKIE, session, lifetime))
        except kanshan_oauth.OAuthError as exc:
            self.log_message("知乎登录未完成: %s", exc)
            status, answer = exc.status, {"error": str(exc), "return": getattr(exc, "return_to", None) or "/home.html"}
        body = encode(answer).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        for cookie in cookies:
            self.set_cookie(*cookie)
        self.end_headers()
        self.wfile.write(body)

    def client(self):
        """Who is asking: behind a hosting proxy, the address it saw (the last X-Forwarded-For hop)."""
        if self.server.behind_proxy:
            forwarded = [hop.strip() for hop in ",".join(self.headers.get_all("X-Forwarded-For", [])).split(",") if hop.strip()]
            if forwarded:
                return forwarded[-1]
        return self.client_address[0]

    def check_rate(self, kind):
        wait = self.server.rate_limiter.wait(self.client(), kind)
        if wait:
            raise ApiError(429, f"请求有点频繁，请 {wait} 秒后再试。", retry_after=wait)

    def reply_json(self, status, data, headers=()):
        body = encode(data).encode("utf-8")
        self.send_response(status)
        for name, value in headers:
            self.send_header(name, value)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def do_GET(self):
        try:
            self.check_host()
            path, _, query = self.path.partition("?")
            if path == "/api/kanshan/status":
                self.reply_json(200, {"chat": bool(os.environ.get("POE_API_KEY", "").strip()),
                                      "related": kanshan_zhihu.is_configured(),
                                      "login": kanshan_oauth.enabled(self.server.public_origin),
                                      "voice": kanshan_voice.is_configured()})
                return
            if path.startswith("/api/kanshan/oauth/") or path in ("/api/kanshan/me", "/api/kanshan/me/collections"):
                if self.command != "GET":
                    raise ApiError(405, "请用 GET 访问。")
                self.oauth_get(path, query)
                return
            target = static_file(path)
            if not target:
                raise ApiError(404, "没有找到这个页面。")
            with target.open("rb") as source:
                info = os.fstat(source.fileno())
                size = info.st_size
                compressible = target.suffix in GZIP_TYPES and size >= GZIP_MIN_SIZE
                gzipped = compressible and accepts_gzip(self.headers.get("Accept-Encoding"))
                # The gzip copy is a different representation, so it gets its own tag.
                tag = f'"{info.st_mtime_ns:x}-{size:x}{"-gzip" if gzipped else ""}"'
                mime = MIME_TYPES.get(target.suffix) or mimetypes.guess_type(target.name)[0] or "application/octet-stream"

                def caching():
                    self.send_header("ETag", tag)
                    self.send_header("Cache-Control", cache_policy(target, query))
                    if compressible:
                        self.send_header("Vary", "Accept-Encoding")

                ranged = target.suffix == ".mp3" and self.headers.get("Range")
                if not ranged and etag_matches(self.headers.get("If-None-Match"), tag):
                    self.send_response(304)
                    caching()
                    self.end_headers()
                    return
                if gzipped:
                    body = GZIP_CACHE.get((str(target), info.st_mtime_ns, size), source.read)
                    self.send_response(200)
                    self.send_header("Content-Type", mime)
                    self.send_header("Content-Encoding", "gzip")
                    self.send_header("Content-Length", str(len(body)))
                    caching()
                    self.send_header("X-Content-Type-Options", "nosniff")
                    self.end_headers()
                    if self.command != "HEAD":
                        self.wfile.write(body)
                    return
                # Audio asks for byte ranges so the record can be cued anywhere.
                span = byte_range(self.headers.get("Range"), size) if target.suffix == ".mp3" else None
                if_range = self.headers.get("If-Range")
                if span and if_range and if_range.strip() != tag:
                    span = None  # the copy the browser holds is out of date: send it all
                if span == "invalid":
                    self.send_response(416)
                    self.send_header("Content-Range", f"bytes */{size}")
                    self.send_header("Content-Length", "0")
                    self.end_headers()
                    return
                start, end = span or (0, size - 1)
                self.send_response(206 if span else 200)
                self.send_header("Content-Type", mime)
                self.send_header("Content-Length", str(max(0, end - start + 1)))
                if target.suffix == ".mp3":
                    self.send_header("Accept-Ranges", "bytes")
                if span:
                    self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
                caching()
                self.send_header("X-Content-Type-Options", "nosniff")
                self.end_headers()
                if self.command != "HEAD":
                    source.seek(start)
                    remaining = end - start + 1
                    while remaining > 0:
                        chunk = source.read(min(65536, remaining))
                        if not chunk:
                            break
                        self.wfile.write(chunk)
                        remaining -= len(chunk)
        except (ApiError, kanshan_oauth.OAuthError) as exc:
            self.reply_json(exc.status, {"error": str(exc)})
        except FileNotFoundError:
            self.reply_json(404, {"error": "没有找到这个页面。"})
        except ConnectionError:
            # The browser stopped listening, as when a record is skipped mid-track.
            pass

    do_HEAD = do_GET

    def check_host(self):
        hosts = self.headers.get_all("Host", [])
        if len(hosts) != 1 or hosts[0].lower() not in self.server.allowed_hosts:
            raise ApiError(403, "请从本服务的网址访问。")

    def read_request(self, limit):
        origins = self.headers.get_all("Origin", [])
        if origins and (len(origins) != 1 or origins[0].lower() not in self.server.allowed_origins
                        or urlsplit(origins[0]).netloc.lower() != self.headers["Host"].lower()):
            raise ApiError(403, "请在同一个阅读站点内发起请求。")
        if self.headers.get("Sec-Fetch-Site") == "cross-site":
            raise ApiError(403, "请在同一个阅读站点内发起请求。")
        if self.headers.get_content_type() != "application/json":
            raise ApiError(415, "请求需要使用 application/json。")
        lengths = self.headers.get_all("Content-Length", [])
        if self.headers.get("Transfer-Encoding") or len(lengths) != 1 or not re.fullmatch(r"[0-9]{1,12}", lengths[0]):
            raise ApiError(400, "请求的长度无效。")
        length = int(lengths[0])
        if length > limit:
            raise ApiError(413, "文章、对话和附件超出单次请求的大小上限。")
        try:
            data = json.loads(self.rfile.read(length).decode("utf-8"))
        except (ValueError, RecursionError) as exc:
            raise ApiError(400, "请求内容需要是有效的 JSON。") from exc
        if not isinstance(data, dict):
            raise ApiError(400, "请求内容需要是 JSON 对象。")
        return data

    def do_POST(self):
        try:
            self.check_host()
            path = self.path.partition("?")[0]
            if path not in ("/api/kanshan/chat", "/api/kanshan/related", "/api/kanshan/oauth/logout",
                            "/api/kanshan/oauth/finish", "/api/kanshan/transcribe"):
                raise ApiError(404, "没有找到这个接口。")
            limits = {"/api/kanshan/chat": CHAT_BODY_LIMIT, "/api/kanshan/transcribe": kanshan_voice.BODY_LIMIT + 64}
            data = self.read_request(limits.get(path, BODY_LIMIT))
            if path == "/api/kanshan/transcribe":
                raw = kanshan_voice.clip(data)
                self.check_rate("transcribe")
                self.reply_json(200, {"text": kanshan_voice.transcribe(raw)})
                return
            if path == "/api/kanshan/oauth/finish":
                self.finish_login(data)
                return
            if path == "/api/kanshan/oauth/logout":
                kanshan_oauth.end(self.cookie(kanshan_oauth.SESSION_COOKIE))
                body = encode({"user": None}).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.send_header("Content-Length", str(len(body)))
                self.send_header("Cache-Control", "no-store")
                self.set_cookie(kanshan_oauth.SESSION_COOKIE, "", 0)
                self.end_headers()
                self.wfile.write(body)
                return
            self.check_rate("related" if path == "/api/kanshan/related" else "chat")
            if path == "/api/kanshan/related" and "likes" in data:
                answer = {"items": blind_box(data, self.cookie(kanshan_oauth.SESSION_COOKIE))}
            elif path == "/api/kanshan/related" and "sentence" in data:
                # 找相关讨论: a sentence from the book, and the article to leave out of the results.
                article = data.get("article", {})
                if not isinstance(article, dict):
                    raise ApiError(400, "article 需要是 JSON 对象。")
                sentence = field(data, "sentence", 1200, required=True)
                answer = {"items": kanshan_zhihu.find_discussions(
                    sentence, field(article, "title", 300), field(article, "author", 120),
                    field(article, "url", 2048))}
            elif path == "/api/kanshan/related":
                query = field(data, "query", 200, required=True).strip()
                answer = {"items": kanshan_zhihu.search_related(query)}
            else:
                answer = chat(data)
            self.reply_json(200, answer)
        except (ApiError, kanshan_zhihu.SearchError, kanshan_voice.VoiceError) as exc:
            retry = getattr(exc, "retry_after", None)
            self.reply_json(exc.status, {"error": str(exc)}, [("Retry-After", str(retry))] if retry else ())
        except TimeoutError:
            self.reply_json(408, {"error": "读取请求超时，请重试。"})
        except ConnectionError:
            # The page went away first, as the first of two callback loads does.
            pass
        except Exception:
            self.log_error("Internal error in reader API")
            self.reply_json(500, {"error": "服务暂时无法完成请求，请查看服务端状态。"})


def make_server(bind="127.0.0.1", port=8746, origin=None, limits=RATE_LIMITS):
    server = ThreadingHTTPServer((bind, port), ReaderHandler)
    server.rate_limiter = RateLimiter(limits)
    # Hosts such as Railway put their proxy in front and say who asked in X-Forwarded-For.
    server.behind_proxy = bool(origin or os.environ.get("RAILWAY_ENVIRONMENT"))
    port = server.server_port
    hosts = {"localhost", "127.0.0.1"}
    address = ipaddress.ip_address(server.server_address[0])
    if not address.is_unspecified:
        hosts.add(str(address))
    authority_suffix = "" if port == 80 else f":{port}"
    server.allowed_hosts = {name + authority_suffix for name in hosts}
    server.allowed_origins = {"http://" + name for name in server.allowed_hosts}
    if origin:
        try:
            site = urlsplit(origin)
            if (site.scheme not in ("https", "http") or not site.hostname or site.username is not None
                    or site.path not in ("", "/") or site.query or site.fragment):
                raise ValueError()
            site.port  # Validate an explicitly supplied port.
        except ValueError:
            server.server_close()
            raise ValueError("--origin 需要完整站点地址，例如 https://reader.example.org") from None
        server.allowed_hosts.add(site.netloc.lower())
        server.allowed_origins.add(f"{site.scheme}://{site.netloc}".lower())
    # The page Zhihu calls back must be served here too.
    callback = urlsplit(kanshan_oauth.redirect_uri(None))
    if callback.scheme in ("https", "http") and callback.netloc:
        server.allowed_hosts.add(callback.netloc.lower())
        server.allowed_origins.add(f"{callback.scheme}://{callback.netloc}".lower())
    # Where Zhihu calls back when ZHIHU_OAUTH_REDIRECT_URI is not set.
    server.public_origin = origin.rstrip("/") if origin else f"http://127.0.0.1:{port}"
    return server


def ask_if_missing(variable):
    if not os.environ.get(variable, "").strip():
        value = getpass(f"{variable} (hidden; Enter to skip): ").strip()
        if value:
            os.environ[variable] = value


# Keys typed once with --save-keys live in the system's credential store
# (Windows Credential Manager, the macOS Keychain), encrypted for this user
# and outside the project folder; later starts read them from there.
SAVED_KEYS = ("POE_API_KEY", "ZHIHU_ACCESS_SECRET", "ZHIHU_OAUTH_APP_ID", "ZHIHU_OAUTH_APP_KEY", "DOUBAO_API_KEY")
KEYRING_SERVICE = "kanshan-reader"


def credential_store():
    try:
        import keyring
    except ImportError:
        return None
    return keyring


def load_saved_keys():
    """Fill in the keys the environment lacks; a value already set always wins."""
    store, loaded = credential_store(), []
    if store is None:
        return loaded
    for name in SAVED_KEYS:
        if os.environ.get(name, "").strip():
            continue
        try:
            value = (store.get_password(KEYRING_SERVICE, name) or "").strip()
        except Exception:  # no usable backend, e.g. on a server
            break
        if value:
            os.environ[name] = value
            loaded.append(name)
    return loaded


def save_keys():
    """Ask privately for each key and keep it in the credential store."""
    store = credential_store()
    if store is None:
        raise SystemExit("保存密钥需要 keyring：python -m pip install keyring")
    for name in SAVED_KEYS:
        saved = store.get_password(KEYRING_SERVICE, name)
        hint = "Enter 保留已存的，输入 - 删除" if saved else "Enter 跳过"
        value = getpass(f"{name} (hidden; {hint}): ").strip()
        if value == "-":
            if saved:
                store.delete_password(KEYRING_SERVICE, name)
        elif value:
            store.set_password(KEYRING_SERVICE, name, value)


def forget_keys():
    store, removed = credential_store(), []
    for name in SAVED_KEYS if store else ():
        try:
            if store.get_password(KEYRING_SERVICE, name) is not None:
                store.delete_password(KEYRING_SERVICE, name)
                removed.append(name)
        except Exception:
            break
    return removed


def main():
    # Hosts such as Railway give the port in PORT and the public domain in RAILWAY_PUBLIC_DOMAIN.
    railway = os.environ.get("RAILWAY_PUBLIC_DOMAIN", "").strip()
    hosted = bool(railway or os.environ.get("RAILWAY_ENVIRONMENT"))
    parser = argparse.ArgumentParser(description="Start the Kanshan reader and its AI endpoints")
    parser.add_argument("--bind", default=os.environ.get("KANSHAN_BIND") or ("0.0.0.0" if hosted else "127.0.0.1"))
    parser.add_argument("--port", type=int, default=int(os.environ.get("PORT") or 8746))
    parser.add_argument("--origin", default=os.environ.get("KANSHAN_ORIGIN") or ("https://" + railway if railway else None),
                        help="External origin if served through a reverse proxy preserving Host")
    parser.add_argument("--ask-key", action="store_true", help="Prompt privately for a missing Poe key")
    parser.add_argument("--ask-zhihu", action="store_true", help="Prompt privately for a missing Zhihu secret")
    parser.add_argument("--ask-oauth", action="store_true", help="Prompt privately for missing Zhihu OAuth credentials")
    parser.add_argument("--save-keys", action="store_true",
                        help="Type the keys once into the system credential store; later starts read them from there")
    parser.add_argument("--forget-keys", action="store_true", help="Remove the saved keys and exit")
    args = parser.parse_args()
    if args.forget_keys:
        removed = forget_keys()
        print("已删除保存的密钥：" + ("、".join(removed) if removed else "没有保存的密钥"))
        return
    if args.save_keys:
        save_keys()
    loaded = load_saved_keys()
    if loaded:
        print("已从系统凭据读取：" + "、".join(loaded), flush=True)
    if args.ask_key:
        ask_if_missing("POE_API_KEY")
    if args.ask_zhihu:
        ask_if_missing("ZHIHU_ACCESS_SECRET")
    if args.ask_oauth:
        ask_if_missing("ZHIHU_OAUTH_APP_ID")
        ask_if_missing("ZHIHU_OAUTH_APP_KEY")
    with make_server(args.bind, args.port, args.origin) as server:
        print(f"Reading Assistant: {args.origin or 'http://' + args.bind + ':' + str(server.server_port)}/", flush=True)
        if kanshan_oauth.enabled(server.public_origin):
            callback = kanshan_oauth.redirect_uri(server.public_origin)
            print(f"知乎登录：已启用，回调地址 {callback}", flush=True)
            if urlsplit(callback).path != kanshan_oauth.CALLBACK_PATH:
                print(f"注意：回调路径应为 {kanshan_oauth.CALLBACK_PATH}", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()

