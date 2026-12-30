"""Verify exported directory interactions without production traffic."""
from pathlib import Path
from urllib.parse import parse_qs, urlsplit
from playwright.sync_api import sync_playwright

dist = Path(__file__).resolve().parents[1] / 'dist'
origin = 'https://hipo.test'


def exercise(browser):
    page = browser.new_page(viewport={'width': 320, 'height': 568}, service_workers='block')
    page.set_default_timeout(9000)
    errors, reads, writes, delayed = [], [], [], []
    page.on('pageerror', lambda e: errors.append(str(e)))

    def serve(route):
        request = route.request
        url = urlsplit(request.url)
        if url.hostname == 'hipo.test':
            name = 'index.html' if url.path in ('/', '/write') else url.path.lstrip('/')
            file = (dist / name).resolve()
            if dist in file.parents and file.is_file():
                return route.fulfill(path=file)
        if request.method != 'GET':
            writes.append(url.path)
            return route.abort()
        query = parse_qs(url.query)
        term = query.get('q', [''])[0]
        if url.path == '/api/virtual/people/':
            offset = int(query.get('offset', ['0'])[0])
            reads.append((term, offset))
            if term == '느린검색':
                delayed.append(route)
                return
            if offset == 100 and reads.count((term, offset)) == 1:
                return route.abort('internetdisconnected')
            total = 101 if term == '가수' else 0
            rows = [dict(id=str(i), name=f'인물 {i + 1}', job='가수')
                    for i in range(offset, min(offset + 100, total))]
            data = dict(pages=rows, total=total)
        elif url.path.endswith('/ticker/list'):
            if term == '실패':
                return route.abort('internetdisconnected')
            data = dict(items=[], more=False)
        elif url.path.endswith('/pulse'):
            data = dict(pages=[], records=[])
        else:
            return route.abort()
        route.fulfill(json=data, headers={'Access-Control-Allow-Origin': '*'})

    page.route('**/*', serve)
    page.goto(origin + '/?q=가수')
    pager = page.locator('.directory-pages')
    pager.get_by_text('다음').click()
    page.locator('#results').get_by_text('다시 시도').click()
    page.get_by_text('인물 101', exact=True).wait_for()
    assert pager.get_by_text('2 / 2쪽', exact=True).count() == 1
    assert pager.get_by_text('다음').is_disabled()
    assert page.locator('#resultTitle').inner_text() == '인물 101명'
    assert reads[-2:] == [('가수', 100)] * 2, reads
    assert parse_qs(urlsplit(page.url).query)['page'] == ['2']
    assert page.evaluate("document.activeElement.id") == 'resultTitle'
    page.reload()
    page.get_by_text('인물 101', exact=True).wait_for()
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    pager.get_by_text('이전').click()
    page.get_by_text('인물 1', exact=True).wait_for()
    assert 'page=' not in page.url
    print('PASS retry, refresh, focus and previous page on a 320px screen')
    search = page.get_by_role('searchbox')
    with page.expect_request(lambda req: req.url.startswith('https://hipo-backend.fly.dev/api/virtual/people/?')):
        search.fill('느린검색')
        search.press('Enter')
    search.fill('실패')
    search.press('Enter')
    page.get_by_text('시세 다시 불러오기').wait_for()
    page.get_by_text('일치하는 인물이 없어요').wait_for()
    with page.expect_request_finished(lambda req: req.url == delayed[0].request.url):
        delayed[0].fulfill(json=dict(pages=[dict(name='이전 결과', id='old', job='')], total=1),
                           headers={'Access-Control-Allow-Origin': '*'})
    page.evaluate('() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))')
    assert page.get_by_text('일치하는 인물이 없어요').is_visible()
    assert not page.get_by_text('이전 결과').count()
    page.evaluate("""() => {
      const records = document.getElementById('records');
      const link = document.createElement('a');
      link.dataset.find = '기록만검색';
      records.append(link);
    }""")
    search.fill('기록만검색')
    search.press('Enter')
    page.get_by_text('관련 기록 1건 보기').click()
    assert urlsplit(page.url).fragment == 'records'
    print('PASS slower responses cannot replace current results and record-only searches link to records')
    page.goto(origin + '/write?name=Draft')
    page.evaluate("sessionStorage.setItem('hipo.draft.guest.new.Draft','{')")
    page.reload()
    page.locator('input[name=job]').fill('작가')
    page.evaluate("""() => { Storage.prototype.setItem = () => { throw new Error('quota'); }; }""")
    page.locator('textarea[name=bio]').fill('저장 공간 부족')
    page.locator('#account').click()
    page.get_by_text('초안을 저장할 수 없어', exact=False).wait_for()
    assert page.locator('textarea[name=bio]').input_value() == '저장 공간 부족'
    assert not writes and not errors, (writes, errors)
    print('PASS quote outage, corrupt draft and storage failure preserve input')
    page.close()


if __name__ == '__main__':
    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=True)
        exercise(browser)
        browser.close()
