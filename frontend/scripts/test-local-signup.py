"""Exercise the exported app and Express API together against a disposable SQLite database."""
from pathlib import Path
from subprocess import Popen, PIPE, STDOUT
import subprocess
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[2]
dist = root / "frontend" / "dist"
origin = "https://hipo.test"


def exercise(browser, api, person):
    context = browser.new_context(viewport={"width": 375, "height": 812}, service_workers="block")
    page = context.new_page()
    page.set_default_timeout(15000)
    connections = []
    page.route_web_socket("**/*", lambda ws: connections.append(urlsplit(ws.url).path))
    errors, writes = [], []
    fail_after_claim = False
    watch_requests = []
    wallet_reads, preference_reads, preference_writes = [], [], []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("dialog", lambda d: (errors.append(d.message), d.dismiss()))
    profile = origin + "/person/" + person
    endpoint = "/api/virtual/people/" + person

    def serve(route):
        nonlocal fail_after_claim
        req = route.request
        url = urlsplit(req.url)
        if url.hostname == "hipo.test":
            name = url.path.lstrip("/")
            if name.startswith("person/") or name == "write":
                name = "index.html"
            if name == "app":
                name = "app.html"
            file = (dist / name).resolve()
            if dist in file.parents and file.is_file():
                return route.fulfill(path=file)
        if url.path.startswith("/api/"):
            if url.path == "/api/wallet/transactions" and req.method == "GET":
                wallet_reads.append(req.method)
                if len(wallet_reads) == 1:
                    return route.abort("internetdisconnected")
            if url.path == "/api/users/notification-settings":
                if req.method == "GET":
                    preference_reads.append(req.method)
                    if len(preference_reads) == 1:
                        return route.abort("internetdisconnected")
                if req.method == "PUT":
                    preference_writes.append(req.post_data_json)
                    if len(preference_writes) == 1:
                        return route.abort("internetdisconnected")
            if url.path.startswith("/api/watchlist") and req.method == "GET":
                watch_requests.append(url.path)
                if len(watch_requests) == 1:
                    return route.abort("internetdisconnected")
            if fail_after_claim and req.method == "GET" and url.path == endpoint + "/canonical":
                fail_after_claim = False
                return route.abort("internetdisconnected")
            result = route.fetch(url=api + url.path + ("?" + url.query if url.query else ""),
                                 max_redirects=0, timeout=12000)
            if req.method == "POST" and url.path in (endpoint + "/fans", endpoint + "/review", "/api/auth/register"):
                writes.append((url.path, result.status))
                if url.path == endpoint + "/review" and result.status == 200:
                    fail_after_claim = True
            return route.fulfill(response=result)
        route.abort()

    page.route("**/*", serve)
    text = lambda s: page.get_by_text(s, exact=True).filter(visible=True).first
    try:
        page.goto(profile)
        text("관심 등록").click()
        text("새 계정 만들기").click()
        email = page.get_by_placeholder("name@example.com").filter(visible=True)
        email.fill("browser@example.com")
        for link in ("이용약관 보기", "개인정보 처리방침 보기"):
            text(link).click()
            page.get_by_text("최종 업데이트", exact=False).filter(visible=True).first.wait_for()
            page.locator('[aria-label*="back" i]:visible, [aria-label*="뒤로"]:visible, [aria-label*="Register"]:visible').first.click()
            assert email.input_value() == "browser@example.com"
        print("PASS terms and privacy links preserve form", flush=True)
        for label, value in [("3~20자로 입력", "browserTest"),
                             ("6자 이상 입력", "Fixture-pass-8"), ("한 번 더 입력", "Fixture-pass-8")]:
            page.get_by_placeholder(label, exact=True).filter(visible=True).fill(value)
        page.get_by_text("이용약관과 개인정보 처리방침에 동의해요").click()
        assert not connections
        text("10,000 PO 받고 시작하기").click()
        text("참여 확인").wait_for()
        assert "/socket.io/" in connections, connections
        assert writes == [("/api/auth/register", 201)], writes
        text("참여 확인").click()
        text("관심 해제").wait_for()
        assert writes == [("/api/auth/register", 201), (endpoint + "/fans", 200)], writes
        page.goto(profile)
        text("관심 해제").wait_for()
        print("PASS signup and single persisted interest", flush=True)

        # Expire the local browser session while the person page is open.
        page.evaluate("localStorage.setItem('token', 'expired-fixture')")
        text("공식 참여 요청").click()
        page.get_by_placeholder("비밀번호 입력").wait_for()
        assert page.evaluate("localStorage.getItem('token')") is None
        page.get_by_role("button", name="로그인 취소").click()
        page.wait_for_url(profile)
        text("관심 등록").wait_for()
        assert page.evaluate("sessionStorage.getItem('hipo.resume')") is None
        print("PASS expired session and login cancellation", flush=True)
        page.goto(origin + "/write?name=A+%26+B")
        page.locator('#fields input[name=job]').fill("작가")
        page.locator('#fields textarea[name=bio]').fill("초안\n  ")
        page.goto(origin + "/write?name=Other")
        assert page.locator('#fields input[name=name]').input_value() == "Other"
        assert page.locator('#fields input[name=job]').input_value() == ""
        page.locator('#fields input[name=job]').fill("배우")
        page.goto(origin + "/write?name=A+%26+B")
        page.locator('#account').click()
        page.get_by_placeholder("name@example.com").fill("browser@example.com")
        page.get_by_placeholder("비밀번호 입력").fill("Fixture-pass-8")
        text("로그인").click()
        page.wait_for_url(origin + "/write?name=A+%26+B")
        assert page.locator('#fields input[name=name]').input_value() == "A & B"
        assert page.locator('#fields input[name=job]').input_value() == "작가"
        assert page.locator('#fields textarea[name=bio]').input_value() == "초안\n  "
        assert not any(path.endswith('/review') for path, _ in writes)
        print("PASS isolated author drafts survive login without a review request", flush=True)
        page.locator('#fields textarea[name=bio]').fill('account-only draft')
        second = page.request.post(api+'/api/auth/register', data={
            'username':'qaAlternate', 'email':'second@example.test','password':'Fixture-pass-9'})
        assert second.status == 201
        previous = page.evaluate("() => [localStorage.getItem('token'),localStorage.getItem('user')]")
        page.evaluate("""data => {
          localStorage.setItem('token',data.token);
          localStorage.setItem('user',JSON.stringify(data.user));
        }""",second.json())
        page.reload()
        assert page.locator('#fields textarea[name=bio]').input_value() == ''
        page.locator('#fields textarea[name=bio]').fill('second account draft')
        page.evaluate("""data => {
          localStorage.setItem('token',data[0]);
          localStorage.setItem('user',data[1]);
        }""",previous)
        page.reload()
        assert page.locator('#fields textarea[name=bio]').input_value() == 'account-only draft'
        print("PASS switching accounts isolates drafts on the same author page", flush=True)
        page.goto(origin + '/records/jimin.html#contribute')
        text('소개 수정').click()
        intro = page.locator('#wikiMount textarea[name=text]')
        intro.fill('first member edit')
        page.evaluate("""data => {
          localStorage.setItem('token',data.token);
          localStorage.setItem('user',JSON.stringify(data.user));
        }""",second.json())
        page.reload()
        text('소개 수정').click()
        assert intro.input_value() != 'first member edit'
        intro.fill('second member edit')
        page.evaluate("""data => {
          localStorage.setItem('token',data[0]);
          localStorage.setItem('user',data[1]);
        }""",previous)
        page.reload()
        assert intro.input_value() == 'first member edit'
        print('PASS wiki drafts isolated across account changes', flush=True)
        page.goto(origin + "/app")
        text("메뉴").click()
        other = page.context.new_page()
        other.set_default_timeout(12000)
        other.route_web_socket("**/*", lambda ws: None)
        other.route("**/*", serve)
        try:
            other.goto(origin + "/app")
            other.get_by_text("메뉴", exact=True).click()
            other.get_by_text("browser@example.com", exact=True).wait_for()
            text("로그아웃").click()
            other.get_by_text("이미 계정이 있어요", exact=True).first.wait_for()
            assert not other.get_by_text("browser@example.com", exact=True).count()
            assert other.evaluate("!localStorage.getItem('token') && !localStorage.getItem('user')")
            print("PASS signout clears the other open account menu", flush=True)
        finally:
            other.close()
        text("이미 계정이 있어요").wait_for()
        page.goto(profile)
        text("관심 등록").click()
        page.get_by_placeholder("name@example.com").fill("browser@example.com")
        page.get_by_placeholder("비밀번호 입력").fill("Fixture-pass-8")
        text("로그인").click()
        text("관심 해제").wait_for()
        assert not text("참여 확인").count()
        assert [status for path, status in writes if path.endswith("/fans") and status == 200] == [200]
        assert not errors, errors
        print("PASS repeat login preserves interest without resubmission")
        page.set_viewport_size({"width": 320, "height": 568})
        page.goto(origin + "/app")
        text("메뉴").click()
        text("내역과 예약금 보기").click()
        text("지갑 다시 불러오기").wait_for()
        assert not text("모의 거래용 PO").count()
        text("지갑 다시 불러오기").click()
        text("모의 거래용 PO").wait_for()
        assert wallet_reads == ["GET", "GET"], wallet_reads
        print("PASS wallet failure, retry and one history request per attempt", flush=True)
        text("테스트 원장 19").wait_for()
        text("전체보기").click()
        text("PO 전체 내역").wait_for()
        text("신규 가입 가상 PO").wait_for()
        text("테스트 원장 19").wait_for()
        text("이전 내역 더 보기").click()
        text("테스트 원장 0").wait_for()
        assert len(wallet_reads) == 4
        print("PASS PO ledger retains wallet entries and loads earlier entries", flush=True)
        page.goto(origin + "/app")
        text("메뉴").click()
        text("알림 설정").click()
        text("다시 불러오기").wait_for()
        assert not text("설정 저장").count()
        text("다시 불러오기").click()
        switch = page.locator('input[type=checkbox][aria-label="소셜 알림"]').first
        switch.wait_for()
        assert switch.is_checked()
        switch.click()
        text("설정 저장").click()
        text("다시 저장").wait_for()
        bounds = page.get_by_role("button", name="다시 저장", exact=True).bounding_box()
        assert 0 <= bounds["y"] and bounds["y"] + bounds["height"] <= 568, bounds
        assert not switch.is_checked()
        text("다시 저장").click()
        text("알림 설정을 저장했어요.").wait_for()
        owner_id = page.evaluate("JSON.parse(localStorage.getItem('user')).id")
        assert preference_writes == [{"settings": {"social": False}, "accountId": owner_id}] * 2, preference_writes
        page.reload()
        text("메뉴").click()
        text("알림 설정").click()
        switch.wait_for()
        assert not switch.is_checked()
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        print("PASS 320px notification load, failed save, retry and persistence", flush=True)
        # Simulate an account switch after opening this form but before the API reads its token.
        alternate = second.json()
        def other_settings():
            response = page.request.get(api + "/api/users/notification-settings",
                                        headers={"Authorization": "Bearer " + alternate["token"]})
            assert response.status == 200
            return response.json()["settings"]
        before_switch = other_settings()
        trade = page.locator('input[type=checkbox][aria-label="거래 알림"]').first
        assert trade.is_checked() == before_switch["trading"]
        trade.click()
        original_token = page.evaluate("localStorage.getItem('token')")
        try:
            page.evaluate("value => localStorage.setItem('token', value)", alternate["token"])
            text("설정 저장").click()
            text("로그인 계정이 바뀌었어요. 현재 계정에서 알림 설정을 다시 열어주세요.").wait_for()
            assert not switch.count() and not text("설정 저장").count()
            assert other_settings() == before_switch
        finally:
            page.evaluate("value => localStorage.setItem('token', value)", original_token)
        print("PASS stale notification draft cleared and alternate account unchanged", flush=True)
        page.set_viewport_size({"width": 375, "height": 812})
        page.goto(origin + "/app")
        text("메뉴").click()
        text("관심목록").click()
        retry = text("관심종목을 불러오지 못했어요. 다시 시도")
        retry.wait_for()
        assert not text("관심종목이 없습니다").count()
        retry.click()
        text("관심종목이 없습니다").wait_for()
        assert watch_requests == ["/api/watchlist", "/api/watchlist"], watch_requests
        assert not text("기타").count()
        print("PASS watchlist retry distinguishes offline from empty and skips market-wide counts", flush=True)
        page.goto(origin + "/app?target=notifications")
        text("읽지 않은 알림 21개").wait_for()
        assert not text("테스트 알림 0").count()
        text("이전 알림 더 보기").click()
        text("테스트 알림 0").click()
        text("읽지 않은 알림 20개").wait_for()
        # A delayed bulk action must never apply to the new session.
        page.evaluate("value => localStorage.setItem('token', value)", alternate["token"])
        try:
            text("모두 읽음").click()
            page.get_by_text("로그인 계정이 변경됐어요.", exact=False).first.wait_for()
            assert not text("테스트 알림 0").count()
            assert not text("모두 읽음").count()
        finally:
            page.evaluate("value => localStorage.setItem('token', value)", original_token)
        page.reload()
        text("읽지 않은 알림 20개").wait_for()
        print("PASS stale read-all blocked and previous inbox cleared", flush=True)
        text("모두 읽음").click()
        text("모두 읽음").wait_for(state="hidden")
        page.reload()
        text("테스트 알림 20").wait_for()
        assert not text("모두 읽음").count()
        print("PASS older notification, total unread count and read-all persist")
        page.goto(origin + "/app?person=" + person + "&tab=claim")
        text("본인 인증 신청").click()
        text("다시 불러오기").click()
        text("본인 인증 심사 중").wait_for()
        code = page.get_by_text("HIPO-", exact=False).filter(visible=True).last.inner_text()
        page.reload()
        text("본인 인증 심사 중").wait_for()
        assert code.startswith("HIPO-") and text(code).count() == 1
        assert not text("본인 인증 신청").count()
        assert [status for path, status in writes if path.endswith("/review")] == [200]
        print("PASS disconnected after claim, retry and reload without submitting twice")
        # Simulate the provider redirect using only a disposable local session.
        page.evaluate("""() => {
          const token = localStorage.getItem('token');
          localStorage.clear();
          history.replaceState({}, '', location.pathname + location.search + '#auth_token=' + encodeURIComponent(token));
        }""")
        page.reload()
        text("본인 인증 심사 중").wait_for()
        assert page.evaluate("!location.hash && Boolean(localStorage.getItem('token'))")
        assert not errors, errors
        page.evaluate("history.replaceState({}, '', location.pathname + location.search + '#auth_error=google_failed')")
        page.reload()
        text("본인 인증 심사 중").wait_for()
        assert errors == ["Google 로그인을 완료하지 못했어요. 다시 시도해주세요."], errors
        errors.clear()
        assert page.evaluate("!location.hash")
        print("PASS simulated Google return clears fragment and failed return preserves valid session")
        page.evaluate("localStorage.setItem('token', 'invalid-session')")
        page.reload()
        text("로그인하고 본인 인증 시작").wait_for()
        assert page.evaluate("localStorage.getItem('token')") is None
        assert not text(code).count()
        assert not errors, errors
        print("PASS rejected session on restart never restores private claim")
        def restricted(route):
            if route.request.method == "OPTIONS":
                return route.fallback()
            return route.fulfill(status=403, json={"code":"ACCOUNT_RESTRICTED"},
                                 headers={"Access-Control-Allow-Origin":"*"})
        page.route("**/api/auth/me", restricted)
        page.evaluate("""() => {
          localStorage.setItem('token', 'restricted-fixture');
          localStorage.setItem('user', JSON.stringify({id:'cached-account',username:'cached-account'}));
        }""")
        page.reload()
        text("로그인하고 본인 인증 시작").wait_for()
        assert page.evaluate("!localStorage.getItem('token') && !localStorage.getItem('user')")
        assert not text(code).count() and not errors, errors
        print("PASS account restriction clears offline profile and token")
    except Exception:
        print(errors, page.locator("body").inner_text()[:350])
        raise
    finally:
        context.close()


if __name__ == "__main__":
    process = Popen(["node", "scripts/browser-fixture.cjs"], cwd=root / "backend",
                    stdin=PIPE, stdout=PIPE, stderr=STDOUT, text=True, encoding="utf-8",
                    creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    try:
        for line in process.stdout:
            if line.startswith("READY "):
                _, port, person = line.split()
                break
        else:
            raise RuntimeError("Fixture startup failed: " + line)
        with sync_playwright() as pw:
            browser = pw.chromium.launch(headless=True)
            exercise(browser, "http://127.0.0.1:" + port, person)
            browser.close()
    finally:
        process.terminate()
        process.wait(timeout=10)
