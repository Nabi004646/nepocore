"""Regression checks for tool artwork, small-screen layouts and user-initiated results."""
import argparse
import hashlib
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urljoin, urlsplit

from playwright.sync_api import sync_playwright

PRIORITY = (
    'npr-cash-counter', 'robots-generator', 'ielts-reading', 'concrete-volume',
    'ielts-listening', 'period-calendar', 'swim-pace', 'solar-energy',
    'bs-ad-converter', 'simple-interest',
)


class Pictures(HTMLParser):
    def __init__(self):
        super().__init__()
        self.in_cover = False
        self.cover = ''
        self.cards = []

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        classes = attrs.get('class', '').split()
        if tag == 'figure' and 'tool-cover' in classes:
            self.in_cover = True
        if tag == 'img' and self.in_cover:
            self.cover = attrs['src']
        if tag == 'img' and 'tool-preview' in classes:
            self.cards.append(attrs['src'])

    def handle_endtag(self, tag):
        if tag == 'figure':
            self.in_cover = False


def check_artwork(root):
    directory = Pictures()
    directory.feed((root / 'tools/index.html').read_text())
    catalog = set(directory.cards)
    assert len(catalog) >= 227, f'Catalog only has {len(catalog)} individual pictures'
    digests = set()
    for source in catalog:
        file = root / urlsplit(urljoin('https://nepocore.com/', source)).path.lstrip('/')
        data = file.read_bytes()
        assert data, file
        digests.add(hashlib.sha256(data).digest())
    assert len(digests) == len(catalog), 'Two tools use the same image bytes'
    details = set()
    for tool in (root / 'tools').glob('*/index.html'):
        page = Pictures()
        page.feed(tool.read_text())
        if page.cover:
            details.add(page.cover)
    assert catalog == details, 'Card and detail artwork inventories differ'
    print(f'Unique catalog and detail pictures verified for {len(catalog)} tools', flush=True)



def check_sections(root):
    def files_in(section):
        return sorted((root / section).glob('*/index.html'))
    category_count=0
    for path in files_in('categories'):
        image = 'assets/tool-scenes/category-' + path.parent.name + '.png'
        assert image in path.read_text() and (root / image).is_file(), path
        category_count += 1
    assert category_count >= 25
    studios={'math':'', 'weekly':'weekly-practice-pack/', 'spelling':'spelling-worksheet-maker/',
             'wordsearch':'word-search-generator/', 'handwriting':'handwriting-practice-maker/'}
    for mode, folder in studios.items():
        path=root / 'worksheets' / folder / 'index.html'
        image='assets/tool-scenes/studio-'+mode+'.png'
        assert image in path.read_text() and (root / image).is_file(), path
    sizes=[p.stat().st_size for p in (root/'assets/tool-scenes').glob('*.png')]
    assert max(sizes)<48_000, 'Tool artwork exceeded the per-image budget'
    print(f'{category_count} category covers, {len(studios)} studio covers; artwork averages {sum(sizes)//len(sizes)} bytes, maximum {max(sizes)} bytes',flush=True)


def check_mobile_navigation(browser, origin):
    page=browser.new_page(viewport={'width':360,'height':780},has_touch=True,is_mobile=True,reduced_motion='reduce')
    page.route('https://www.googletagmanager.com/**',lambda route:route.abort())
    page.set_default_navigation_timeout(60000)
    page.set_default_timeout(7000)
    try:
        page.goto(origin+'/',wait_until='domcontentloaded')
        search=page.locator('[data-tool-search] input[name=q]')
        search.fill('swim')
        page.wait_for_function("document.querySelector('#catalog-grid').innerText.toLowerCase().includes('swim')")
        assert search.evaluate('el => el === document.activeElement'), 'Typing unexpectedly moved focus'
        search.press('Enter')
        page.wait_for_function("document.querySelector('#catalog-grid').getBoundingClientRect().top < innerHeight")
        page.goto(origin+'/worksheets/',wait_until='domcontentloaded')
        page.locator('#generate').click()
        page.wait_for_function("document.querySelector('#paper').getBoundingClientRect().top < innerHeight")
        print('Mobile search, retained typing focus and worksheet preview navigation passed',flush=True)
    finally:
        page.close()


def check_viewport(browser, origin, width, height):
    page = browser.new_page(viewport={'width':width, 'height':height}, has_touch=width<600, is_mobile=width<600, reduced_motion='reduce')
    page.route('https://www.googletagmanager.com/**',lambda route:route.abort())
    page.set_default_navigation_timeout(60000)
    page.set_default_timeout(9000)
    try:
        for slug in PRIORITY:
            page.goto(f'{origin}/tools/{slug}/', wait_until='domcontentloaded')
            page.locator('#tool-input form button[type=submit]').first.wait_for()
            page.locator('[data-use-tool]').first.click()
            if width < 600:
                assert page.evaluate("document.activeElement.id === 'tool-input'"), 'Opening a tool on touch focused a text field'
            # At phone width exercise changed inputs as well as the final action.
            if slug == 'npr-cash-counter':
                page.locator('[name=n1000]').fill('2')
                page.locator('[name=expected]').fill('2100')
            if slug == 'robots-generator':
                page.locator('[name=agent]').select_option('bingbot')
                page.locator('[name=permits]').fill('/staging/public/')
            if slug == 'ielts-listening' or slug == 'ielts-reading':
                page.locator('[name=goal]').select_option('8.0')
            if slug == 'concrete-volume':
                page.locator('[name=pieces]').fill('2')
            if slug == 'solar-energy':
                page.locator('[name=usage]').fill('300')
            if slug == 'simple-interest':
                page.locator('[name=termUnit]').select_option('months')
                page.locator('[name=years]').fill('12')
            page.locator('#tool-input form button[type=submit]').first.click()
            page.locator('#tool-result .panel-top').wait_for()
            checks={
                'npr-cash-counter': ('NPR 100 short','Coins subtotal'),
                'robots-generator': ('User-agent: bingbot','Allow: /staging/public/'),
                'ielts-reading': ('Additional correct answers for target','See all raw-score ranges'),
                'ielts-listening': ('Additional correct answers for target','See all raw-score ranges'),
                'period-calendar': ('Estimated last day','Download calendar (.ics)'),
                'bs-ad-converter': ('Day of the week','Tuesday'),
                'solar-energy': ('Second system (kWh)','Generation as share of entered usage'),
                'swim-pace': ('Pace per 100 yd','Cumulative time at this pace'),
                'simple-interest': ('Interest difference at comparison rate','6,000.00'),
                'concrete-volume': ('Whole bags at entered yield','Cubic yards'),
            }
            output = page.locator('#tool-result').inner_text().lower()
            for expected in checks[slug]:
                assert expected.lower() in output, f'{slug} lacks {expected}: {output[:400]}'
            if width < 600:
                page.wait_for_function("""() => {
                    const box = document.querySelector('#tool-result').getBoundingClientRect();
                    return box.top < innerHeight - 35 && box.bottom > 70;
                }""")
            fields_inside=page.locator('#tool-input form :is(input:not([type=hidden]),select,textarea,button)').evaluate_all("""els => els.filter(el => el.offsetWidth && el.offsetHeight).every(el => {
                const box=el.getBoundingClientRect();
                return box.left >= -1 && box.right <= innerWidth + 1;
            })""")
            assert fields_inside, f'{slug} has unreachable controls at {width}px'
            overflow = page.evaluate('document.documentElement.scrollWidth - window.innerWidth')
            assert overflow <= 2, f'{slug} overflows by {overflow}px at {width}px'
        print(f'Interactive checks passed for ten tools at {width} × {height}', flush=True)
    finally:
        page.close()


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--origin', required=True)
    parser.add_argument('--dist', type=Path, default=Path('dist'))
    args = parser.parse_args()
    check_artwork(args.dist)
    check_sections(args.dist)
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        try:
            check_mobile_navigation(browser,args.origin.rstrip('/'))
            for width, height in [(360,780), (1024,768), (1440,900)]:
                check_viewport(browser, args.origin.rstrip('/'), width, height)
        finally:
            browser.close()
