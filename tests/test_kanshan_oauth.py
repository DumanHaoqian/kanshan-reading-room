"""知乎登录 against a fake Zhihu: no network, no real credentials."""
import http.client
import io
import json
import os
import sys
import threading
import time
import unittest
from contextlib import closing, redirect_stderr
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import kanshan_oauth as oauth  # noqa: E402
import kanshan_server as app  # noqa: E402

APP_ID, APP_KEY, SECRET = "test-app-id", "test-app-key-not-real", "test-access-secret-not-real"
TOKEN, BIG_UID = "test-oauth-token-123", 9223372036854775807


class FakeZhihu(BaseHTTPRequestHandler):
    """openapi.zhihu.com and developer.zhihu.com, as far as the reader uses them."""
    calls = []
    delay = 0
    user_hangs = 0
    user = {"code": 20000, "data": {"uid": BIG_UID, "hash_id": "abc", "fullname": "测试读者", "headline": "爱读书",
                                    "avatar_path": "https://picx.zhimg.com/test.jpg", "email": "", "phone_no": ""}}
    token = {"code": 20000, "access_token": TOKEN, "token_type": "Bearer", "expires_in": 3600}
    collections = {"Code": 0, "Message": "success", "Data": {"Items": [
        {"ContentType": "answer", "Url": "https://www.zhihu.com/question/1/answer/2", "Title": "如何读懂扩散模型",
         "Summary": "[图片] 从噪声里[图片]一步步还原图像。 [视频]", "Author": {"Name": "作者甲"}, "Favlists": [{"Title": "机器学习"}]},
        {"ContentType": "article", "Url": "https://zhuanlan.zhihu.com/p/3", "Title": "睡前读的短文", "Summary": "[图片] [图片]",
         "Favlists": []},
        {"ContentType": "answer", "Url": "https://evil.example/p/4", "Title": "不该出现"},
    ]}}

    def log_message(self, *args):
        pass

    def reply(self, data, status=200):
        body = json.dumps(data).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self):
        length = int(self.headers.get("Content-Length", 0))
        form = parse_qs(self.rfile.read(length).decode())
        FakeZhihu.calls.append(("POST", self.path, self.headers, form))
        time.sleep(FakeZhihu.delay)
        self.reply(FakeZhihu.token)

    def do_GET(self):
        FakeZhihu.calls.append(("GET", self.path, self.headers, None))
        if self.path == "/user" and FakeZhihu.user_hangs:
            FakeZhihu.user_hangs -= 1
            time.sleep(0.6)
            return
        if self.path == "/user":
            self.reply(FakeZhihu.user)
        elif self.path.startswith("/api/v1/user/collections"):
            self.reply(FakeZhihu.collections)
        else:
            self.reply({"error": "not found"}, 404)


class OAuthTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.zhihu = ThreadingHTTPServer(("127.0.0.1", 0), FakeZhihu)
        threading.Thread(target=cls.zhihu.serve_forever, daemon=True).start()
        fake = f"http://127.0.0.1:{cls.zhihu.server_port}"
        cls.patches = [patch.object(oauth, "OPENAPI", fake), patch.object(oauth, "DEVELOPER", fake)]
        for item in cls.patches:
            item.start()
        cls.server = app.make_server(port=0)
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()
        cls.base = f"127.0.0.1:{cls.server.server_port}"
        cls.callback = f"http://{cls.base}/api/kanshan/oauth/callback"

    @classmethod
    def tearDownClass(cls):
        for server in (cls.server, cls.zhihu):
            server.shutdown()
            server.server_close()
        for item in cls.patches:
            item.stop()

    def setUp(self):
        oauth.reset()
        FakeZhihu.calls = []
        env = {"ZHIHU_OAUTH_APP_ID": APP_ID, "ZHIHU_OAUTH_APP_KEY": APP_KEY, "ZHIHU_OAUTH_REDIRECT_URI": self.callback,
               "ZHIHU_ACCESS_SECRET": SECRET}
        self.env = patch.dict(os.environ, env)
        self.env.start()
        self.addCleanup(self.env.stop)
        self.stderr = io.StringIO()
        quiet = redirect_stderr(self.stderr)
        quiet.__enter__()
        self.addCleanup(quiet.__exit__, None, None, None)

    def fetch(self, method, path, cookies="", body=None, host=None, **headers):
        with closing(http.client.HTTPConnection("127.0.0.1", self.server.server_port)) as conn:
            sent = {"Host": host or self.base, **headers}
            if cookies:
                sent["Cookie"] = cookies
            if body is not None:
                sent["Content-Type"] = "application/json"
            conn.request(method, path, body=json.dumps(body).encode() if body is not None else None, headers=sent)
            response = conn.getresponse()
            return response.status, response.getheader("Location") or "", response.headers.get_all("Set-Cookie") or [], response.read()

    def login(self, return_to="/index.html?sample=d-opsd&reader=1"):
        status, location, cookies, _ = self.fetch("GET", "/api/kanshan/oauth/login?return=" + return_to.replace("&", "%26"))
        self.assertEqual(status, 302)
        marker = next(c for c in cookies if c.startswith("ks_login=")).split(";")[0]
        return location, marker, cookies

    def finish(self, marker, code="the-code"):
        """What the callback page asks once it has loaded: (status, answer, cookies)."""
        status, _, cookies, body = self.fetch("POST", "/api/kanshan/oauth/finish", marker, {"code": code},
                                              Origin=f"http://{self.base}")
        return status, json.loads(body), cookies

    def signed_in(self, param="authorization_code"):
        _, marker, _ = self.login()
        status, _, _, page = self.fetch("GET", f"/api/kanshan/oauth/callback?{param}=the-code", marker)
        self.assertEqual(status, 200)
        self.assertIn("正在登录知乎", page.decode())
        status, answer, cookies = self.finish(marker)
        self.assertEqual(status, 200)
        session = next(c for c in cookies if c.startswith("ks_session=") and not c.startswith("ks_session=;"))
        return session.split(";")[0], answer["return"], cookies

    def test_login_sends_the_reader_to_zhihu_with_the_registered_callback(self):
        location, marker, cookies = self.login()
        url = urlsplit(location)
        self.assertEqual(url.path, "/authorize")
        query = parse_qs(url.query)
        self.assertEqual(query, {"redirect_uri": [self.callback], "app_id": [APP_ID], "response_type": ["code"]})
        self.assertNotIn(APP_KEY, location)
        cookie = next(c for c in cookies if c.startswith("ks_login="))
        for flag in ("HttpOnly", "SameSite=Lax", "Path=/api/kanshan/oauth", "Max-Age=600"):
            self.assertIn(flag, cookie)
        self.assertNotIn("Secure", cookie, "plain http keeps the cookie usable locally")
        self.server.allowed_hosts.add("reader.example")
        self.addCleanup(self.server.allowed_hosts.discard, "reader.example")
        with patch.dict(os.environ, {"ZHIHU_OAUTH_REDIRECT_URI": "https://reader.example/api/kanshan/oauth/callback"}):
            cookies = self.fetch("GET", "/api/kanshan/oauth/login", host="reader.example")[2]
            self.assertIn("Secure", next(c for c in cookies if c.startswith("ks_login=")))
        status, location, _, _ = self.fetch("GET", "/api/kanshan/oauth/login", host=f"localhost:{self.server.server_port}")
        self.assertEqual((status, location), (302, f"http://{self.base}/api/kanshan/oauth/login"),
                         "starts on the callback's host so the marker cookie comes back")
        self.assertEqual(self.fetch("GET", "/api/kanshan/oauth/login", **{"Sec-Fetch-Site": "cross-site"})[0], 403)

    def test_callback_exchanges_the_code_and_reads_the_user_with_the_token_only(self):
        session, location, cookies = self.signed_in()
        self.assertEqual(location, "/index.html?sample=d-opsd&reader=1", "back to the page being read")
        self.assertTrue(any(c.startswith("ks_login=;") and "Max-Age=0" in c for c in cookies), "the marker is cleared")
        cookie = next(c for c in cookies if c.startswith("ks_session=") and not c.startswith("ks_session=;"))
        self.assertIn("HttpOnly", cookie)
        self.assertIn("SameSite=Lax", cookie)
        (_, path, _, form), (_, user_path, user_headers, _) = FakeZhihu.calls
        self.assertEqual(path, "/access_token")
        self.assertEqual(form, {"app_id": [APP_ID], "app_key": [APP_KEY], "grant_type": ["authorization_code"],
                                "redirect_uri": [self.callback], "code": ["the-code"]})
        self.assertEqual(user_path, "/user")
        self.assertEqual(user_headers.get("Authorization"), "Bearer " + TOKEN)
        self.assertNotIn("X-OAuth-Token", user_headers)
        status, _, _, body = self.fetch("GET", "/api/kanshan/me", session)
        me = json.loads(body)
        self.assertEqual(me["user"], {"name": "测试读者", "headline": "爱读书", "avatar": "https://picx.zhimg.com/test.jpg",
                                      "welcome": True})
        self.assertFalse(json.loads(self.fetch("GET", "/api/kanshan/me", session)[3])["user"]["welcome"], "greeted once")
        for secret in (TOKEN, APP_KEY, str(BIG_UID), "the-code"):
            self.assertNotIn(secret, body.decode())
        self.assertEqual(oauth._live(session.split("=", 1)[1])["user"]["id"], str(BIG_UID), "the 64-bit uid stays exact")
        log = self.stderr.getvalue()
        self.assertIn("[redacted]", log)
        for secret in ("the-code", TOKEN, APP_KEY):
            self.assertNotIn(secret, log)

    def test_the_older_code_parameter_also_works(self):
        session, _, _ = self.signed_in("code")
        self.assertTrue(json.loads(self.fetch("GET", "/api/kanshan/me", session)[3])["user"])

    def test_the_callback_answers_at_once_with_a_page_that_finishes_the_login(self):
        _, marker, _ = self.login()
        with closing(http.client.HTTPConnection("127.0.0.1", self.server.server_port)) as conn:
            conn.request("GET", "/api/kanshan/oauth/callback?authorization_code=secret-code",
                         headers={"Host": self.base, "Cookie": marker})
            response = conn.getresponse()
            page = response.read().decode()
        self.assertEqual(response.status, 200)
        self.assertEqual(response.getheader("Content-Type"), "text/html; charset=utf-8")
        self.assertEqual(response.getheader("Referrer-Policy"), "no-referrer")
        self.assertIn("connect-src 'self'", response.getheader("Content-Security-Policy"))
        self.assertIn("/api/kanshan/oauth/finish", page)
        self.assertNotIn("secret-code", page, "the page reads the code from its own address")
        self.assertIsNone(response.getheader("Set-Cookie"), "the marker stays until the login finishes")
        self.assertEqual(FakeZhihu.calls, [], "nothing is exchanged before the page asks")

    def test_zhihu_loading_the_callback_twice_still_signs_in_once(self):
        _, marker, _ = self.login()
        answers = []
        FakeZhihu.delay = 0.4
        self.addCleanup(setattr, FakeZhihu, "delay", 0)
        threads = [threading.Thread(target=lambda: answers.append(self.finish(marker))) for _ in range(2)]
        for thread in threads:
            thread.start()
            time.sleep(0.05)
        for thread in threads:
            thread.join()
        sessions = set()
        for status, answer, cookies in answers:
            self.assertEqual((status, answer), (200, {"return": "/index.html?sample=d-opsd&reader=1"}))
            sessions.add(next(c for c in cookies if c.startswith("ks_session=")).split(";")[0])
        self.assertEqual(len(sessions), 1, "both loads get the same session")
        self.assertEqual([path for _, path, _, _ in FakeZhihu.calls], ["/access_token", "/user"], "the code is exchanged once")
        self.assertEqual(self.finish(marker)[0], 200, "a late repeat is still answered")

    def test_a_callback_not_started_here_or_replayed_signs_nobody_in(self):
        status, answer, cookies = self.finish("")
        self.assertEqual((status, answer["return"]), (400, "/home.html"))
        self.assertFalse(any(c.startswith("ks_session=") for c in cookies))
        self.assertEqual(FakeZhihu.calls, [], "Zhihu is not asked to exchange an unrelated code")
        _, marker, _ = self.login()
        session = next(c for c in self.finish(marker)[2] if c.startswith("ks_session=")).split(";")[0]
        self.fetch("POST", "/api/kanshan/oauth/logout", session, {}, Origin=f"http://{self.base}")
        status, answer, cookies = self.finish(marker, "y")
        self.assertEqual((status, answer["return"]), (400, "/home.html"), "after logout the marker is spent")
        self.assertFalse(any(c.startswith("ks_session=") and not c.startswith("ks_session=;") for c in cookies))
        with patch.object(oauth, "REPEAT_TTL", 0):
            _, marker, _ = self.login()
            self.finish(marker)
            self.assertEqual(self.finish(marker)[0], 400, "and repeats stop being answered after a short while")
        _, marker, _ = self.login()
        status, answer, _ = self.finish(marker, "")
        self.assertEqual((status, answer["return"]), (400, "/index.html?sample=d-opsd&reader=1"),
                         "a refusal goes back to the page")

    def test_a_hung_user_lookup_is_asked_again(self):
        FakeZhihu.user_hangs = 1
        self.addCleanup(setattr, FakeZhihu, "user_hangs", 0)
        with patch.object(oauth, "USER_TIMEOUT", 0.3):
            _, marker, _ = self.login()
            status, answer, _ = self.finish(marker)
        self.assertEqual(status, 200)
        self.assertEqual([path for _, path, _, _ in FakeZhihu.calls], ["/access_token", "/user", "/user"])

    def test_a_failed_user_lookup_creates_no_session(self):
        failed = {"code": 404, "data": "User don't exist"}
        with patch.object(FakeZhihu, "user", failed):
            _, marker, _ = self.login()
            status, answer, cookies = self.finish(marker, "x")
        self.assertEqual((status, answer["return"]), (401, "/index.html?sample=d-opsd&reader=1"))
        self.assertFalse(any(c.startswith("ks_session=") and not c.startswith("ks_session=;") for c in cookies))
        self.assertEqual(oauth._sessions, {})

    def test_return_paths_stay_on_this_site(self):
        for value in ("/index.html?sample=d-opsd&reader=1", "/home.html", "/", "/index.html"):
            self.assertEqual(oauth.safe_return(value), value)
        for value in ("//evil.example/", "https://evil.example/", "/../secret", "/index.html#x", "javascript:alert(1)",
                      "/scripts/kanshan_server.py", None, "/index.html?" + "a" * 3000):
            self.assertEqual(oauth.safe_return(value), "/home.html")

    def test_recent_collections_use_both_credentials_and_are_cached(self):
        session, _, _ = self.signed_in()
        status, _, _, body = self.fetch("GET", "/api/kanshan/me/collections", session)
        self.assertEqual(status, 200)
        items = json.loads(body)["items"]
        self.assertEqual([item["title"] for item in items], ["如何读懂扩散模型", "睡前读的短文"], "only Zhihu posts")
        self.assertEqual(items[0], {"title": "如何读懂扩散模型", "url": "https://www.zhihu.com/question/1/answer/2",
                                    "kind": "回答", "author": "作者甲", "excerpt": "从噪声里一步步还原图像。", "favlist": "机器学习"})
        self.assertEqual(items[1]["excerpt"], "", "an excerpt of only pictures is left empty")
        _, path, headers, _ = FakeZhihu.calls[-1]
        self.assertEqual(path, "/api/v1/user/collections?Limit=20")
        self.assertEqual(headers["Authorization"], "Bearer " + SECRET)
        self.assertEqual(headers["X-OAuth-Token"], TOKEN)
        self.assertRegex(headers["X-Request-Timestamp"], r"^\d{10}$")
        self.fetch("GET", "/api/kanshan/me/collections", session)
        self.assertEqual(len([c for c in FakeZhihu.calls if "collections" in c[1]]), 1, "the second read is cached")
        self.assertNotIn(SECRET, body.decode())
        self.assertEqual(self.fetch("GET", "/api/kanshan/me/collections")[0], 401)
        with patch.dict(os.environ, {"ZHIHU_ACCESS_SECRET": ""}):
            oauth._live(session.split("=", 1)[1])["collections"] = None
            self.assertEqual(self.fetch("GET", "/api/kanshan/me/collections", session)[0], 503)
            self.assertFalse(json.loads(self.fetch("GET", "/api/kanshan/me", session)[3])["collections"])

    def test_a_rejected_token_ends_the_session_without_falling_back(self):
        session, _, _ = self.signed_in()
        with patch.object(FakeZhihu, "collections", {"Code": 20001, "Message": "auth failed"}):
            self.assertEqual(self.fetch("GET", "/api/kanshan/me/collections", session)[0], 401)
        self.assertIsNone(json.loads(self.fetch("GET", "/api/kanshan/me", session)[3])["user"])
        self.assertEqual(len([c for c in FakeZhihu.calls if "collections" in c[1]]), 1, "no retry as anyone else")

    def test_expired_sessions_and_logout(self):
        session, _, _ = self.signed_in()
        sid = session.split("=", 1)[1]
        expires, state = oauth._sessions[sid]
        oauth._sessions[sid] = (0, state)
        self.assertIsNone(json.loads(self.fetch("GET", "/api/kanshan/me", session)[3])["user"], "expired")
        session, _, _ = self.signed_in()
        origin = f"http://{self.base}"
        self.assertEqual(self.fetch("POST", "/api/kanshan/oauth/logout", session, {}, Origin="https://evil.example")[0], 403)
        self.assertEqual(self.fetch("GET", "/api/kanshan/oauth/logout", session)[0], 404, "logging out takes a POST")
        status, _, cookies, _ = self.fetch("POST", "/api/kanshan/oauth/logout", session, {}, Origin=origin)
        self.assertEqual(status, 200)
        self.assertTrue(any(c.startswith("ks_session=;") and "Max-Age=0" in c for c in cookies))
        self.assertIsNone(json.loads(self.fetch("GET", "/api/kanshan/me", session)[3])["user"])

    def test_the_blind_box_adds_zhihu_collections_as_clues(self):
        seen = {}

        def recommend(likes, exclude, article):
            seen.update(likes=likes, exclude=exclude)
            return {"title": "推荐", "url": "https://www.zhihu.com/question/9/answer/9", "author": "", "excerpt": ""}
        origin = f"http://{self.base}"
        request = {"likes": [], "exclude": [], "article": {}}
        with patch.object(app.kanshan_zhihu, "recommend", recommend):
            status, _, _, _ = self.fetch("POST", "/api/kanshan/related", body=request, Origin=origin)
            self.assertEqual(status, 400, "nothing saved and not signed in")
            session, _, _ = self.signed_in()
            request["likes"] = [{"text": "站内收藏的一句话。", "title": "书名"}]
            status, _, _, body = self.fetch("POST", "/api/kanshan/related", session, request, Origin=origin)
        self.assertEqual(status, 200)
        self.assertEqual([like["title"] for like in seen["likes"]], ["书名", "如何读懂扩散模型", "睡前读的短文"])
        self.assertIn("https://www.zhihu.com/question/1/answer/2", seen["exclude"], "collected posts are not recommended back")


if __name__ == "__main__":
    unittest.main()
