"""知乎登录 (OAuth) for the reader, using only the Python standard library.

Credentials come from the environment and never leave this process:
ZHIHU_OAUTH_APP_ID, ZHIHU_OAUTH_APP_KEY, ZHIHU_OAUTH_REDIRECT_URI (or the
server's --origin plus CALLBACK_PATH) and, for 近期收藏, ZHIHU_ACCESS_SECRET.

The browser only ever holds two random identifiers in HttpOnly cookies: a
login marker while the reader is on Zhihu's consent page, and the session
afterwards. The OAuth access token, the user's profile and their
collections stay in memory here, and go when the session ends. When a token
fails we end the session; we never fall back to the Access Secret's own
account.
"""
import json
import os
import re
import secrets
import threading
import time
from collections import OrderedDict
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qs, urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

OPENAPI = "https://openapi.zhihu.com"
DEVELOPER = "https://developer.zhihu.com"
CALLBACK_PATH = "/api/kanshan/oauth/callback"
LOGIN_COOKIE, SESSION_COOKIE = "ks_login", "ks_session"
LOGIN_TTL = 600                      # seconds the reader has on Zhihu's consent page
REPEAT_TTL = 60                      # a finished login answers repeated callbacks this long
DEFAULT_TOKEN_TTL = 3600             # when Zhihu does not say how long the token lasts
COLLECTIONS_TTL = 300                # 近期收藏 are cached to spare the API quota
MAX_PENDING, MAX_SESSIONS = 512, 2048
TIMEOUT = 10
USER_TIMEOUT = 6                     # /user sometimes hangs; asking again is quicker than waiting
KINDS = {"answer": "回答", "article": "文章", "zvideo": "视频", "pin": "想法", "question": "问题"}
# Where a finished login may return: our two pages, with their own query.
RETURN_PATH = re.compile(r"/(?:(?:index|home)\.html)?(?:\?[A-Za-z0-9_.~%=&+\-]*)?")


class OAuthError(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status


class _NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


_opener = build_opener(_NoRedirect)
_lock = threading.Lock()
_pending = OrderedDict()             # login marker -> {expires, return, busy, result}
_sessions = OrderedDict()            # session id -> dict


def _env(name):
    return os.environ.get(name, "").strip()


def redirect_uri(origin=None):
    """The registered callback: ZHIHU_OAUTH_REDIRECT_URI, else the public origin plus CALLBACK_PATH."""
    configured = _env("ZHIHU_OAUTH_REDIRECT_URI")
    if configured:
        return configured
    return origin.rstrip("/") + CALLBACK_PATH if origin else ""


def enabled(origin=None):
    return bool(_env("ZHIHU_OAUTH_APP_ID") and _env("ZHIHU_OAUTH_APP_KEY") and redirect_uri(origin))


def collections_enabled():
    return bool(_env("ZHIHU_ACCESS_SECRET"))


def secure(origin=None):
    """Cookies carry Secure whenever the site is served over HTTPS."""
    return redirect_uri(origin).lower().startswith("https://")


def safe_return(value):
    """A same-site page to come back to after Zhihu, or the home page."""
    value = value if isinstance(value, str) else ""
    return value if len(value) <= 2048 and RETURN_PATH.fullmatch(value) else "/home.html"


def _trim(store, limit):
    now = time.monotonic()
    expires = lambda entry: entry["expires"] if isinstance(entry, dict) else entry[0]
    for key in [key for key, entry in store.items() if expires(entry) <= now]:
        del store[key]
    while len(store) > limit:
        store.popitem(last=False)


def start_login(return_to, origin=None):
    """(login marker, Zhihu authorize URL). The marker goes in a short-lived HttpOnly cookie."""
    if not enabled(origin):
        raise OAuthError(404, "知乎登录还没有配置。")
    marker = secrets.token_urlsafe(32)
    with _lock:
        _trim(_pending, MAX_PENDING)
        _pending[marker] = {"expires": time.monotonic() + LOGIN_TTL, "return": safe_return(return_to),
                            "busy": None, "result": None}
    query = urlencode({"redirect_uri": redirect_uri(origin), "app_id": _env("ZHIHU_OAUTH_APP_ID"),
                       "response_type": "code"})
    return marker, f"{OPENAPI}/authorize?{query}"


def _json(request, timeout=TIMEOUT):
    try:
        with _opener.open(request, timeout=timeout) as response:
            body = response.read(1_000_000)
    except HTTPError as exc:
        body = exc.read(1_000_000)
        if exc.code in (401, 403):
            raise OAuthError(401, "知乎登录已失效，请重新登录。") from None
        if not body:
            raise OAuthError(502, "知乎暂时没有响应，请稍后再试。") from None
    except (URLError, TimeoutError, OSError):
        raise OAuthError(502, "连接不到知乎，请稍后再试。") from None
    try:
        # Python integers are exact, so a 64-bit uid survives parsing.
        data = json.loads(body.decode("utf-8"))
    except (ValueError, UnicodeDecodeError):
        raise OAuthError(502, "知乎返回的内容无法识别。") from None
    if not isinstance(data, dict):
        raise OAuthError(502, "知乎返回的内容无法识别。")
    return data


def _unwrap(data, key):
    """Zhihu may answer with the object itself or inside "data"; code 20000 can mean success."""
    if key in data:
        return data
    inner = data.get("data")
    return inner if isinstance(inner, dict) and key in inner else None


def exchange_code(code, origin=None):
    """(access token, lifetime in seconds) for an authorization code."""
    form = urlencode({"app_id": _env("ZHIHU_OAUTH_APP_ID"), "app_key": _env("ZHIHU_OAUTH_APP_KEY"),
                      "grant_type": "authorization_code", "redirect_uri": redirect_uri(origin),
                      "code": code}).encode()
    request = Request(OPENAPI + "/access_token", data=form, method="POST",
                      headers={"Content-Type": "application/x-www-form-urlencoded", "Accept": "application/json"})
    payload = _unwrap(_json(request), "access_token")
    token = payload.get("access_token") if payload else None
    if not isinstance(token, str) or not token:
        raise OAuthError(502, "知乎没有完成授权，请重新登录。")
    try:
        lifetime = int(payload.get("expires_in") or DEFAULT_TOKEN_TTL)
    except (TypeError, ValueError):
        lifetime = DEFAULT_TOKEN_TTL
    return token, max(60, min(lifetime, 30 * 86400))


def _text(value, limit):
    return " ".join(value.split())[:limit] if isinstance(value, str) else ""


# Zhihu leaves markers such as [图片] where media sat in a summary.
MEDIA_MARKER = re.compile(r"\[(?:图片|视频|动图|表情|公式)\]")


def _summary(value, limit):
    return _text(MEDIA_MARKER.sub("", value) if isinstance(value, str) else value, limit)


def _https(value):
    value = value.strip() if isinstance(value, str) else ""
    return value if value.startswith("https://") and len(value) <= 2048 else ""


def fetch_user(token):
    """The authorised user's public profile: who they are, not how to reach them."""
    request = Request(OPENAPI + "/user", headers={"Authorization": "Bearer " + token, "Accept": "application/json"})
    try:
        data = _json(request, USER_TIMEOUT)
    except OAuthError as exc:
        if exc.status != 502:
            raise
        data = _json(request, USER_TIMEOUT)    # a read, so asking twice is safe
    user = _unwrap(data, "uid") or _unwrap(data, "hash_id")
    if not user or not (user.get("uid") or user.get("hash_id")):
        raise OAuthError(401, "没有读到知乎用户信息，请重新登录。")
    return {
        # Kept server-side as text; the browser never needs it.
        "id": str(user.get("uid") or user.get("hash_id")),
        "name": _text(user.get("fullname"), 60) or "知乎用户",
        "headline": _text(user.get("headline"), 120),
        "avatar": _https(user.get("avatar_path")),
    }


def callback_code(query):
    """The authorization code in Zhihu's callback query ("" when the reader declined)."""
    params = parse_qs(query or "", keep_blank_values=False)
    code = (params.get("authorization_code") or params.get("code") or [""])[0]
    return code if len(code) <= 1024 else ""


def _claim(marker):
    """Under _lock: this login's entry, with its finished session if it still lives."""
    now = time.monotonic()
    entry = _pending.get(marker) if isinstance(marker, str) and marker else None
    result = entry and entry["result"]
    session = _sessions.get(result[0]) if result else None
    # A finished login whose session has since ended (logout) is spent too.
    if not entry or entry["expires"] <= now or (result and not (session and session[0] > now)):
        if entry:
            del _pending[marker]
        # Zhihu does not send state back, so the marker set when this browser
        # started the login is what ties the callback to it.
        raise OAuthError(400, "这次登录没有从本站发起，或已超时。")
    return entry, result


def finish_login(marker, code, origin=None):
    """(session id, lifetime, return path) for the code Zhihu sent this browser, or OAuthError.

    Zhihu can load the callback twice for one consent. So the code is exchanged
    one request at a time, and for a short while after it succeeds every
    request with this browser's marker gets the same session, instead of the
    second one finding the marker spent and failing.
    """
    while True:
        with _lock:
            entry, result = _claim(marker)
            if result:
                return result[0], result[1], entry["return"]
            waiting = entry["busy"]
            if not waiting:
                entry["busy"] = threading.Event()
        if not waiting:
            break
        waiting.wait(4 * TIMEOUT)
    return_to, started = entry["return"], entry["busy"]
    try:
        if not code:
            raise OAuthError(400, "知乎登录没有完成。")
        token, lifetime = exchange_code(code, origin)
        user = fetch_user(token)
        session = secrets.token_urlsafe(32)
        with _lock:
            _trim(_sessions, MAX_SESSIONS)
            _sessions[session] = (time.monotonic() + lifetime,
                                  {"token": token, "user": user, "welcome": True, "collections": None})
            entry["result"] = (session, lifetime)
            entry["expires"] = min(entry["expires"], time.monotonic() + REPEAT_TTL)
        return session, lifetime, return_to
    except OAuthError as exc:
        exc.return_to = return_to
        raise
    finally:
        with _lock:
            entry["busy"] = None
        started.set()


def _live(session):
    with _lock:
        entry = _sessions.get(session) if isinstance(session, str) else None
        if not entry:
            return None
        if entry[0] <= time.monotonic():
            del _sessions[session]
            return None
        return entry[1]


def end(session):
    with _lock:
        _sessions.pop(session, None)


def me(session):
    """The signed-in user for the page, or None. The welcome is said once per login."""
    state = _live(session)
    if not state:
        return None
    with _lock:
        welcome, state["welcome"] = state["welcome"], False
    user = state["user"]
    return {"name": user["name"], "headline": user["headline"], "avatar": user["avatar"], "welcome": welcome}


def _collection_item(item):
    if not isinstance(item, dict):
        return None
    url, title = _https(item.get("Url")), _text(item.get("Title"), 300)
    host = urlsplit(url).hostname or ""
    if not title or not (host == "zhihu.com" or host.endswith(".zhihu.com")):
        return None
    author = item.get("Author") if isinstance(item.get("Author"), dict) else {}
    favlists = [entry for entry in item.get("Favlists") or [] if isinstance(entry, dict)]
    return {
        "title": title, "url": url,
        "kind": KINDS.get(str(item.get("ContentType", "")).lower(), "知乎"),
        "author": _text(author.get("Name"), 120),
        "excerpt": _summary(item.get("Summary"), 300),
        "favlist": _text(favlists[0].get("Title"), 60) if favlists else "",
    }


def collections(session, limit=20):
    """The signed-in user's 近期收藏 (newest first), cached briefly. OAuthError(401) ends the session."""
    state = _live(session)
    if not state:
        raise OAuthError(401, "请先登录知乎。")
    secret = _env("ZHIHU_ACCESS_SECRET")
    if not secret:
        raise OAuthError(503, "服务端没有配置知乎开放平台凭证，暂时看不到收藏。")
    cached = state["collections"]
    if cached and cached[0] > time.monotonic():
        return [dict(item) for item in cached[1]]
    request = Request(f"{DEVELOPER}/api/v1/user/collections?{urlencode({'Limit': max(1, min(limit, 50))})}", headers={
        "Authorization": "Bearer " + secret,
        "X-OAuth-Token": state["token"],
        "X-Request-Timestamp": str(int(time.time())),
        "Content-Type": "application/json",
        "Accept": "application/json",
    })
    try:
        data = _json(request)
    except OAuthError as exc:
        if exc.status == 401:
            end(session)
        raise
    code = data.get("Code")
    if code == 20001:
        end(session)
        raise OAuthError(401, "知乎登录已失效，请重新登录。")
    if code not in (0, None):
        raise OAuthError(429 if code in (30001, 30002) else 502, "知乎暂时没能读出收藏，请稍后再试。")
    items = (data.get("Data") or {}).get("Items") if isinstance(data.get("Data"), dict) else None
    result = [item for item in map(_collection_item, items or []) if item]
    with _lock:
        state["collections"] = (time.monotonic() + COLLECTIONS_TTL, result)
    return [dict(item) for item in result]


def tastes(session, limit=8):
    """近期收藏 as blind-box clues ({"text", "title"}) and their URLs, or ([], []) when unavailable."""
    if not collections_enabled() or not _live(session):
        return [], []
    try:
        items = collections(session)
    except OAuthError:
        return [], []
    picked = items[:limit]
    return ([{"text": (item["title"] + "。" + item["excerpt"])[:1200], "title": item["title"]} for item in picked],
            [item["url"] for item in items])


def reset():
    """Forget every login and session (tests)."""
    with _lock:
        _pending.clear()
        _sessions.clear()
