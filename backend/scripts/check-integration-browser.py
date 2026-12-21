import asyncio
import json
import os
from pathlib import Path
from playwright.async_api import async_playwright

ROOT = Path(__file__).resolve().parents[2]
OUTPUT = ROOT / 'output' / os.environ.get('HIPO_REVIEW_OUTPUT', 'integration-completion')
API = 'http://127.0.0.1:5661'
WEB = 'http://127.0.0.1:5662'

async def main():
    OUTPUT.mkdir(parents=True, exist_ok=True)
    fixture = json.loads((ROOT / 'tmp' / 'integration-session.json').read_text(encoding='utf-8'))
    results, errors = [], []
    async with async_playwright() as p:
        browser = await p.chromium.launch(headless=True)
        context = await browser.new_context(viewport={'width': 1365, 'height': 1000}, locale='ko-KR')
        async def local_api(route):
            # The production host is never contacted, even for authentication.
            original = route.request.url
            url = API + '/' + original.split('/', 3)[3]
            response = await context.request.fetch(url, method=route.request.method, headers={k: v for k, v in route.request.headers.items() if k.lower() not in ('host', 'content-length')}, data=route.request.post_data)
            await route.fulfill(response=response)
        await context.route('https://hipo-backend.fly.dev/**', local_api)
        await context.route('http://127.0.0.1:5657/**', local_api)
        await context.route('https://js.tosspayments.com/v1/payment', lambda route: route.fulfill(content_type='application/javascript', body="window.TossPayments=()=>({requestPayment:async(method,o)=>{const u=new URL(o.successUrl);u.searchParams.set('orderId',o.orderId);u.searchParams.set('amount',o.amount);u.searchParams.set('paymentKey','browser-'+o.orderId);location.assign(u.href);}});"))
        page = await context.new_page()
        await context.add_init_script("window.__initialAuthHash = location.hash.startsWith('#auth_token=')")
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.on('requestfailed', lambda req: print('FAILED', req.url.split('?')[0].split('#')[0], req.failure))
        async def dialog_handler(dialog):
            print('DIALOG', dialog.message)
            await dialog.accept()
        page.on('dialog', dialog_handler)
        # Browser enters the actual OAuth callback and stores the API-issued token
        # on the frontend origin; only the Google provider is replaced in the fixture.
        await page.goto(API + '/api/auth/google', wait_until='domcontentloaded')
        await page.wait_for_url(WEB + '/**', timeout=30000)
        try:
            await page.wait_for_function("localStorage.getItem('token') !== null", timeout=30000)
        except Exception:
            print('PAGE ERRORS', errors)
            print('INITIAL TOKEN', await page.evaluate('window.__initialAuthHash'))
            print('BODY', (await page.locator('body').inner_text())[:1200])
            await page.screenshot(path=str(OUTPUT / 'browser-failure.png'))
            raise
        token = await page.evaluate("localStorage.getItem('token')")
        response = await context.request.get(API + '/api/auth/me', headers={'Authorization': 'Bearer ' + token})
        assert response.status == 200
        assert (await response.json())['user']['role'] == 'admin'
        await page.wait_for_function("!location.hash.includes('auth_token')")
        results.append('OAuth callback establishes a valid frontend session and removes token from URL')
        await page.screenshot(path=str(OUTPUT / 'signed-in.png'), full_page=True)
        headers = {'Authorization': 'Bearer ' + token}
        created = await context.request.post(API + '/api/payment/charge/request', headers=headers, data={'amount': 5000})
        order = await created.json()
        await page.goto(order['checkoutUrl'])
        await page.get_by_role('button', name='카드로 결제하기').click()
        await page.get_by_role('heading', name='충전 완료', exact=True).wait_for()
        balance = await (await context.request.get(API + '/api/payment/my-balance', headers=headers)).json()
        assert balance['balance'] == 5250
        await page.reload()
        duplicate = await (await context.request.get(API + '/api/payment/my-balance', headers=headers)).json()
        assert duplicate['balance'] == 5250
        results.append('Hosted payment callback credits 5,250 KRW once for a 5,000 KRW fixture payment')
        await page.screenshot(path=str(OUTPUT / 'payment-complete.png'), full_page=True)
        await page.get_by_role('link', name='HIPO로 돌아가기').click()
        await page.wait_for_timeout(1500)
        # Navigation through the actual application menu.
        await page.get_by_text('메뉴', exact=True).last.click()
        await page.get_by_text('관리자 대시보드', exact=True).click()
        for endpoint in ['/admin/dashboard', '/admin/ipo/pending', '/admin/anomaly-alerts']:
            checked = await context.request.get(API + '/api' + endpoint, headers=headers)
            assert checked.status == 200, endpoint
        results.append('Administrator dashboard, IPO queue and anomaly feeds return real API records')
        await page.get_by_text('환전 지급 관리 →', exact=True).click()
        await page.get_by_text('승인', exact=True).click()
        await page.get_by_placeholder('은행 이체 확인 번호 (필수)').fill('BROWSER-RECEIPT-001')
        await page.get_by_text('실제 은행 지급 확인', exact=True).click()
        await page.get_by_text('IntegrationAdmin · 지급 확인 완료', exact=True).wait_for()
        results.append('Admin approves withdrawal and records bank receipt through the real UI')
        await page.screenshot(path=str(OUTPUT / 'withdrawal-complete.png'), full_page=True)
        if os.environ.get('REVIEW_AUTOMATIC_PAYOUT') == '1':
            created = await context.request.post(API + '/api/wallet/po/convert', headers=headers, data={
                'amount': 10000, 'bankName': '국민은행', 'accountNumber': '123456789', 'accountHolder': '테스트'})
            assert created.status == 201, await created.text()
            withdrawal_id = (await created.json())['withdrawal']['id']
            await page.get_by_text('새로고침', exact=True).click()
            await page.get_by_text('승인', exact=True).click()
            await page.get_by_label('은행 코드', exact=True).fill('004')
            await page.get_by_label('수취인 전화번호', exact=True).fill('01012345678')
            await page.get_by_text('자동 지급 수취인 등록', exact=True).click()
            await page.get_by_text('수취인 인증: APPROVAL_REQUIRED', exact=True).wait_for()
            await page.get_by_text('수취인 인증 상태 확인', exact=True).click()
            await page.get_by_text('수취인 인증: APPROVED', exact=True).wait_for()
            await page.screenshot(path=str(OUTPUT / 'automatic-payout-ready.png'), full_page=True)
            await page.get_by_text('자동 은행 지급 요청', exact=True).click()
            await page.get_by_text('자동 지급: REQUESTED', exact=True).wait_for()
            await page.get_by_text('은행 지급 결과 조회', exact=True).click()
            await page.get_by_text('자동 지급: COMPLETED', exact=True).wait_for()
            data = await (await context.request.get(API + '/api/wallet/withdrawals', headers=headers)).json()
            final = next(item for item in data['withdrawals'] if item['id'] == withdrawal_id)
            assert final['status'] == 'COMPLETED'
            assert final['bankInfo']['payoutReference'].startswith('p-')
            results.append('Automatic payout UI enrolls recipient, checks identity status, submits and reconciles provider result')
            await page.screenshot(path=str(OUTPUT / 'automatic-payout-complete.png'), full_page=True)
        assert not errors, errors
        (OUTPUT / 'browser-check.json').write_text(json.dumps({'passed': len(results), 'checks': results, 'pageErrors': errors, 'providers': 'simulated; no real payments, bank transfers or Google credentials used'}, ensure_ascii=False, indent=2), encoding='utf-8')
        print(json.dumps({'passed': len(results), 'pageErrors': errors}, ensure_ascii=False))
        await browser.close()

asyncio.run(main())
