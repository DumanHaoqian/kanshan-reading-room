"""Read-only article and answer search via the Zhihu S3 skill's HTTP contract."""

import argparse
from collections import Counter, OrderedDict
from concurrent.futures import Future, ThreadPoolExecutor
import math
from hashlib import sha256
from html.parser import HTMLParser
import http.client
import json
import os
import re
import sys
import threading
import time
from urllib.parse import urlencode, urlsplit


API_HOST = "developer.zhihu.com"
API_PATH = "/api/v1/content/zhihu_search"
RESULT_LIMIT = 5
SEARCH_MAX = 10          # The provider's largest page.
DISCUSSION_LIMIT = 3
SHORT_SENTENCE = 20      # Letters and digits. Shorter sentences search with the article title.
MAX_RESPONSE = 1024 * 1024
TIMEOUT = 8

_cache = OrderedDict()
_pending = {}
_lock = threading.Lock()


class SearchError(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status


def _secret():
    value = os.getenv("ZHIHU_ACCESS_SECRET", "").strip()
    return value if re.fullmatch(r"[!-~]+", value) else ""


def is_configured():
    return bool(_secret())


class _Excerpt(HTMLParser):
    def __init__(self):
        super().__init__()
        self.parts = []

    def handle_data(self, data):
        self.parts.append(data)

    def handle_starttag(self, tag, attrs):
        if tag in {"br", "p", "div"}:
            self.parts.append(" ")


def _plain(value, limit):
    if not isinstance(value, str):
        return ""
    parser = _Excerpt()
    try:
        parser.feed(value)
        parser.close()
    except (AssertionError, ValueError):
        return ""
    return " ".join("".join(parser.parts).split())[:limit]


def _article_key(url):
    if not isinstance(url, str) or len(url) > 2048 or re.search(r"[\x00-\x20\x7f\\]", url):
        return None
    try:
        parts = urlsplit(url)
    except ValueError:
        return None
    if parts.scheme != "https":
        return None
    patterns = {
        "zhuanlan.zhihu.com": r"/p/[0-9]+/?",
        "www.zhihu.com": r"/(?:question/[0-9]+(?:/answer/[0-9]+)?|answer/[0-9]+)/?",
        "zhihu.com": r"/(?:question/[0-9]+(?:/answer/[0-9]+)?|answer/[0-9]+)/?",
    }
    host = parts.netloc.lower()
    if host in patterns and re.fullmatch(patterns[host], parts.path):
        return host, parts.path.rstrip("/")
    return None


def _provider_error(code):
    if code in (20001, 401, 403):
        return SearchError(503, "知乎搜索凭证无效，请检查服务端配置。")
    if code in (30001, 429):
        return SearchError(429, "知乎搜索已达到调用限额，请稍后再试。")
    return SearchError(502, "知乎搜索暂时不可用，请稍后再试。")


def _request(query, secret, count=RESULT_LIMIT):
    params = urlencode({"Query": query, "Count": count})
    headers = {
        "Authorization": "Bearer " + secret,
        "X-Request-Timestamp": str(int(time.time())),
        "Content-Type": "application/json",
        "Accept": "application/json",
    }
    connection = http.client.HTTPSConnection(API_HOST, timeout=TIMEOUT)
    try:
        connection.request("GET", API_PATH + "?" + params, headers=headers)
        response = connection.getresponse()
        if response.status != 200:
            raise _provider_error(response.status)
        body = response.read(MAX_RESPONSE + 1)
        if len(body) > MAX_RESPONSE:
            raise _provider_error(None)
        payload = json.loads(body)
    except TimeoutError:
        raise SearchError(504, "知乎搜索响应超时，请稍后再试。") from None
    except (OSError, http.client.HTTPException, ValueError, RecursionError):
        raise _provider_error(None) from None
    finally:
        connection.close()
    return _results(payload, count)


def _results(payload, count):
    """Attributed Zhihu pages from a zhihu_search reply, in the provider's order."""
    if not isinstance(payload, dict) or type(payload.get("Code")) is not int:
        raise _provider_error(None)
    if payload["Code"] != 0:
        raise _provider_error(payload["Code"])
    data = payload.get("Data")
    if not isinstance(data, dict) or not isinstance(data.get("Items"), list):
        raise _provider_error(None)
    seen = set()
    results = []
    for item in data["Items"]:
        if not isinstance(item, dict):
            continue
        url = item.get("Url")
        key = _article_key(url)
        if not key or key in seen:
            continue
        title = re.sub(r"\s+-\s+知乎$", "", _plain(item.get("Title"), 180))
        if title:
            seen.add(key)
            results.append({
                "title": title,
                "url": url,
                "author": _plain(item.get("AuthorName"), 80),
                "excerpt": _plain(item.get("ContentText"), 300),
            })
        if len(results) >= count:
            break
    return results


def search_related(query, count=RESULT_LIMIT):
    """Return up to `count` (default five) attributed Zhihu sources, preserving the provider's order."""
    query = " ".join(query.split()) if isinstance(query, str) else ""
    if not query or len(query) > 200:
        raise SearchError(400, "请输入 1 至 200 个字符的搜索主题。")
    if count not in range(1, SEARCH_MAX + 1):
        raise ValueError("count")
    secret = _secret()
    if not secret:
        raise SearchError(503, "尚未配置知乎搜索，请在服务端设置 ZHIHU_ACCESS_SECRET。")

    # Coalesce concurrent requests and share successful results for five minutes.
    key = (sha256(secret.encode()).digest(), query, count)
    with _lock:
        cached = _cache.get(key)
        if cached and cached[0] > time.monotonic():
            _cache.move_to_end(key)
            return [item.copy() for item in cached[1]]
        pending = _pending.get(key)
        if pending is None:
            _pending[key] = future = Future()
    if pending is not None:
        return [item.copy() for item in pending.result()]
    try:
        result = _request(query, secret, count)
        with _lock:
            _cache[key] = (time.monotonic() + 300, result)
            _cache.move_to_end(key)
            if len(_cache) > 64:
                _cache.popitem(last=False)
        future.set_result(result)
        return [item.copy() for item in result]
    except Exception as error:
        future.set_exception(error)
        raise
    finally:
        with _lock:
            del _pending[key]


def _words(text):
    return re.sub(r"[\W_]+", "", text).casefold() if isinstance(text, str) else ""


def _page(url):
    """One key per post. An answer is the same post with or without its question
    in the path, as Zhihu's collections and search write it differently."""
    key = _article_key(url)
    if not key:
        return None
    host, path = key[0].removeprefix("www."), key[1]
    answer = re.search(r"/answer/[0-9]+$", path)
    return (host, answer.group(0)) if answer else (host, path)


def _kind(url):
    path = _page(url)[1]
    return "回答" if "/answer/" in path else "文章" if path.startswith("/p/") else "问题"


def discussion_query(sentence, title=""):
    """Search with the sentence itself; a short one also carries the article title for context."""
    sentence = " ".join(sentence.split()) if isinstance(sentence, str) else ""
    title = " ".join(title.split()) if isinstance(title, str) else ""
    if not sentence:
        raise SearchError(400, "请先在书页上选中一句话。")
    query = f"{title[:100]} {sentence}" if title and len(_words(sentence)) < SHORT_SENTENCE else sentence
    return query[:200].strip()


def find_discussions(sentence, title="", author="", url=""):
    """Up to three Zhihu discussions of a sentence, leaving out the article it came from.

    Several answers to one question share its title, so only the best-ranked one is kept.
    """
    own_page, own_title = _page(url), _words(title)
    own_author = " ".join(author.split()) if isinstance(author, str) else ""
    seen, found = set(), []
    for item in search_related(discussion_query(sentence, title), SEARCH_MAX):
        name = _words(item["title"])
        if (own_page and _page(item["url"]) == own_page) or (name == own_title and item["author"] == own_author):
            continue
        if name in seen:
            continue
        seen.add(name)
        found.append(dict(item, kind=_kind(item["url"])))
        if len(found) == DISCUSSION_LIMIT:
            break
    return found


def _terms(text):
    """Chinese character pairs and Latin words: the ideas a sentence and a post share."""
    terms = Counter()
    text = text.casefold() if isinstance(text, str) else ""
    for run in re.findall(r"[㐀-鿿豈-﫿]+", text):
        if len(run) == 1:
            terms[run] += 1
        for i in range(len(run) - 1):
            terms[run[i:i + 2]] += 1
    for word in re.findall(r"[a-z0-9][a-z0-9+\-]+", text):
        terms[word] += 1
    return terms


def _unit(terms, idf):
    weights = {term: (1 + math.log(count)) * idf[term] for term, count in terms.items()}
    norm = math.sqrt(sum(w * w for w in weights.values())) or 1
    return {term: w / norm for term, w in weights.items()}


RECOMMEND_QUERIES = 3    # Searches per box: the most recently liked sentences.


def recommend(likes, exclude=(), article=None):
    """The one Zhihu post that best matches the ideas in the reader's liked sentences.

    likes: [{"text", "title"}], newest first. exclude: URLs already opened.
    article: {"url", "title", "author"} of the page being read, which is never recommended.
    Candidates come from searching the newest liked sentences. Each is scored by
    TF-IDF cosine similarity between its title and excerpt and every liked
    sentence: mostly the closest sentence, partly all of them, so a post that
    explains the idea outranks a roundup that only mentions its words.
    """
    likes = [like for like in likes if isinstance(like, dict) and _words(like.get("text"))]
    if not likes:
        raise SearchError(400, "先收藏一句话。")
    article = article if isinstance(article, dict) else {}
    skip = {page for page in map(_page, [article.get("url"), *exclude]) if page}
    own_title, own_author = _words(article.get("title")), " ".join(str(article.get("author") or "").split())
    queries = list(dict.fromkeys(discussion_query(like["text"], like.get("title", ""))
                                 for like in likes[:RECOMMEND_QUERIES]))
    with ThreadPoolExecutor(len(queries)) as pool:
        pages = list(pool.map(lambda query: search_related(query, SEARCH_MAX), queries))
    found = {}
    for hits in pages:
        for rank, item in enumerate(hits):
            page = _page(item["url"])
            if page in skip or (_words(item["title"]) == own_title and item["author"] == own_author):
                continue
            entry = found.setdefault(page, {"item": item, "rank": rank, "hits": 0})
            entry["rank"], entry["hits"] = min(entry["rank"], rank), entry["hits"] + 1
    if not found:
        return None
    documents = {page: _terms(entry["item"]["title"] * 2 + " " + entry["item"]["excerpt"])
                 for page, entry in found.items()}
    sentences = [_terms(like["text"]) for like in likes]
    frequency = Counter(term for terms in [*documents.values(), *sentences] for term in set(terms))
    total = len(documents) + len(sentences)
    idf = {term: math.log((1 + total) / (1 + count)) + 1 for term, count in frequency.items()}
    liked = [_unit(terms, idf) for terms in sentences if terms]

    def score(page):
        document = _unit(documents[page], idf)
        similar = [sum(w * document.get(term, 0) for term, w in vector.items()) for vector in liked]
        entry = found[page]
        # Similarity decides; agreement between searches and the provider's rank only break ties.
        return (.7 * max(similar) + .3 * sum(similar) / len(similar)
                + .004 * (entry["hits"] - 1) + .002 / (1 + entry["rank"]))
    best = max(found, key=score)
    return dict(found[best]["item"], kind=_kind(found[best]["item"]["url"]))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="在知乎查找相关阅读")
    parser.add_argument("query")
    parser.add_argument("--sentence", action="store_true", help="把 query 当作书中的一句话，查找相关讨论")
    parser.add_argument("--title", default="", help="这句话所在文章的标题")
    parser.add_argument("--author", default="")
    parser.add_argument("--url", default="")
    args = parser.parse_args()
    try:
        result = (find_discussions(args.query, args.title, args.author, args.url) if args.sentence
                  else search_related(args.query))
        print(json.dumps(result, ensure_ascii=False, indent=2))
    except SearchError as error:
        sys.exit(str(error))
