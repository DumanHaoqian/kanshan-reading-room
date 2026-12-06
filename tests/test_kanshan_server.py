from contextlib import closing
import gzip
import http.client
import importlib.util
import io
import json
import os
from pathlib import Path
import re
import sys
import threading
import unittest
from urllib.parse import quote
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import kanshan_server as app


def request_data(**overrides):
    payload = {"mode": "chat", "article": {"id": "work", "title": "桥", "author": "江",
                                          "text": "开篇。\n" + "一段文字。" * 2400 + "\n最后一句。"},
               "anchor": "最后一句。", "history": [], "memory": "", "question": "开头和结尾怎样呼应？"}
    payload.update(overrides)
    return payload


class ChatTest(unittest.TestCase):
    def test_current_article_verbatim_evidence_ignores_model_navigation_metadata(self):
        quote = "白鹭收起翅膀，落在桥墩旁。"
        data = request_data()
        data["article"]["text"] += "\n" + quote
        result = {"reply": "它落在桥墩旁。", "memory": "聊到白鹭。"}
        raw = {**result, "evidence": {"quote": quote, "url": "/wrong", "offset": -10}}
        with patch.object(app, "poe_complete", return_value=json.dumps(raw)):
            self.assertEqual(app.chat(data), {**result, "evidence": {"quote": quote}})

    def test_unusable_grounding_preserves_reply_and_memory(self):
        quote = "白鹭收起翅膀，落在桥墩旁。"
        data = request_data(memory=quote, anchor=quote, history=[{"role": "assistant", "content": quote}])
        data["article"]["text"] += "\n甲乙丙丁\n戊己庚辛。\n" + "林" * 9
        result = {"reply": "我们可以再看一眼。", "memory": "聊到桥。"}
        # These include evidence from a different turn, two paragraphs, and overlapping matches.
        for evidence in [None, quote, {"quote": 12}, {"quote": quote}, {"quote": "甲乙丙丁\n戊己庚辛。"},
                         {"quote": "林" * 8}, {"quote": "一段文字。" * 2}, {"quote": "最后一句。"}]:
            with self.subTest(evidence=evidence), patch.object(
                    app, "poe_complete", return_value=json.dumps({**result, "evidence": evidence})):
                self.assertEqual(app.chat(data), result)

    def test_invite_does_not_offer_evidence_even_if_model_returns_it(self):
        quote = "白鹭收起翅膀，落在桥墩旁。"
        data = request_data(mode="invite", question="")
        data["article"]["text"] += "\n" + quote
        raw = {"reply": "白鹭为什么落在桥墩旁？", "memory": "读者喜欢白鹭。", "evidence": {"quote": quote}}
        with patch.object(app, "poe_complete", return_value=json.dumps(raw)):
            self.assertNotIn("evidence", app.chat(data))

    def test_full_text_and_prior_memory_reach_provider(self):
        data = request_data(mode="invite", question="", memory="上次讨论了桥身。",
                            history=[{"role": "user", "content": "我想读最后一段。"}])
        model_answer = {"reply": "结尾这座桥，让你想起开头的哪一幕？", "memory": "已邀请读者对照开头。"}
        with patch.object(app, "poe_complete", return_value=json.dumps(model_answer)) as model:
            self.assertEqual(app.chat(data), model_answer)
        prompt, context, _ = model.call_args.args
        self.assertIn("刘看山", prompt)
        self.assertEqual(context, data)

    def test_first_invite_extracts_whole_question_and_records_only_what_was_asked(self):
        question = "父亲为什么在桥中间停下了？"
        result = {"reply": "看山也在这里停了一下。" + "这一句让我想到他们先前的相遇。" * 6 + question,
                  "memory": "读者认为父亲是在告别。"}
        with patch.object(app, "poe_complete", return_value=json.dumps(result)) as model:
            answer = app.chat(request_data(mode="invite", question=""))
        self.assertEqual(answer, {"reply": question, "memory": "看山问：" + question})
        model.assert_called_once()

    def test_overlong_invite_is_rewritten_once_with_full_context(self):
        long_question = ("这段把退化归因于 train-test mismatch：SFT 的输入状态来自目标图和噪声的插值，"
                         "而少步采样自己的轨迹几乎不会走到这些状态。"
                         "你怎么理解“多步模型能靠后面几十步修正，少步模型却不行”这个对比？")
        short = "为什么少步模型更难纠正前面的误差？"
        data = request_data(mode="invite", question="")
        with patch.object(app, "poe_complete", side_effect=[
            json.dumps({"reply": long_question, "memory": "待讨论。"}), short
        ]) as model:
            answer = app.chat(data)
        self.assertEqual(answer["reply"], short)
        self.assertEqual(answer["memory"], "看山问：" + short)
        self.assertEqual(model.call_count, 2)
        rewrite_context = model.call_args.args[1]
        self.assertEqual(rewrite_context["article"], data["article"])
        self.assertEqual(rewrite_context["draft"], long_question)

    def test_malformed_rewrite_is_never_displayed_as_truncated_question(self):
        draft = "父亲停步是在等这个人吗" * 6 + "？"
        with patch.object(app, "poe_complete", side_effect=[
            json.dumps({"reply": draft, "memory": "待讨论。"}), draft
        ]) as model:
            with self.assertRaises(app.ApiError) as caught:
                app.chat(request_data(mode="invite", question=""))
        self.assertEqual(model.call_count, 2)
        self.assertEqual(caught.exception.status, 502)

    def test_long_history_compacts_before_answering(self):
        history = [{"role": "user" if index % 2 == 0 else "assistant", "content": str(index)}
                   for index in range(18)]
        data = request_data(history=history, memory="先前的结论")
        with patch.object(app, "poe_complete", side_effect=[
            '{"memory":"保留了较早十句中的讨论。"}',
            '{"reply":"两处都写到水面。","memory":"读者在对照两处水面。"}',
        ]) as model:
            answer = app.chat(data)
        first, second = [call.args[1] for call in model.call_args_list]
        self.assertEqual(first["memory"], data["memory"])
        self.assertEqual(first["history"], history[:-8])
        self.assertEqual(second["history"], history[-8:])
        self.assertEqual(second["memory"], "保留了较早十句中的讨论。")
        self.assertEqual(first["article"], second["article"])
        self.assertEqual(second["article"], data["article"])
        self.assertEqual(answer["memory"], "读者在对照两处水面。")

    def test_bad_inputs_do_not_call_provider(self):
        data = request_data()
        with patch.object(app, "poe_complete") as model:
            for change in [
                {"article": {**data["article"], "text": "字" * (app.ARTICLE_LIMIT + 1)}},
                {"memory": ["a"]}, {"memory": "字" * (app.MEMORY_LIMIT + 1)},
                {"history": [{"role": "system", "content": "a"}]},
                {"history": [{"role": "user", "content": ""}]},
                {"question": ""}, {"anchor": "\ud800"}, {"mode": "unknown"},
            ]:
                with self.subTest(field=list(change)), self.assertRaises(app.ApiError):
                    app.chat({**data, **change})
            model.assert_not_called()

    def test_visible_answers_survive_missing_or_damaged_metadata_without_retry(self):
        reply = "前者用 887 个 GPU 小时，后者用 9 个。"
        for output in [reply, json.dumps({"reply": reply}), json.dumps({"reply": reply, "memory": []}),
                       '{"reply":' + json.dumps(reply) + ',"memory":"未完成',
                       "这是回复：\n```json\n" + json.dumps({"reply": reply}) + "\n```",
                       json.dumps(json.dumps({"reply": reply}))]:
            with self.subTest(output=output), patch.object(app, "poe_complete", return_value=output) as model:
                result = app.chat(request_data(memory="已有笔记"))
                self.assertEqual(result, {"reply": reply, "memory": "已有笔记"})
                model.assert_called_once()
        quoted = '"67" 指的是哪一处数字？'
        with patch.object(app, "poe_complete", return_value=quoted):
            self.assertEqual(app.chat(request_data())["reply"], quoted)

    def test_actual_poe_mixed_prose_envelope_and_link_footer_are_one_answer(self):
        quote = "单阶段 D-OPSD 仅需 9 个 GPU 小时"
        data = request_data(memory="已有笔记")
        data["article"]["text"] += "\n" + quote
        result = {"reply": "差距看场景。887 和 9 小时。", "memory": "共读笔记。", "evidence": {"quote": quote}}
        first = "差距看场景。LoRA 需要 887 和 9 小时。\n\n这些都是作者报告的数字。"
        footer = "\n\nLearn more:\n- <https://arxiv.org/pdf/2608.24646>"
        with patch.object(app, "poe_complete", return_value=first + json.dumps(result, ensure_ascii=False) + footer) as model:
            self.assertEqual(app.chat(data), result)
            model.assert_called_once()
        for trailer in ['{"reply":"损坏', '{"memory":"模型内部笔记"}', '{"tool_calls":[{"name":"lookup"}]}']:
            with self.subTest(trailer=trailer), patch.object(app, "poe_complete", return_value=first + trailer + footer) as model:
                self.assertEqual(app.chat(data)["reply"], first)
                model.assert_called_once()

    def test_preserves_normal_json_examples_and_reader_facing_link_text(self):
        for reply in ['接口里的响应可以写成：{"reply":"好的"}',
                      '示例：{"reply":"好的","evidence":true}。这里 evidence 表示证据。',
                      '请在字符串中写入 Learn more:，下一行填写你的名字。',
                      'Learn more:\n- [论文](https://arxiv.org/pdf/2608.24646)']:
            with self.subTest(reply=reply), patch.object(app, "poe_complete", return_value=reply) as model:
                self.assertEqual(app.chat(request_data())["reply"], reply)
                model.assert_called_once()

    def test_unusable_envelope_retries_once_using_the_same_question_and_history(self):
        reply = "两种方案相差 878 个 GPU 小时。"
        history = [{"role": "user", "content": "67"}, {"role": "assistant", "content": "你想看哪一句？"}]
        data = request_data(memory="已讨论 67 的意思。", question="文末两种方案的算力开销差多少？", history=history)
        with patch.object(app, "poe_complete", side_effect=['{"reply":"', reply]) as model:
            self.assertEqual(app.chat(data), {"reply": reply, "memory": data["memory"]})
            self.assertEqual(model.call_count, 2)
            self.assertEqual(model.call_args_list[0].args[1], model.call_args_list[1].args[1])
            self.assertEqual(model.call_args_list[1].args[1]["history"], history)
        with patch.object(app, "poe_complete", return_value='{"memory":"只有笔记"}') as model:
            with self.assertRaises(app.ApiError) as caught:
                app.chat(data)
            self.assertEqual(caught.exception.status, 502)
            self.assertEqual(model.call_count, 2)

    def test_poe_wire_format_and_model_override(self):
        answer = json.dumps({"choices": [{"message": {"content": "reply"}}]}).encode()
        with patch.dict(os.environ, {"POE_API_KEY": "unit-test-placeholder", "KANSHAN_MODEL": "test-model"}), \
             patch.object(app, "build_opener") as opener:
            opener.return_value.open.return_value = io.BytesIO(answer)
            self.assertEqual(app.poe_complete("角色", {"全文": "开头和结尾"}, 300), "reply")
            request = opener.return_value.open.call_args.args[0]
            self.assertEqual(request.full_url, app.POE_URL)
            self.assertEqual(request.get_header("Authorization"), "Bearer unit-test-placeholder")
            payload = json.loads(request.data)
            self.assertEqual(payload["model"], "test-model")
            self.assertEqual(payload["messages"][0], {"role": "system", "content": "角色"})
            self.assertEqual(json.loads(payload["messages"][1]["content"]), {"全文": "开头和结尾"})


class PrivatePromptTest(unittest.TestCase):
    def test_asks_only_for_absent_values_and_keeps_them_in_process(self):
        with patch.dict(os.environ, {"POE_API_KEY": "already-set", "ZHIHU_ACCESS_SECRET": ""}), \
             patch.object(app, "getpass", return_value=" supplied ") as prompt:
            app.ask_if_missing("POE_API_KEY")
            prompt.assert_not_called()
            app.ask_if_missing("ZHIHU_ACCESS_SECRET")
            prompt.assert_called_once()
            self.assertEqual(os.environ["ZHIHU_ACCESS_SECRET"], "supplied")
            self.assertEqual(os.environ["POE_API_KEY"], "already-set")

    def test_empty_prompt_skips_service(self):
        with patch.dict(os.environ, {"POE_API_KEY": ""}), patch.object(app, "getpass", return_value=""):
            app.ask_if_missing("POE_API_KEY")
            self.assertFalse(os.environ["POE_API_KEY"])


class FakeStore:
    """Stands in for keyring, so tests never touch the real credential store."""
    def __init__(self, saved=None, broken=False):
        self.saved, self.broken = dict(saved or {}), broken

    def get_password(self, service, name):
        if self.broken:
            raise RuntimeError("no backend")
        return self.saved.get((service, name))

    def set_password(self, service, name, value):
        self.saved[(service, name)] = value

    def delete_password(self, service, name):
        del self.saved[(service, name)]


class SavedKeysTest(unittest.TestCase):
    SERVICE = app.KEYRING_SERVICE

    def test_saved_keys_fill_only_what_the_environment_lacks(self):
        store = FakeStore({(self.SERVICE, "POE_API_KEY"): "saved-poe", (self.SERVICE, "ZHIHU_ACCESS_SECRET"): "saved-zh"})
        blank = {name: "" for name in app.SAVED_KEYS}
        with patch.dict(os.environ, dict(blank, ZHIHU_ACCESS_SECRET="from-env")), \
             patch.object(app, "credential_store", return_value=store):
            self.assertEqual(app.load_saved_keys(), ["POE_API_KEY"])
            self.assertEqual(os.environ["POE_API_KEY"], "saved-poe")
            self.assertEqual(os.environ["ZHIHU_ACCESS_SECRET"], "from-env")
            self.assertFalse(os.environ["ZHIHU_OAUTH_APP_KEY"])

    def test_no_keyring_or_no_backend_starts_without_saved_keys(self):
        with patch.dict(os.environ, {"POE_API_KEY": ""}):
            for store in (None, FakeStore(broken=True)):
                with self.subTest(store=store), patch.object(app, "credential_store", return_value=store):
                    self.assertEqual(app.load_saved_keys(), [])
                    self.assertFalse(os.environ["POE_API_KEY"])

    def test_save_keeps_replaces_or_removes_each_key_and_forget_clears_them(self):
        store = FakeStore({(self.SERVICE, "POE_API_KEY"): "old-poe", (self.SERVICE, "ZHIHU_ACCESS_SECRET"): "old-zh"})
        answers = iter(["", "-", " new-id ", "new-key", ""])  # keep, remove, set, set, skip
        with patch.object(app, "credential_store", return_value=store), \
             patch.object(app, "getpass", side_effect=lambda prompt: next(answers)) as prompt:
            app.save_keys()
            self.assertEqual(prompt.call_count, len(app.SAVED_KEYS))
            self.assertEqual(store.saved, {(self.SERVICE, "POE_API_KEY"): "old-poe",
                                           (self.SERVICE, "ZHIHU_OAUTH_APP_ID"): "new-id",
                                           (self.SERVICE, "ZHIHU_OAUTH_APP_KEY"): "new-key"})
            self.assertEqual(app.forget_keys(), ["POE_API_KEY", "ZHIHU_OAUTH_APP_ID", "ZHIHU_OAUTH_APP_KEY"])
            self.assertEqual(store.saved, {})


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

    def fetch(self, method, path, data=None, **headers):
        with closing(http.client.HTTPConnection("127.0.0.1", self.server.server_port)) as conn:
            body = json.dumps(data).encode() if data is not None else None
            conn.request(method, path, body=body, headers={"Content-Type": "application/json", **headers})
            result = conn.getresponse()
            return result.status, result.getheader("Content-Type"), result.read()

    def test_entry_page_allowlist_tracks_new_local_scripts_and_styles(self):
        parser = app.EntryPageAssets()
        parser.feed('<script defer src="src/kanshan/pet-run.js?v=1"></script><link rel="stylesheet" href="./theme.css">')
        parser.feed('<script src="https://other.test/private.js"></script><a href="debug.js">text</a>')
        parser.feed('<script src="../secret.js"></script><script src="assets/kanshan/official-frames.js"></script>')
        self.assertEqual(parser.files, {"index.html", "home.html", "src/kanshan/pet-run.js", "theme.css"})

    def test_reader_pages_assets_and_private_files(self):
        for path in ("/", "/home.html", "/src/reader/reader.js?v=1", "/assets/kanshan/official-idle-poster.webp"):
            with self.subTest(path=path):
                self.assertEqual(self.fetch("HEAD", path)[0], 200)
        for path in ("/scripts/kanshan_agent.md", "/.git/config", "/assets/../index.html", "/assets/", "/dist/",
                     "/src/reader/", "/src/../index.html", "/tests/reader-ruler.cjs", "/docs/design-qa.md"):
            with self.subTest(path=path):
                self.assertEqual(self.fetch("GET", path)[0], 404)
        for page in ("home.html", "index.html"):
            markup = (app.ROOT / page).read_text(encoding="utf-8")
            for path in re.findall(r'(?:src|href)="([\w./-]+\.(?:js|css))(?:\?[^"]*)?"', markup):
                with self.subTest(asset=path):
                    self.assertIsNotNone(app.static_file("/" + path))

    def test_music_records_sleeves_and_byte_ranges(self):
        library = (app.ROOT / "data" / "music-library.js").read_text(encoding="utf-8")
        tracks = json.loads(library.split("=", 1)[1].strip().rstrip(";"))
        self.assertEqual(len(tracks), 10)
        for track in tracks:
            for key in ("audio", "cover"):
                with self.subTest(path=track[key]):
                    self.assertIsNotNone(app.static_file("/" + quote(track[key])))
        record = "/" + quote(tracks[0]["audio"])
        size = (app.ROOT / tracks[0]["audio"]).stat().st_size
        with closing(http.client.HTTPConnection("127.0.0.1", self.server.server_port)) as conn:
            conn.request("GET", record, headers={"Range": "bytes=100-199"})
            result = conn.getresponse()
            body = result.read()
            self.assertEqual(result.status, 206)
            self.assertEqual(result.getheader("Content-Type"), "audio/mpeg")
            self.assertEqual(result.getheader("Content-Range"), f"bytes 100-199/{size}")
            self.assertEqual(body, (app.ROOT / tracks[0]["audio"]).read_bytes()[100:200])
            conn.request("GET", record, headers={"Range": f"bytes={size}-"})
            result = conn.getresponse()
            result.read()
            self.assertEqual(result.status, 416)
            conn.request("HEAD", record)
            result = conn.getresponse()
            result.read()
            self.assertEqual((result.status, result.getheader("Accept-Ranges")), (200, "bytes"))
            self.assertEqual(result.getheader("Content-Length"), str(size))
        for path in ("/music/manifest.json", "/music/README.md", "/music/descriptions/x.md",
                     "/music/../index.html", "/music/covers/x.mp3", "/music/.hidden.mp3"):
            with self.subTest(path=path):
                self.assertEqual(self.fetch("GET", quote(path))[0], 404)

    def raw(self, method, path, **headers):
        with closing(http.client.HTTPConnection("127.0.0.1", self.server.server_port)) as conn:
            conn.request(method, path, headers=headers)
            result = conn.getresponse()
            return result.status, result.headers, result.read()

    def test_static_text_is_gzipped_once_and_unpacks_to_the_file(self):
        source = (app.ROOT / "data" / "feed-data.js").read_bytes()
        app.GZIP_CACHE.items.clear()
        app.GZIP_CACHE.used = 0
        with patch.object(app.gzip, "compress", wraps=gzip.compress) as compress:
            for _ in range(3):
                status, headers, body = self.raw("GET", "/data/feed-data.js?v=1", **{"Accept-Encoding": "br, gzip"})
                self.assertEqual(status, 200)
                self.assertEqual(headers["Content-Encoding"], "gzip")
                self.assertEqual(headers["Vary"], "Accept-Encoding")
                self.assertEqual(headers["Content-Type"], "text/javascript")
                self.assertEqual(int(headers["Content-Length"]), len(body))
                self.assertLess(len(body), len(source) // 2)
                self.assertEqual(gzip.decompress(body), source)
            self.assertEqual(compress.call_count, 1, "the big file is compressed only once")
        status, headers, body = self.raw("HEAD", "/data/feed-data.js?v=1", **{"Accept-Encoding": "gzip"})
        self.assertEqual((status, body), (200, b""))
        self.assertEqual(headers["Content-Encoding"], "gzip")
        self.assertLess(int(headers["Content-Length"]), len(source))
        for encoding in (None, "identity", "gzip;q=0", "br"):
            with self.subTest(encoding=encoding):
                extra = {"Accept-Encoding": encoding} if encoding else {}
                status, headers, body = self.raw("GET", "/data/feed-data.js", **extra)
                self.assertIsNone(headers["Content-Encoding"])
                self.assertEqual(headers["Vary"], "Accept-Encoding")
                self.assertEqual(body, source)

    def test_compressed_formats_and_tiny_files_go_out_as_they_are(self):
        poster = (app.ROOT / "assets" / "kanshan" / "official-idle-poster.webp").read_bytes()
        status, headers, body = self.raw("GET", "/assets/kanshan/official-idle-poster.webp", **{"Accept-Encoding": "gzip"})
        self.assertEqual((status, body), (200, poster))
        self.assertIsNone(headers["Content-Encoding"])
        self.assertIsNone(headers["Vary"])
        self.assertTrue(app.accepts_gzip("deflate, gzip;q=0.5"))
        self.assertTrue(app.accepts_gzip("*"))
        self.assertFalse(app.accepts_gzip("gzip;q=0, *"))
        self.assertFalse(app.accepts_gzip(""))
        cache = app.GzipCache(limit=40)
        cache.get(("a", 1, 1), lambda: b"a" * 1000)
        cache.get(("b", 1, 1), lambda: b"b" * 1000)
        self.assertEqual(list(cache.items), [("b", 1, 1)], "oldest copy dropped past the limit")
        cache.get(("b", 2, 1), lambda: b"c" * 1000)
        self.assertEqual(list(cache.items), [("b", 2, 1)], "an edited file replaces its old copy")

    def test_etags_answer_304_and_keep_gzip_and_plain_apart(self):
        path = "/src/reader/reader.js?v=1"
        _, plain, _ = self.raw("GET", path)
        _, packed, _ = self.raw("GET", path, **{"Accept-Encoding": "gzip"})
        self.assertTrue(plain["ETag"].startswith('"') and packed["ETag"].endswith('-gzip"'))
        self.assertNotEqual(plain["ETag"], packed["ETag"])
        status, headers, body = self.raw("GET", path, **{"Accept-Encoding": "gzip", "If-None-Match": packed["ETag"]})
        self.assertEqual((status, body), (304, b""))
        self.assertEqual(headers["ETag"], packed["ETag"])
        self.assertEqual(headers["Cache-Control"], app.CACHE_VERSIONED)
        self.assertEqual(headers["Vary"], "Accept-Encoding")
        for match in (f'"x", W/{plain["ETag"]}', "*"):
            with self.subTest(match=match):
                self.assertEqual(self.raw("GET", path, **{"If-None-Match": match})[0], 304)
        # A plain copy's tag does not stand for the gzip copy, nor an old version for the new.
        self.assertEqual(self.raw("GET", path, **{"Accept-Encoding": "gzip", "If-None-Match": plain["ETag"]})[0], 200)
        self.assertEqual(self.raw("HEAD", path, **{"If-None-Match": '"0-0"'})[0], 200)
        self.assertEqual(self.raw("HEAD", path, **{"If-None-Match": plain["ETag"]})[:3:2], (304, b""))

    def test_cache_control_by_kind(self):
        for path, policy in (("/", "public, no-cache"), ("/home.html", "public, no-cache"),
                             ("/index.html?v=1", "public, no-cache"),
                             ("/data/feed-data.js?v=0.5.2", "public, max-age=604800, immutable"),
                             ("/src/site/page.js", "public, max-age=3600"),
                             ("/src/site/page.js?v=", "public, max-age=3600"),
                             ("/assets/kanshan/official-idle-poster.webp", "public, max-age=3600")):
            with self.subTest(path=path):
                status, headers, _ = self.raw("HEAD", path)
                self.assertEqual((status, headers["Cache-Control"]), (200, policy))
                self.assertTrue(headers["ETag"])
        self.assertEqual(self.raw("GET", "/missing.js")[1]["Cache-Control"], "no-store")

    def test_entry_pages_stamp_every_local_asset_with_its_content_hash(self):
        spec = importlib.util.spec_from_file_location("stamp", app.ROOT / "scripts" / "stamp-asset-versions.py")
        stamp = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(stamp)
        for page in stamp.PAGES:
            markup = (app.ROOT / page).read_text(encoding="utf-8")
            with self.subTest(page=page):
                self.assertEqual(stamp.stamped(markup), markup, "run python scripts/stamp-asset-versions.py")
                self.assertNotRegex(markup, r'(?:src|href)="(?:src|data|assets)/[\w./-]+\.(?:js|css)"')

    def test_record_ranges_ignore_gzip_and_etags(self):
        library = (app.ROOT / "data" / "music-library.js").read_text(encoding="utf-8")
        audio = json.loads(library.split("=", 1)[1].strip().rstrip(";"))[0]["audio"]
        record, data = "/" + quote(audio), (app.ROOT / audio).read_bytes()
        _, full, _ = self.raw("HEAD", record, **{"Accept-Encoding": "gzip"})
        self.assertIsNone(full["Content-Encoding"])
        self.assertEqual((full["Content-Length"], full["Cache-Control"]), (str(len(data)), app.CACHE_PLAIN))
        tag = full["ETag"]
        status, headers, body = self.raw("GET", record, Range="bytes=10-19", **{"Accept-Encoding": "gzip",
                                                                                "If-None-Match": tag})
        self.assertEqual((status, body), (206, data[10:20]))
        self.assertIsNone(headers["Content-Encoding"])
        self.assertEqual(headers["Content-Range"], f"bytes 10-19/{len(data)}")
        self.assertEqual(self.raw("GET", record, Range="bytes=10-19", **{"If-Range": tag})[0], 206)
        status, headers, _ = self.raw("HEAD", record, Range="bytes=10-19", **{"If-Range": '"stale"'})
        self.assertEqual((status, headers["Content-Length"]), (200, str(len(data))))
        self.assertEqual(self.raw("HEAD", record, **{"If-None-Match": tag})[0], 304)

    def test_status_and_missing_key(self):
        with patch.dict(os.environ, {"POE_API_KEY": "", "ZHIHU_ACCESS_SECRET": "", "ZHIHU_OAUTH_APP_ID": "",
                                     "ZHIHU_OAUTH_APP_KEY": "", "ZHIHU_OAUTH_REDIRECT_URI": "", "DOUBAO_API_KEY": ""}):
            status, _, body = self.fetch("GET", "/api/kanshan/status")
            self.assertEqual(status, 200)
            self.assertEqual(json.loads(body), {"chat": False, "related": False, "login": False, "voice": False})
            self.assertEqual(self.fetch("GET", "/api/kanshan/oauth/login")[0], 404, "no login without OAuth settings")
            status, _, body = self.fetch("POST", "/api/kanshan/chat", request_data())
            self.assertEqual(status, 503)
            self.assertIn("POE_API_KEY", json.loads(body)["error"])

    def test_same_origin_json_chat(self):
        origin = f"http://127.0.0.1:{self.server.server_port}"
        answer = {"reply": "我们回看第一句。", "memory": "正在讨论开头"}
        with patch.object(app, "poe_complete", return_value=json.dumps(answer)):
            status, mime, body = self.fetch("POST", "/api/kanshan/chat", request_data(), Origin=origin)
            self.assertEqual(status, 200)
            self.assertEqual(mime, "application/json; charset=utf-8")
            self.assertEqual(json.loads(body), answer)
            self.assertEqual(self.fetch("POST", "/api/kanshan/chat", request_data(), Origin="null")[0], 403)
            self.assertEqual(self.fetch("POST", "/api/kanshan/chat", request_data(), Host="other.test")[0], 403)
            self.assertEqual(self.fetch("POST", "/api/kanshan/chat", request_data(),
                                        **{"Content-Type": "text/plain"})[0], 415)

    def test_related_and_provider_failure(self):
        items = [{"title": "桥", "url": "https://www.zhihu.com/question/1"}]
        path = "/api/kanshan/related"
        with patch.object(app.kanshan_zhihu, "search_related", return_value=items) as lookup:
            status, _, body = self.fetch("POST", path, {"query": " 桥梁 "})
            self.assertEqual(status, 200)
            self.assertEqual(json.loads(body), {"items": items})
            lookup.assert_called_once_with("桥梁")
        with patch.object(app.kanshan_zhihu, "search_related",
                          side_effect=app.kanshan_zhihu.SearchError(503, "暂未配置")):
            status, _, body = self.fetch("POST", path, {"query": "桥梁"})
            self.assertEqual(status, 503)
            self.assertEqual(json.loads(body), {"error": "暂未配置"})


if __name__ == "__main__":
    unittest.main()

