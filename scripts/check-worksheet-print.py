"""Browser/PDF smoke test. Requires Playwright Chromium and PyMuPDF (QA only)."""
import argparse
import json
import os
from pathlib import Path
import re
import tempfile

import fitz
from playwright.sync_api import sync_playwright

STUDIO = '/worksheets/'
FAMILIES = {'math':'', 'weekly':'weekly-practice-pack/', 'spelling':'spelling-worksheet-maker/',
            'wordsearch':'word-search-generator/', 'handwriting':'handwriting-practice-maker/'}

def verify_file(path, expected, raster=False):
    with fitz.open(path) as pdf:
        assert len(pdf) == expected, f'{path.name}: {len(pdf)} pages, expected {expected}'
        for page in pdf:
            assert tuple(page.rect) == (0, 0, 612, 792), f'{path.name}: {page.rect}'
            if raster:
                assert page.get_images(), 'Missing worksheet image'
                continue
            words = page.get_text('words')
            assert len(words) > 12, 'Missing worksheet content'
            assert all(0 <= x0 < x1 <= 612 and 0 <= y0 < y1 <= 792
                       for x0,y0,x1,y1,*_ in words), 'Clipped text'

def check_math_pdf(path):
    pattern = re.compile(r'(\d+)\.\s+(\d+)\s*×\s*(\d+)\s*=\s*(_+|\d+)')
    with fitz.open(path) as pdf:
        for i in range(0,len(pdf),2):
            questions = pattern.findall(pdf[i].get_text())
            answers = pattern.findall(pdf[i+1].get_text())
            assert len(questions) == len(answers) == 32, 'Missing exercises'
            for (idx,a,b,blank), (j,c,d,value) in zip(questions,answers):
                assert (idx,a,b) == (j,c,d) and blank.startswith('_') and int(value) == int(a)*int(b)

def studio_check(page, origin, mode, suffix, out):
    page.goto(origin + STUDIO + suffix, wait_until='domcontentloaded')
    page.locator('#status').get_by_text('ready',exact=False).wait_for()
    if mode in ('math','weekly'):
        page.locator('#count').select_option('32')
    if mode == 'spelling':
        words = 'red blue green apple cloud grass pencil river garden flower chair stone peach gold navy leaf'.split()
        page.locator('#words').fill(', '.join(words))
    page.locator('#generate').click()
    assert page.locator('#paper-size').input_value() == 'letter'
    saved = out / (mode+'.pdf')
    with page.expect_download() as result:
        page.locator('#download').click()
    result.value.save_as(saved)
    count = 10 if mode == 'weekly' else 1 if mode == 'handwriting' else 2
    verify_file(saved,count)
    if mode in ('math','weekly'):
        check_math_pdf(saved)
    if mode == 'spelling':
        with fitz.open(saved) as pdf:
            for word in words:
                assert pdf[0].get_text().split().count(word) == 1
                assert pdf[1].get_text().split().count(word) == 2
    if mode == 'wordsearch':
        page.locator('#key-button').click()
        highlighted = page.locator('#paper .wordgrid span[style]').count()
        with fitz.open(saved) as pdf:
            assert pdf[0].get_text().split('Name:')[1].split('Free for home')[0].count('SUNSHINE') == 1
            assert highlighted > 0 and len(pdf[1].get_drawings()) == highlighted
            grids = [[word[4] for word in p.get_text('words') if len(word[4])==1 and word[4].isupper()] for p in pdf]
            assert grids[0] == grids[1] and len(grids[0]) == 196
    if mode == 'handwriting':
        with fitz.open(saved) as pdf:
            assert pdf[0].get_text().count('Every little step counts.') == 3
        assert page.locator('#key-button').is_hidden()
    page.evaluate('window.print = () => {}')
    page.locator('#print').click()
    printed = out / (mode+'-print.pdf')
    page.pdf(path=printed,prefer_css_page_size=True,print_background=True)
    verify_file(printed,count)

def legacy_check(page, origin, mode, out):
    page.goto(origin+'/tools/kids-worksheets/#'+mode,wait_until='domcontentloaded')
    page.locator('select[name=paper]').select_option('letter')
    page.get_by_role('button',name='Create worksheet',exact=True).click()
    page.locator('.vector-preview svg').first.wait_for()
    if mode == 'math':
        svgs = page.locator('.vector-preview svg')
        assert svgs.count() == 2
    with page.expect_download() as result:
        page.get_by_role('button',name='Download PDF',exact=True).click()
    saved = out / ('kids-'+mode+'.pdf')
    result.value.save_as(saved)
    verify_file(saved, 2 if mode == 'math' else 1, raster=True)

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--origin', default='https://nepocore.com')
    parser.add_argument('--output', type=Path)
    parser.add_argument('--families',nargs='+',default=[*FAMILIES,'kids-alphabet','kids-math','kids-handwriting','kids-coloring'])
    args = parser.parse_args()
    with tempfile.TemporaryDirectory() as temp, sync_playwright() as runtime:
        out = args.output or Path(temp)
        out.mkdir(parents=True,exist_ok=True)
        proxy = os.environ.get('WORKSHEET_QA_PROXY')
        browser = runtime.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'),
                                         proxy={'server':proxy} if proxy else None)
        context = browser.new_context(ignore_https_errors=bool(os.getenv('WORKSHEET_QA_TEST_CA')))
        context.set_default_timeout(45000)
        errors = {}
        for mode in args.families:
            page = context.new_page()
            try:
                if mode.startswith('kids-'):
                    legacy_check(page,args.origin,mode.removeprefix('kids-'),out)
                else:
                    studio_check(page,args.origin,mode,FAMILIES[mode],out)
                print(mode, 'passed',flush=True)
            except Exception as error:
                errors[mode] = str(error)
                print(mode,'failed',str(error)[:350],flush=True)
            finally:
                page.close()
        browser.close()
        if errors:
            raise SystemExit(json.dumps(errors))

if __name__ == '__main__':
    main()
