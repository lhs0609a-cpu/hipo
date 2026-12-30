"""Offline browser regression against the exported app. Requires Playwright Chromium."""
import json
import re
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright

dist = Path(__file__).resolve().parents[1] / "dist"
person = "4f2ec3ae-f699-50f5-a2a5-ecbcb9f4fd8f"
origin = "https://hipo.test"
base = "/api/virtual/people/" + person
today = dict(date="2026-12-28", question="오늘의 선택", options=["바다", "산"], counts=[0, 0], choice=None)
detail = dict(page=dict(id=person, name="테스트 인물", job="작가", bio="소개", verified=False, catalogCode="TEST"),
              fans=dict(interests=0, requests=0),
              daily=dict(today=today, yesterday=dict(counts=[0, 0]), week=[], participated=0))
responses = {
    "/api/auth/login": dict(token="fixture", user=dict(id="fixture", username="tester")),
    "/api/virtual/people/pulse": dict(pages=[], records=[]),
    base: detail, base + "/canonical": dict(id=person),
    base + "/growth": dict(events=[], percent=10, contributors=0),
}


# Read the exported site once before timing navigation. Slow local file access
# should not make each intercepted script request wait for the disk again.
def read_export():
    types = {".js": "application/javascript", ".css": "text/css", ".html": "text/html",
             ".ico": "image/x-icon"}
    files = {}
    for path in dist.iterdir():
        if path.suffix in types and path.is_file():
            files[path.name] = (types[path.suffix], path.read_bytes())
    for src in re.findall(rb'<script[^>]+src="(/_expo/static/js/web/[^"]+\.js)"', files["app.html"][1]):
        name = src.decode().lstrip("/")
        path = (dist / name).resolve()
        if dist in path.parents:
            files[name] = (types[".js"], path.read_bytes())
    return files


static_files = read_export()


def exercise(browser, label, expected):
    page = browser.new_page(viewport=dict(width=390, height=844), service_workers="block")
    page.set_default_timeout(12000)
    writes, errors = [], []
    held = []
    market_reads = 0
    interrupted = True
    creator = label == "로그인하고 본인 인증 시작"
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.route_web_socket("**/*", lambda ws: None)

    def route_request(route):
        nonlocal market_reads
        request = route.request
        url = urlsplit(request.url)
        if url.hostname == "hipo.test":
            name = url.path.lstrip("/")
            if name.startswith("person/"):
                name = "index.html"
            if name == "app":
                name = "app.html"
            if name in static_files:
                mime, body = static_files[name]
                return route.fulfill(content_type=mime, body=body)
            file = (dist / name).resolve()
            if dist in file.parents and file.is_file():
                return route.fulfill(path=file)
            return route.abort()
        if not url.path.startswith("/api/"):
            return route.abort()
        if label == "late-login" and request.method == "POST" and url.path == "/api/auth/login":
            held.append(route)
            return
        if label == "market" and url.path == base and request.method == "GET":
            market_reads += 1
            if interrupted and market_reads > 1:
                return route.abort("internetdisconnected")
            data = dict(detail, page=dict(detail["page"], marketAccess=True, price=100, verified=True),
                        phase="live", offers=[], bids=[], trades=[], available=500, holders=0)
            return route.fulfill(json=data, headers={"Access-Control-Allow-Origin": "*"})
        if request.method == "POST" and url.path in (base + "/fans", base + "/daily", base + "/review"):
            writes.append((url.path, request.post_data_json))
        if label == "cancel-code" and request.method == "POST" and url.path == "/api/auth/login/verify":
            held.append(route)
            return
        if (creator or label == "cancel-code") and request.method == "POST" and url.path == "/api/auth/login":
            return route.fulfill(status=202, json=dict(challenge="fixture-challenge"),
                                 headers={"Access-Control-Allow-Origin": "*"})
        if creator and request.method == "POST" and url.path == "/api/auth/login/verify":
            assert request.post_data_json == dict(challenge="fixture-challenge", code="123456")
            return route.fulfill(json=responses["/api/auth/login"], headers={"Access-Control-Allow-Origin": "*"})
        route.fulfill(body=json.dumps(responses.get(url.path, {})), content_type="application/json",
                      headers={"Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*"})

    page.route("**/*", route_request)
    try:
        if label == "cancel-code":
            page.goto(origin + "/app?target=login")
            page.get_by_placeholder("name@example.com").fill("a@example.test")
            page.get_by_placeholder("비밀번호 입력").fill("local-fixture")
            page.get_by_text("로그인", exact=True).last.click()
            field = page.get_by_label("인증 코드", exact=True)
            field.fill("123456")
            with page.expect_request(lambda r: r.method == "POST" and urlsplit(r.url).path == "/api/auth/login/verify"):
                page.get_by_text("인증하고 로그인", exact=True).click()
            page.get_by_text("취소", exact=True).click()
            field.wait_for(state="hidden")
            page.get_by_placeholder("name@example.com").fill("b@example.test")
            page.get_by_text("로그인", exact=True).last.click()
            field.fill("555555")
            with page.expect_response(lambda r: r.request.method == "POST" and urlsplit(r.url).path == "/api/auth/login/verify"):
                held.pop().fulfill(json=responses["/api/auth/login"], headers={"Access-Control-Allow-Origin":"*"})
            page.wait_for_timeout(600)
            assert field.input_value() == "555555"
            assert page.evaluate("!localStorage.getItem('token') && !localStorage.getItem('user')")
            assert not errors, errors
            print("PASS delayed code verification cannot replace the next account", flush=True)
            return
        if label == "late-login":
            page.goto(origin + "/app?target=login")
            page.get_by_placeholder("name@example.com").fill("test@example.com")
            page.get_by_placeholder("비밀번호 입력").fill("local-fixture")
            with page.expect_request(lambda r: r.method == "POST" and urlsplit(r.url).path == "/api/auth/login"):
                page.get_by_text("로그인", exact=True).last.click()
            page.get_by_text("새 계정 만들기", exact=True).click()
            signup = page.get_by_text("이용약관 보기", exact=True)
            signup.wait_for()
            assert len(held) == 1
            with page.expect_response(lambda r: r.request.method == "POST" and urlsplit(r.url).path == "/api/auth/login"):
                held.pop().fulfill(json=responses["/api/auth/login"], headers={"Access-Control-Allow-Origin":"*"})
            page.wait_for_timeout(600)
            assert page.evaluate("!localStorage.getItem('token') && !localStorage.getItem('user')")
            assert signup.is_visible() and not errors, errors
            print("PASS late login cannot interrupt registration", flush=True)
            return
        if label == "market":
            page.goto(origin + "/app?person=" + person)
            order = page.get_by_text("매수 주문", exact=True)
            order.wait_for()
            page.get_by_text("시세를 갱신하지 못해", exact=False).wait_for()
            assert order.count() == 0
            interrupted = False
            page.get_by_text("다시 불러오기", exact=True).click()
            order.wait_for()
            assert market_reads >= 3 and not errors, errors
            print("PASS stale order controls hidden until market reconnect")
            return
        page.goto(origin + ("/app?person=" + person + "&tab=claim" if creator else "/person/" + person))
        page.get_by_text(label, exact=True).first.click()
        page.get_by_placeholder("name@example.com").fill("test@example.com")
        page.get_by_placeholder("비밀번호 입력").fill("local-fixture")
        page.get_by_text("로그인", exact=True).last.click()
        if creator:
            page.get_by_text("2단계 인증", exact=True).wait_for()
            assert not page.evaluate("localStorage.getItem('token')")
            page.get_by_label("인증 코드", exact=True).fill("123456")
            page.get_by_text("인증하고 로그인", exact=True).click()
            proof = page.locator('input[placeholder*="본인 공식 계정 주소"]:visible')
            proof.fill("https://example.com/creator")
            assert proof.input_value() == "https://example.com/creator"
            assert not writes and not errors, (writes, errors)
            return
        confirm = page.get_by_text("참여 확인", exact=True)
        confirm.wait_for()
        assert not writes
        if expected:
            with page.expect_response(lambda r: urlsplit(r.url).path == expected[0] and r.request.method == "POST"):
                confirm.click()
        else:
            page.get_by_text("취소", exact=True).first.click()
        confirm.wait_for(state="hidden")
        assert writes == ([expected] if expected else []), writes
        assert not errors, errors
    except Exception:
        print(page.url, errors, page.locator("body").inner_text()[:400])
        raise
    finally:
        page.close()


with sync_playwright() as playwright:
    browser = playwright.chromium.launch(headless=True)
    exercise(browser, "late-login", None)
    exercise(browser, "cancel-code", None)
    exercise(browser, "market", None)
    exercise(browser, "관심 등록", (base + "/fans", dict(kind="interest", enabled=True)))
    exercise(browser, "공식 참여 요청", None)
    exercise(browser, "바다", (base + "/daily", dict(date=today["date"], choice=0)))
    exercise(browser, "로그인하고 본인 인증 시작", None)
    browser.close()
    print("PASS interest, cancel invite, daily vote, creator login")
