"""Mobile-width Chromium, the exported application and a disposable Express database."""
import re
import os
import secrets
import subprocess
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[2]
dist = root / "frontend" / "dist"


def exercise(browser, api, person, admin_password, market, fixture):
    context = browser.new_context(viewport={"width": 375, "height": 812}, service_workers="block")
    page = context.new_page()
    page.set_default_timeout(25000)
    page.route_web_socket("**/*", lambda ws: None)
    errors = []
    page.on("pageerror", lambda exc: errors.append(type(exc).__name__))

    def serve(route):
        url = urlsplit(route.request.url)
        # Chromium omits file bytes from intercepted multipart bodies. Send the
        # original multipart request directly to the disposable local server.
        if url.path.startswith("/api/upload/") and route.request.url.startswith(api + "/"):
            return route.continue_()
        if url.path.startswith("/api/"):
            if route.request.method == "OPTIONS":
                return route.fulfill(status=204, headers={
                    "access-control-allow-origin": "*", "access-control-allow-methods": "GET,POST,PUT",
                    "access-control-allow-headers": "authorization,content-type",
                })
            response = route.fetch(url=api + url.path + ("?" + url.query if url.query else ""), max_redirects=1 if url.path == "/api/auth/google" else 0)
            if url.path.startswith(("/api/auth/", "/api/upload/", "/api/users/")):
                print(url.path, response.status, flush=True)
            return route.fulfill(response=response, headers={**response.headers, "access-control-allow-origin": "*"})
        file = (dist / url.path.lstrip("/")).resolve()
        if route.request.url.startswith(api + "/") and dist in file.parents and file.is_file():
            if file.suffix == ".js":
                bundle = file.read_bytes().replace(b"https://hipo-backend.fly.dev", api.encode())
                return route.fulfill(body=bundle, content_type="application/javascript")
            return route.fulfill(path=file)
        return route.abort()

    context.route("**/*", serve)
    email = "account-check@example.test"
    password = secrets.token_hex(12)
    replacement = secrets.token_hex(12)
    user = context.request.post(api + "/api/auth/register", data={
        "username": "account-check", "email": email, "password": password,
    })
    assert user.status == 201

    def text(label):
        return page.get_by_text(label, exact=True).filter(visible=True).first

    def fill(label, value):
        page.get_by_label(label, exact=True).filter(visible=True).first.fill(value)

    def login(value):
        page.get_by_placeholder("name@example.com").fill(email)
        page.get_by_placeholder("비밀번호 입력").fill(value)
        text("로그인").click()
        text("메뉴").click()
        if value == password:
            text("프로필 수정").click()
            with page.expect_file_chooser() as chooser:
                text("사진 선택").click()
            chooser.value.set_files(root / "frontend" / "assets" / "icon.png")
            text("사진 제거").wait_for()
            with page.expect_response(lambda r: "/api/users/" in r.url and r.request.method == "PUT") as saved:
                text("변경사항 저장").click()

            assert saved.value.status == 200
            url = saved.value.json()["user"]["profileImage"]
            assert "/api/upload/profile/" in url
            assert context.request.get(api + urlsplit(url).path).status == 200
            text("프로필 수정").click()
            text("사진 제거").click()
            text("변경사항 저장").click()
            text("계정 관리").wait_for()
            assert context.request.get(api + urlsplit(url).path).status == 404
            print("PASS picker, profile upload, save and removal from mobile-width browser")
        text("계정 관리").click()

    try:
        page.goto(api + "/app.html?target=login")
        login(password)
        # Independent storage simulates a second device that remains signed in.
        other = browser.new_context(storage_state=context.storage_state(), service_workers="block")
        remote = other.new_page()
        remote.route_web_socket("**/*", lambda ws: None)
        remote.route("**/*", serve)
        remote.goto(api + "/app.html")
        remote.get_by_text("메뉴", exact=True).click()
        remote.get_by_text(email, exact=True).wait_for()
        fill("현재 비밀번호", password)
        text("복구 코드 발급").click()
        code = page.get_by_text(re.compile(r"^(?:[a-f0-9]{5}-){7}[a-f0-9]{5}$")).inner_text()
        text("저장했어요").click()
        text("로그아웃").click()
        text("이미 계정이 있어요").click()
        text("비밀번호 찾기").click()
        fill("복구 코드", code)
        fill("새 비밀번호 (10자 이상)", replacement)
        fill("새 비밀번호 확인", replacement)
        text("비밀번호 변경").click()
        text("로그인으로 돌아가기").click()
        remote.evaluate("window.dispatchEvent(new Event('online'))")
        remote.get_by_text("이미 계정이 있어요", exact=True).first.wait_for(timeout=15000)
        assert remote.evaluate("!localStorage.getItem('token') && !localStorage.getItem('user')")
        remote.unroute_all(behavior="wait")
        other.close()
        print("PASS old device discards revoked session on network recovery")
        login(replacement)
        text("계정 탈퇴 안내").click()
        fill("현재 비밀번호", replacement)
        fill("확인을 위해 탈퇴 입력", "탈퇴")
        text("영구 탈퇴").click()
        text("이미 계정이 있어요").wait_for()
        assert page.evaluate("!localStorage.getItem('token') && !localStorage.getItem('user')")
        assert context.request.post(api + "/api/auth/login", data={"email": email, "password": replacement}).status == 401
        print("PASS code issuance, reset, fresh login, closure, local cleanup and rejected sign-in")
        start = context.request.get(api + "/api/auth/google", max_redirects=0)
        assert start.status == 302 and start.headers["location"].startswith("/api/auth/google/callback?")
        callback = context.request.get(api + start.headers["location"], max_redirects=0)
        assert callback.status == 302
        fragment = urlsplit(callback.headers["location"]).fragment
        assert fragment.startswith("auth_token=")
        page.goto("about:blank")
        page.goto(api + "/app.html#" + fragment)
        text("메뉴").click()
        text("계정 관리").click()
        text("social-only@example.test").wait_for()
        text("계정 탈퇴 안내").click()
        with context.expect_page() as opened:
            text("Google로 본인 확인").click()
        popup = opened.value
        proof = popup.locator("code").inner_text(timeout=12000)
        assert re.fullmatch("[a-f0-9]{32}", proof)
        popup.close()
        fill("Google 확인 코드", proof)
        print("PASS simulated Google callback in separate tab, original session preserved")
        fill("확인을 위해 탈퇴 입력", "탈퇴")
        text("영구 탈퇴").click()
        text("이미 계정이 있어요").wait_for()
        assert page.evaluate("!localStorage.getItem('token') && !localStorage.getItem('user')")
        assert not errors, errors
        print("PASS Google-only signup, reauthentication and closure without a password")
        exercise_reports(browser, api, serve, person, admin_password, market, fixture)
    finally:
        context.unroute_all(behavior="wait")
        context.close()


def exercise_photo(reporter, origin):
    dialogs = []
    def acknowledge(dialog):
        dialogs.append(dialog.message)
        dialog.accept()
    reporter.on("dialog", acknowledge)
    reporter.goto("about:blank")
    reporter.goto(origin)
    def click_text(label):
        reporter.get_by_text(label, exact=True).filter(visible=True).first.click()
    click_text("피드")
    click_text("글쓰기")
    reporter.get_by_text("사진 추가", exact=True).wait_for()
    with reporter.expect_file_chooser() as picker:
        click_text("사진 추가")
    picker.value.set_files(root / "frontend" / "assets" / "icon.png")
    reporter.get_by_label("선택한 게시물 사진").wait_for()
    reporter.get_by_placeholder("무슨 생각을 하고 계신가요?").fill("모바일 사진 피드 확인")
    click_text("팔로워 전용")
    with reporter.expect_response(lambda r: "/api/upload/post/" in r.url and r.request.method == "GET") as photo:
        click_text("작성")
    assert dialogs == ["게시글이 작성되었습니다"]
    assert photo.value.status == 200
    assert reporter.context.request.get(photo.value.url).status == 404
    reporter.get_by_text(re.compile("팔로워 전용$")).filter(visible=True).first.wait_for()
    reporter.get_by_text("모바일 사진 피드 확인", exact=True).wait_for()
    reporter.get_by_label("게시물 사진").first.wait_for()
    print("PASS browser post upload, automatic feed refresh and photo display")
    def reaction(label):
        return reporter.get_by_role("button", name=label, exact=True).filter(visible=True).first

    # The server saves the like but the client never receives the success response.
    def lose_success(route):
        result = route.fetch()
        assert result.status == 200 and result.json()["isLiked"]
        route.fulfill(status=503, json={"error": "저장 응답 유실"})

    reporter.route("**/api/posts/*/like", lose_success, times=1)
    reaction("좋아요").click()
    reporter.get_by_text("저장 응답 유실", exact=True).wait_for()
    with reporter.expect_response(lambda r: r.url.endswith("/like")) as retry:
        reaction("좋아요").click()
    assert retry.value.json()["likesCount"] == 1
    reaction("좋아요 취소").wait_for()
    reaction("북마크 저장").click()
    reaction("북마크 제거").wait_for()
    click_text("모바일 사진 피드 확인")
    reporter.get_by_text("게시물 수정", exact=True).filter(visible=True).first.wait_for()
    reaction("좋아요 취소").click()
    reaction("좋아요").wait_for()
    reaction("북마크 제거").click()
    reaction("북마크 저장").wait_for()
    print("PASS lost like response, retry, feed and detail bookmark consistency")
    reply = reporter.get_by_placeholder("댓글을 입력하세요...")
    reply.fill("내 댓글 초안")
    reporter.route("**/api/posts/*/comments", lambda route: route.fulfill(
        status=503, json={"error": "댓글 전송 실패"}), times=1)
    send = reporter.get_by_role("button", name="댓글 보내기")
    send.click()
    reporter.get_by_text("댓글 전송 실패", exact=True).wait_for()
    assert reply.input_value() == "내 댓글 초안"
    send.click()
    reporter.get_by_text("댓글 1개", exact=True).wait_for()
    reply.fill("다른 초안")
    click_text("댓글 수정")
    reporter.get_by_label("수정할 댓글").fill("바뀐 댓글")
    click_text("댓글 저장")
    reporter.get_by_text("바뀐 댓글", exact=True).wait_for()
    click_text("댓글 삭제")
    click_text("취소")
    reporter.get_by_text("바뀐 댓글", exact=True).wait_for()
    click_text("댓글 삭제")
    click_text("댓글 삭제 확정")
    reporter.get_by_text("댓글 0개", exact=True).wait_for()
    assert reply.input_value() == "다른 초안"
    print("PASS comment retry, edit, cancel and delete with unsent text preserved")
    click_text("게시물 수정")
    field = reporter.get_by_placeholder("무슨 생각을 하고 계신가요?")
    assert field.input_value() == "모바일 사진 피드 확인"
    field.fill("수정 내용 유지 확인")
    with reporter.expect_file_chooser() as picker:
        click_text("사진 교체")
    picker.value.set_files(root / "frontend" / "assets" / "favicon.png")
    reporter.get_by_label("선택한 게시물 사진").wait_for()
    reporter.route("**/api/posts/*", lambda route: route.fulfill(
        status=503, json={"error": "일시적인 저장 실패"}), times=1)
    click_text("수정 저장")
    reporter.get_by_text("일시적인 저장 실패", exact=True).wait_for()
    assert field.input_value() == "수정 내용 유지 확인"
    with reporter.expect_response(lambda r: "/api/upload/post/" in r.url and r.request.method == "GET"
                                  and r.url != photo.value.url) as replaced:
        click_text("수정 저장")
    assert replaced.value.status == 200
    reporter.get_by_text("수정 내용 유지 확인", exact=True).filter(visible=True).first.wait_for()
    headers = {"authorization": "Bearer " + reporter.evaluate("localStorage.getItem('token')")}
    assert reporter.context.request.get(photo.value.url, headers=headers).status == 404
    assert reporter.context.request.get(replaced.value.url).status == 404
    click_text("게시물 삭제")
    click_text("삭제 취소")
    assert reporter.context.request.get(replaced.value.url, headers=headers).status == 200
    click_text("게시물 삭제")
    click_text("영구 삭제")
    reporter.get_by_text("글쓰기", exact=True).filter(visible=True).first.wait_for()
    assert reporter.context.request.get(replaced.value.url, headers=headers).status == 404
    print("PASS editor preserves failed draft, replaces photo, keeps visibility and confirms deletion")



def exercise_reports(browser, api, serve, person, admin_password, market, fixture):
    origin = api + "/app.html"
    def session(action, payload):
        context = browser.new_context(viewport={"width": 375, "height": 812}, service_workers="block")
        response = context.request.post(api + "/api/auth/" + action, data=payload)
        assert response.ok
        page = context.new_page()
        page.set_default_timeout(20000)
        page.route_web_socket("**/*", lambda ws: None)
        page.route("**/*", serve)
        page.goto(origin)
        page.evaluate("""({token, user}) => {
          localStorage.setItem('token', token);
          localStorage.setItem('user', JSON.stringify(user));
        }""", response.json())
        return page

    reporter = session("register", {"email": "report@example.test", "username": "reporter",
                                    "password": secrets.token_hex(12)})
    reviewer = session("login", {"email": "moderator@example.test", "password": admin_password})
    try:
        for decision, title, reason in [
            ("반려", "신고 검토 완료 · 반려", "출처를 추가해 주세요"),
            ("승인", "신고 처리 완료 · 비공개 전환", "잘못된 기록을 확인했어요"),
        ]:
            reporter.goto(origin + "?person=" + person + "&tab=claim")
            reporter.get_by_placeholder("정정·비공개 요청 사유").fill("자료 재확인 요청")
            reporter.get_by_text("신고 접수", exact=True).click()
            reporter.get_by_text("검토를 요청했어요.", exact=True).wait_for()
            reviewer.goto(origin + "?target=people")
            reviewer.get_by_text("심사", exact=True).click()
            reviewer.get_by_placeholder("신청자에게 전달할 심사 사유").fill(reason)
            with reviewer.expect_response(lambda response: "/moderate/" in response.url and response.request.method == "POST") as sent:
                reviewer.get_by_text(decision, exact=True).click()
            assert sent.value.status == 200
            reporter.goto(origin + "?target=notifications")
            reporter.get_by_text(title, exact=True).wait_for()
            reporter.get_by_text(reason, exact=False).wait_for()
            print("PASS report decision in separate reviewer and reporter screens", decision, flush=True)
        exercise_market(reviewer, reporter, api, origin + "?person=" + market, fixture)
        # Stop page polling before checking the isolated ledger.
        for page in (reporter, reviewer):
            page.goto("about:blank")
        fixture.stdin.write("audit\n")
        fixture.stdin.flush()
        for line in fixture.stdout:
            if line.strip() == 'AUDIT OK':
                break
            if 'AssertionError' in line or 'browser-fixture.cjs:' in line or 'SQLITE_' in line:
                print(line.strip()[:160], flush=True)
        else:
            raise AssertionError("fixture stopped before completing ledger audit")
        print("PASS ledger, fees, balances and share conservation")
        exercise_photo(reporter, origin)
    finally:
        for page in (reporter, reviewer):
            page.unroute_all(behavior="wait")
        reporter.context.close()
        reviewer.context.close()


def exercise_market(seller, buyer, api, url, fixture):
    def click(page, label):
        page.get_by_text(label, exact=True).filter(visible=True).first.click()

    def balance(page):
        token = page.evaluate("localStorage.getItem('token')")
        response = page.context.request.get(api + "/api/wallet/balance", headers={"Authorization": "Bearer " + token})
        assert response.status == 200, (response.status, response.json().get("error", "")[:130])
        wallet = response.json()
        return wallet["availableBalance"], wallet["reservedBalance"], wallet["totalBalance"]

    seller.goto(url)
    click(seller, "최초 발행")
    seller.get_by_label("수량 · 주").fill("3")
    click(seller, "최초 발행 주문")
    seller.get_by_text("발행 신청 3주 · 체결 0주 · 대기 3주", exact=True).wait_for()
    assert balance(seller) == (9700, 300, 10000)
    fixture.stdin.write("open\n")
    fixture.stdin.flush()
    assert any(line.strip() == 'MARKET OPEN' for line in fixture.stdout)
    seller.reload()
    seller.get_by_text("판매 가능 3주", exact=False).wait_for()
    assert balance(seller) == (9700, 0, 9700)
    click(seller, "매도")
    seller.get_by_label("지정가 · PO").fill("80")
    seller.get_by_label("수량 · 주").fill("1")
    click(seller, "매도 주문")
    seller.get_by_text("매도 1주 · 체결 0주 · 대기 1주", exact=True).wait_for()
    buyer.goto(url)
    buyer.get_by_label("지정가 · PO").fill("90")
    buyer.get_by_label("수량 · 주").fill("2")
    click(buyer, "더 저렴한 80 PO 물량 확인")
    click(buyer, "매수 주문")
    buyer.get_by_text("매수 2주 · 체결 1주 · 대기 1주", exact=True).wait_for()
    assert balance(buyer) == (9830, 90, 9920)
    market_id = url.split("?person=")[1]
    cancel_calls = []

    def drop_cancel_reply(route):
        if route.request.method != "POST":
            return route.fallback()
        cancel_calls.append(route.request.method)
        if len(cancel_calls) == 1:
            return route.fulfill(status=503, json={"error": "전송 실패"}, headers={"access-control-allow-origin": "*"})
        result = route.fetch(url=api + urlsplit(route.request.url).path)
        assert result.status == 200 and "예약금 90 PO를 돌려드렸어요." in result.json()["message"]
        route.fulfill(status=503, json={"error": "응답 유실"}, headers={"access-control-allow-origin": "*"})

    buyer.route("**/api/virtual/people/*/cancel", drop_cancel_reply)
    for attempt in range(2):
        with buyer.expect_response(lambda r: urlsplit(r.url).path.endswith("/" + market_id) and
                                   r.request.method == "GET" and r.status == 200):
            click(buyer, "주문 취소")
        buyer.get_by_text("취소 요청 결과를 확인해 주세요.", exact=False).wait_for()
        button = buyer.get_by_role("button", name="주문 취소", exact=True)
        button.wait_for(state="hidden" if attempt else "visible")
        if not attempt:
            assert balance(buyer) == (9830, 90, 9920)
        assert len(cancel_calls) == attempt + 1
    print("PASS lost cancellation reply refreshes without repeating the refund", flush=True)
    assert balance(buyer) == (9920, 0, 9920)
    assert balance(seller) == (9778, 0, 9778)
    seller.reload()
    seller.get_by_text("판매 가능 2주", exact=False).wait_for()
    print("PASS initial sale, secondary partial fill, price improvement, cancellation and settlement", flush=True)


if __name__ == "__main__":
    admin_password = secrets.token_hex(24)
    child = subprocess.Popen(["node", "scripts/browser-fixture.cjs"], cwd=root / "backend",
                             stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                             env={**os.environ, "HIPO_FIXTURE_REVIEWER_PASSWORD": admin_password},
                             text=True, encoding="utf-8", creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    try:
        market = None
        for line in child.stdout:
            if line.startswith("MARKET "):
                market = line.split()[1]
            elif line.startswith("READY "):
                _, port, person = line.split()
                break
        else:
            raise RuntimeError("Disposable browser server failed to start")
        assert market, "Missing market fixture"
        print("PASS disposable market and server ready", flush=True)
        with sync_playwright() as pw:
            browser = pw.chromium.launch(headless=True)
            exercise(browser, "http://127.0.0.1:" + port, person, admin_password, market, child)
            browser.close()
    finally:
        child.terminate()
        child.wait(timeout=10)
