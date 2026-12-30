"""Exercise the released multi-board application with all network access blocked.

Run python tools/verify-studio.py with Playwright and Chromium or Chrome.
The desktop profile and logged-in browser are not used.
"""
import csv
import io
import json
from hashlib import sha256
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[1]
PAGE = (ROOT / 'BoardWire-2.html').as_uri()
EDA = ROOT / 'evidence/fleet/eda'
CASES = {
    'change': [6, 4, 0, 0], 'initial': [10, 0, 0, 0], 'mixed': [8, 2, 0, 0],
    'locked': [6, 4, 0, 0], 'voltage': [8, 1, 1, 0], 'unknown': [7, 0, 3, 0],
    'missing': [9, 0, 0, 2], 'shared': [8, 0, 2, 0], 'common': [3, 2, 1, 0],
}


def require(value, label):
    if not value:
        raise AssertionError(label)


def file(name, body):
    return {'name': name, 'mimeType': 'application/octet-stream', 'buffer': body}


def test_studio(page):
    ui = page.locator

    def act(name, suffix=''):
        parent = 'dialog ' if ui('dialog[open]').count() else '#root '
        ui(parent + '[data-act="' + name + '"]' + suffix + ':visible').first.click()

    def nav(name):
        ui('nav [data-tab="' + name + '"]').click()

    def preset(key):
        ui('#preset').select_option(key)
        if ui('dialog [data-act="proceed"]').count():
            act('proceed')
        expect(ui('#preset')).to_have_value(key)

    def counts(values):
        expect(ui('.stat b')).to_have_text([str(v) for v in values])

    def download(key):
        with page.expect_download() as ticket:
            act(key)
        return ticket.value.path().read_bytes()

    def report():
        act('export')
        data = json.loads(download('report'))
        act('close')
        return data

    def workspace():
        act('export')
        payload = download('download-session')
        act('close')
        return payload

    for case, values in CASES.items():
        preset(case)
        counts(values)
    print('Nine scenarios and four counts per scenario')
    preset('change')
    loaded = report()
    require(loaded['plan']['cost'] == 4 and loaded['across']['status'] == 'blocked', 'current vs all')
    require(len(loaded['matrix']) == 4, 'board combinations')
    require(loaded['revisions']['radio'] == 'radio-b' and len(loaded['reference']) == 16, 'report reference')
    act('export')
    require(loaded['reference'].encode() in download('sheet-now'), 'matching sheet reference')
    act('close')
    act('cable', '[data-i="1"]')
    expect(ui('.detail')).to_contain_text('I2C_LINE_MISMATCH')
    act('lock', '[data-i="1"]')
    expect(ui('.planresult')).to_contain_text('锁定')
    act('undo')
    act('preview')
    expect(ui('dialog .traces svg')).to_have_count(2)
    act('accept')
    counts([10, 0, 0, 0])
    act('undo')
    counts(CASES['change'])
    ui('select[data-target="1"]').select_option('3')
    counts([8, 2, 0, 0])
    for _ in range(16):
        act('lock', '[data-i="0"]')
    for _ in range(16):
        act('undo')
    counts([8, 2, 0, 0])
    expect(ui('.edited')).to_be_visible()
    ui('#preset').select_option('initial')
    expect(ui('#dialog')).to_be_visible()
    act('close')
    counts([8, 2, 0, 0])
    print('Edit, lock, verified trial, full undo buffer and cancellation')

    preset('common')
    nav('versions')
    expect(ui('.version-table tbody tr')).to_have_count(2)
    act('common-preview')
    expect(ui('[data-act="accept"]')).to_be_disabled()
    ui('#other-choice').check()
    act('accept')
    counts([6, 0, 0, 0])
    require(all(r['before']['status'] == 'pass' for r in report()['matrix']), 'all variants')
    act('undo')
    nav('versions')
    act('compare', '[data-i="1"]')
    expect(ui('dialog')).to_contain_text('IO_MULTI_DRIVER')
    act('close')
    print('Alternative board names, tie confirmation and cross-revision trials')

    preset('unknown')
    nav('roles')
    act('model')
    prompt = ui('#prompt').input_value()
    require('HUB_TX' not in prompt and 'RADIO_TX' not in prompt, 'no net name in prompt')
    task = json.loads(prompt.splitlines()[-1])
    reply = {'batch':task['batch'], 'suggestions':[
        {'id':item['id'], 'role':item['hints'][0].lower()} for item in task['items']]}
    # Synthetic parsing test. Do not mix it with recorded model responses.
    ui('#reply').fill(json.dumps({**reply, 'batch':'stale'}))
    act('parse-reply')
    expect(ui('#dialog-alert')).not_to_be_empty()
    act('replay')
    require('stale' in ui('#reply').input_value(),'preserve typed reply')
    ui('#reply').fill('')
    act('replay')
    archived = (ROOT/'evidence/fleet/roles/studio/reply.txt').read_text(encoding='utf-8')
    require(ui('#reply').input_value()==archived, 'unaltered host reply')
    act('parse-reply')
    expect(ui('.unresolved')).to_have_count(3)
    nav('wires')
    counts([7,0,3,0])
    nav('roles')
    for i in range(3):
        ui('.unresolved [data-act="edit-role"]').first.click()
        act('role-take')
        expect(ui('.unresolved')).to_have_count(2 - i)
    nav('wires')
    counts([10, 0, 0, 0])
    print('Anonymous prompt, stale batch rejected, individual confirmation')

    before = workspace()
    nav('meter')
    template = download('csv')
    rows = list(csv.reader(io.StringIO(template.decode('utf-8-sig'))))
    require(len(rows) == 11, 'CSV length')
    for record in rows[1:]:
        record[4] = record[3]
    rows[3][4] = 'OPEN'
    stream = io.StringIO(newline='')
    csv.writer(stream).writerows(rows)
    ui('#reading').set_input_files(file('reading.csv',stream.getvalue().encode()))
    expect(ui('.metertable')).to_contain_text('断路')
    html = download('sheet').decode('utf-8')
    require('断路' in html and '<script' not in html and '通断记录' in html, 'physical mismatch on report')
    require(workspace() == before, 'measurements must not alter design')
    nav('wires')
    counts([10, 0, 0, 0])
    print('CSV missing continuity on paper-matched design remains a distinct result')

    preset('change')
    act('load')
    ui('#workspace').set_input_files(file('bad.json',b'{"schema":2,"schema":2}'))
    expect(ui('#dialog-alert')).to_contain_text('重复')
    act('close')
    counts(CASES['change'])
    act('load')
    ui('#workspace').set_input_files(file('preserved.json',before))
    expect(ui('#preset')).to_have_value('custom')
    counts([10, 0, 0, 0])
    require(workspace() == before, 'round-trip without retaining old CSV')
    nav('meter')
    expect(ui('#root')).to_contain_text('尚未导入记录')
    print('Strict JSON and workspace round trip')

    preset('initial')
    act('load')
    ui('#fresh').set_input_files(EDA / 'hub.enet')
    for ref in ['J1','J2']:
        ui('.parts label').filter(has_text=ref + ' ').first.locator('input').check()
    act('take-ports')
    for name, ref in [('radio','J3'),('sensor','J4')]:
        ui('#append').set_input_files(EDA / (name + '.enet'))
        ui('.parts label').filter(has_text=ref + ' ').first.locator('input').check()
        act('take-ports')
    act('close')
    counts([0,0,0,20])
    for a,b in [('0','2'),('1','3')]:
        act('boards')
        act('add-link')
        ui('#left').select_option(a)
        ui('#right').select_option(b)
        act('make-link', ':not([data-manual])')
        act('save-link')
        if ui('dialog[open]').count():
            raise AssertionError(ui('dialog').inner_text()[:430])
    counts([0,0,10,0])
    require(report()['plan']['status']=='blocked','must approve own net roles')
    print('Three custom .enet files, four ports, two cables, no invented roles')

    for width in [320,390,680,768,1024,1151,1440]:
        page.set_viewport_size({'width':width,'height':880})
        for key in ['wires','versions','roles','meter']:
            nav(key)
            require(page.evaluate('document.documentElement.scrollWidth <= innerWidth+1'), 'page overflow')
    print('Seven sizes and four screens')
    for key, target in [('unknown','roles'), ('common','versions'), ('change','wires'), ('bad','wires')]:
        page.goto('about:blank')
        page.goto(PAGE+'#'+key)
        expect(ui('#preset')).to_have_value(key if key!='bad' else 'change')
        expect(ui('nav [aria-current="page"]')).to_have_attribute('data-tab',target)
    print('Direct links and safe fallback')


def main():
    failed = []
    with sync_playwright() as p:
        channel = None if Path(p.chromium.executable_path).is_file() else 'chrome'
        with p.chromium.launch(channel=channel, headless=True, args=['--disable-background-networking','--disable-sync']) as browser:
            with browser.new_context(offline=True, service_workers='block', accept_downloads=True,
                                     viewport={'width':1350,'height':941}) as ctx:
                def guard(route):
                    if route.request.url.split('#')[0] == PAGE:
                        return route.continue_()
                    failed.append('Unexpected network request')
                    route.abort()
                ctx.route('**/*', guard)
                page = ctx.new_page()
                page.set_default_timeout(5000)
                page.on('pageerror',lambda _:failed.append('Browser script error'))
                page.on('popup',lambda _:failed.append('Unexpected popup'))
                page.goto(PAGE)
                test_studio(page)
    require(not failed, ', '.join(failed))
    print('BoardWire 2 offline UI passed',sha256((ROOT / 'BoardWire-2.html').read_bytes()).hexdigest())


if __name__=='__main__':
    main()
