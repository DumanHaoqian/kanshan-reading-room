"""阅读盲盒 and 找相关讨论: ranking against liked sentences, exclusions, and the endpoint modes."""
from contextlib import closing
import http.client
import json
from pathlib import Path
import sys
import threading
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import kanshan_server as app
import kanshan_zhihu as search

ARTICLE = {"url": "https://zhuanlan.zhihu.com/p/2101719631522161810",
           "title": "D-OPSD论文精读", "author": "读论文的人"}
LIKED = [{"text": "少步 diffusion model 在继续微调后发生退化，症结在于训练与推理过程严重的 train-test mismatch。",
          "title": ARTICLE["title"]},
         {"text": "监督微调只拟合新数据的分布，模型原有的能力就在参数更新中被慢慢遗忘。", "title": ARTICLE["title"]}]


def post(url, title, excerpt, author="作者"):
    return {"title": title, "url": url, "author": author, "excerpt": excerpt}


EXPLAINER = post("https://www.zhihu.com/question/11/answer/21", "为什么模型微调之后会遗忘原有能力？",
                 "微调时参数更新只拟合新数据分布，训练与推理不一致，原有能力被遗忘；蒸馏和正则可以缓解退化。")
ROUNDUP = post("https://zhuanlan.zhihu.com/p/31", "本周 AI 新闻汇总",
               "本周发布了多个大模型和 diffusion model 新产品，还有融资、芯片和应用的消息。")
OWN = post(ARTICLE["url"] + "?utm_source=zhihu", "D-OPSD论文精读", "少步 diffusion model 微调退化")
SAME_TITLE = post("https://www.zhihu.com/question/9/answer/99", "D-OPSD论文精读", "转载", author="读论文的人")
OPENED = post("https://www.zhihu.com/question/12/answer/22", "微调为什么会让模型遗忘",
              "监督微调只拟合新数据分布，模型原有能力在参数更新中被遗忘，训练与推理不一致。")


class RecommendTest(unittest.TestCase):
    def test_explainer_beats_roundup_and_own_article_is_never_returned(self):
        with patch.object(search, "search_related", return_value=[OWN, SAME_TITLE, ROUNDUP, EXPLAINER]) as lookup:
            best = search.recommend(LIKED, article=ARTICLE)
        self.assertEqual(best["url"], EXPLAINER["url"])
        self.assertEqual(best["kind"], "回答")
        self.assertEqual(lookup.call_count, 2, "one search per liked sentence")
        self.assertTrue(all(call.args[1] == search.SEARCH_MAX for call in lookup.call_args_list))

    def test_opened_posts_are_excluded_so_the_next_box_differs(self):
        with patch.object(search, "search_related", return_value=[OPENED, EXPLAINER, ROUNDUP]):
            first = search.recommend(LIKED, article=ARTICLE)
            second = search.recommend(LIKED, exclude=[first["url"] + "?utm_medium=openapi"], article=ARTICLE)
            third = search.recommend(LIKED, exclude=[first["url"], second["url"], ROUNDUP["url"]], article=ARTICLE)
        self.assertNotEqual(first["url"], second["url"])
        self.assertEqual({first["url"], second["url"]}, {OPENED["url"], EXPLAINER["url"]})
        self.assertIsNone(third)

    def test_an_answer_is_excluded_whichever_way_its_url_is_written(self):
        # Zhihu's collections list answers as /answer/<id>; its search adds the question.
        with patch.object(search, "search_related", return_value=[OPENED, EXPLAINER]):
            best = search.recommend(LIKED, exclude=["https://www.zhihu.com/answer/22", "https://zhihu.com/answer/21/"],
                                    article=ARTICLE)
        self.assertIsNone(best, "both answers were already collected")

    def test_searches_only_the_newest_likes_and_needs_at_least_one(self):
        likes = [{"text": f"第{i}句喜欢的话，讲的是模型微调与遗忘的关系。"} for i in range(6)]
        with patch.object(search, "search_related", return_value=[EXPLAINER]) as lookup:
            search.recommend(likes)
        self.assertEqual(lookup.call_count, search.RECOMMEND_QUERIES)
        with patch.object(search, "search_related") as lookup:
            for likes in ([], [{"text": "   "}], ["不是字典"]):
                with self.subTest(likes=likes), self.assertRaises(search.SearchError) as ctx:
                    search.recommend(likes)
                self.assertEqual(ctx.exception.status, 400)
            lookup.assert_not_called()


class DiscussionTest(unittest.TestCase):
    def test_short_sentences_carry_the_title_and_long_ones_stand_alone(self):
        self.assertEqual(search.discussion_query("退化了。", "D-OPSD论文精读"), "D-OPSD论文精读 退化了。")
        long = LIKED[0]["text"]
        self.assertEqual(search.discussion_query(long, "D-OPSD论文精读"), long)
        self.assertLessEqual(len(search.discussion_query("长" * 500)), 200)
        with self.assertRaises(search.SearchError):
            search.discussion_query("  ")

    def test_three_discussions_without_own_article_or_repeated_questions(self):
        twin = dict(EXPLAINER, url="https://www.zhihu.com/question/11/answer/23", author="另一位")
        hits = [OWN, SAME_TITLE, EXPLAINER, twin, ROUNDUP, OPENED, post("https://www.zhihu.com/question/40", "多余", "")]
        with patch.object(search, "search_related", return_value=hits):
            found = search.find_discussions(LIKED[0]["text"], ARTICLE["title"], ARTICLE["author"], ARTICLE["url"])
        self.assertEqual([item["url"] for item in found], [EXPLAINER["url"], ROUNDUP["url"], OPENED["url"]])
        self.assertEqual([item["kind"] for item in found], ["回答", "文章", "回答"])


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

    def fetch(self, data):
        with closing(http.client.HTTPConnection("127.0.0.1", self.server.server_port)) as conn:
            conn.request("POST", "/api/kanshan/related", body=json.dumps(data).encode(),
                         headers={"Content-Type": "application/json"})
            result = conn.getresponse()
            return result.status, json.loads(result.read())

    def test_likes_mode_returns_one_post_or_none(self):
        item = dict(EXPLAINER, kind="回答")
        with patch.object(app.kanshan_zhihu, "recommend", return_value=item) as pick:
            status, body = self.fetch({"likes": LIKED, "exclude": [OPENED["url"]], "article": ARTICLE})
        self.assertEqual((status, body), (200, {"items": [item]}))
        likes, exclude, article = pick.call_args.args
        self.assertEqual([like["text"] for like in likes], [like["text"] for like in LIKED])
        self.assertEqual(list(exclude), [OPENED["url"]])
        self.assertEqual(article["url"], ARTICLE["url"])
        with patch.object(app.kanshan_zhihu, "recommend", return_value=None):
            self.assertEqual(self.fetch({"likes": LIKED}), (200, {"items": []}))

    def test_likes_mode_rejects_bad_input_without_searching(self):
        bad = [{"likes": []}, {"likes": "一句"}, {"likes": [{"text": "x"}] * 21},
               {"likes": LIKED, "exclude": "url"}, {"likes": LIKED, "exclude": ["x" * 3000]},
               {"likes": LIKED, "article": "D-OPSD"}]
        with patch.object(app.kanshan_zhihu, "recommend") as pick:
            for data in bad:
                with self.subTest(data=str(data)[:60]):
                    self.assertEqual(self.fetch(data)[0], 400)
            pick.assert_not_called()

    def test_sentence_mode_passes_the_article_to_leave_out(self):
        with patch.object(app.kanshan_zhihu, "find_discussions", return_value=[]) as find:
            status, body = self.fetch({"sentence": "退化了。", "article": ARTICLE})
        self.assertEqual((status, body), (200, {"items": []}))
        find.assert_called_once_with("退化了。", ARTICLE["title"], ARTICLE["author"], ARTICLE["url"])
        with patch.object(app.kanshan_zhihu, "find_discussions") as find:
            self.assertEqual(self.fetch({"sentence": "退化了。", "article": "D-OPSD"})[0], 400)
            find.assert_not_called()


if __name__ == "__main__":
    unittest.main()
