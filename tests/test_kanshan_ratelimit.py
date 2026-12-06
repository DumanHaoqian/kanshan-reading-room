"""Rate limits on the endpoints that spend a paid quota (Poe, Doubao, Zhihu search)."""
from contextlib import closing
import http.client
import json
import os
from pathlib import Path
import sys
import threading
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import kanshan_server as app


class RateLimiterTest(unittest.TestCase):
    def test_each_client_and_kind_has_its_own_window(self):
        limiter = app.RateLimiter({"chat": 2, "related": 1}, window=60)
        with patch.object(app.time, "monotonic", return_value=100.0):
            self.assertEqual([limiter.wait("a", "chat") for _ in range(3)], [0, 0, 60])
            self.assertEqual(limiter.wait("b", "chat"), 0, "another visitor is not held up")
            self.assertEqual(limiter.wait("a", "related"), 0, "another kind has its own count")
            self.assertEqual(limiter.wait("a", "unlimited"), 0)
        with patch.object(app.time, "monotonic", return_value=130.0):
            self.assertEqual(limiter.wait("a", "chat"), 30)
        with patch.object(app.time, "monotonic", return_value=160.5):
            self.assertEqual(limiter.wait("a", "chat"), 0, "the window has moved on")


class EndpointTest(unittest.TestCase):
    def serve(self, origin=None):
        server = app.make_server(port=0, origin=origin, limits={"related": 2})
        worker = threading.Thread(target=server.serve_forever, daemon=True)
        worker.start()
        self.addCleanup(lambda: (server.shutdown(), worker.join(), server.server_close()))
        return server

    def related(self, server, **headers):
        with closing(http.client.HTTPConnection("127.0.0.1", server.server_port)) as conn:
            conn.request("POST", "/api/kanshan/related", body=json.dumps({"query": "扩散模型"}).encode(),
                         headers={"Content-Type": "application/json", **headers})
            result = conn.getresponse()
            return result.status, result.getheader("Retry-After"), json.loads(result.read())

    def test_too_many_searches_get_429_with_retry_after_before_any_search(self):
        server = self.serve()
        with patch.object(app.kanshan_zhihu, "search_related", return_value=[]) as search:
            self.assertEqual([self.related(server)[0] for _ in range(2)], [200, 200])
            status, retry, body = self.related(server)
        self.assertEqual(status, 429)
        self.assertTrue(retry and int(retry) > 0)
        self.assertIn("频繁", body["error"])
        self.assertEqual(search.call_count, 2)

    def test_forwarded_for_counts_only_behind_a_hosting_proxy(self):
        local = self.serve()
        with patch.object(app.kanshan_zhihu, "search_related", return_value=[]):
            statuses = [self.related(local, **{"X-Forwarded-For": f"10.0.0.{i}"})[0] for i in range(3)]
        self.assertEqual(statuses, [200, 200, 429], "a local server ignores a header any page could send")
        with patch.dict(os.environ, {"RAILWAY_ENVIRONMENT": "production"}):
            hosted = self.serve()
        with patch.object(app.kanshan_zhihu, "search_related", return_value=[]):
            # The proxy appends the address it saw; whatever the visitor wrote before it is ignored.
            statuses = [self.related(hosted, **{"X-Forwarded-For": f"1.1.1.{i}, 203.0.113.7"})[0] for i in range(3)]
            other = self.related(hosted, **{"X-Forwarded-For": "203.0.113.8"})[0]
        self.assertEqual(statuses, [200, 200, 429])
        self.assertEqual(other, 200)


if __name__ == "__main__":
    unittest.main()
