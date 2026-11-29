"""Crawl public Nepocore HTML links and validate the live sitemap. Writes private JSON to stdout."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from html.parser import HTMLParser
import hashlib
import json
import re
import sys
from urllib.error import HTTPError
from urllib.parse import urljoin, urldefrag, urlsplit
from urllib.request import Request, urlopen, HTTPRedirectHandler, build_opener
from urllib.robotparser import RobotFileParser
from xml.etree import ElementTree as ET

ORIGIN = 'https://nepocore.com'
HOME = ORIGIN + '/'
NOT_FOUND = ORIGIN + '/worksheets/nepocore-crawl-missing-resource/'
HOSTS = {'nepocore.com', 'www.nepocore.com'}

class Document(HTMLParser):
    def __init__(self, body):
        super().__init__()
        self.base = ''
        self.links = []
        self.canonical = []
        self.robots = {}
        self.feed(body)

    def handle_starttag(self, tag, attrs):
        fields = dict(attrs)
        if tag == 'base':
            self.base = fields.get('href', '')
        if tag == 'a' and fields.get('href'):
            self.links.append(fields['href'])
        if tag == 'link' and 'canonical' in fields.get('rel', '').lower().split():
            self.canonical.append(fields.get('href', ''))
        if tag == 'meta' and fields.get('name', '').lower() in ('robots', 'googlebot', 'bingbot'):
            self.robots[fields['name'].lower()] = fields.get('content', '')

def owned(url):
    parts = urlsplit(url)
    return parts.scheme in ('http', 'https') and parts.netloc in HOSTS

class ScopedRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        req.chain.append([code, newurl])
        if not owned(newurl):
            return None
        next_req = super().redirect_request(req, fp, code, msg, headers, newurl)
        next_req.chain = req.chain
        return next_req

def fetch(url):
    request = Request(url, headers={'User-Agent': 'NepocoreSiteAudit/1.0'})
    request.chain = []
    try:
        response = build_opener(ScopedRedirect()).open(request, timeout=24)
    except HTTPError as error:
        response = error
    with response:
        mime = response.headers.get_content_type()
        # Only HTML, XML, robots and PDF headers/content need inspection.
        body = response.read() if mime in ('text/html','application/xml','text/xml','text/plain','application/pdf') or url.endswith(('.xml','.pdf')) else b''
        return response.status, response.url, response.headers, body, request.chain

def scan(url):
    for attempt in range(2):
        try:
            status, target, headers, body, chain = fetch(url)
            if status in (502,503,504) and not attempt:
                continue
            break
        except (OSError, ValueError) as error:
            if attempt:
                return {'url':url, 'error':str(error), 'links':[]}
    mime = headers.get_content_type()
    row = {'url':url, 'status':status, 'final':target, 'redirects':chain,
           'type':mime, 'robots_header':headers.get('X-Robots-Tag',''), 'links':[]}
    if mime == 'text/html':
        doc = Document(body.decode('utf-8','replace'))
        base = urljoin(target, doc.base)
        links = {urldefrag(urljoin(base, href)).url for href in doc.links}
        row.update(canonical=[urljoin(base, s) for s in doc.canonical], robots=doc.robots,
                   links=sorted(s for s in links if owned(s)), digest=hashlib.sha256(body).hexdigest())
    if urlsplit(url).path.lower().endswith('.pdf'):
        row['pdf_valid'] = body.startswith(b'%PDF-') and b'%%EOF' in body[-2048:]
    return row

def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('--historical', help='JSON array of search landing URLs')
    args = cli.parse_args()
    historic = set()
    if args.historical:
        with open(args.historical) as source:
            historic = {urldefrag(url).url for url in json.load(source) if owned(url)}
    def source(path):
        status, _, _, body, _ = fetch(ORIGIN + path)
        if status != 200:
            raise RuntimeError(f'{path} returned HTTP {status}')
        return body
    sitemap = {n.text for n in ET.fromstring(source('/sitemap.xml')).findall('{*}url/{*}loc')}
    if not sitemap or not all(owned(url) for url in sitemap):
        raise ValueError('Empty or unexpected sitemap')
    robots = RobotFileParser()
    robots.parse(source('/robots.txt').decode().splitlines())
    rows = {}
    pending = sitemap | historic | {HOME, NOT_FOUND}
    with ThreadPoolExecutor(max_workers=10) as pool:
        while pending:
            print(f'Checking {len(pending)} URLs ({len(rows)} completed)', file=sys.stderr, flush=True)
            for row in pool.map(scan, sorted(pending)):
                rows[row['url']] = row
            pending = {link for url in pending for link in rows[url]['links']} - rows.keys()
    reachable = set()
    queue = [HOME]
    while queue:
        url = queue.pop()
        if url not in reachable:
            reachable.add(url)
            queue.extend(rows.get(url, {}).get('links', []))
    issues = []
    def issue(url, reason):
        issues.append({'url':url, 'reason':reason})
    missing = rows[NOT_FOUND]
    if missing.get('status') != 404:
        issue(NOT_FOUND, 'Missing page should return 404')
    internal = {link for row in rows.values() for link in row['links']}
    duplicate_pages = {}
    for url in sitemap:
        digest = rows[url].get('digest')
        if digest:
            duplicate_pages.setdefault(digest, []).append(url)
    for group in duplicate_pages.values():
        if len(group) > 1:
            for url in sorted(group):
                issue(url, 'Same HTML as another sitemap page: ' + ', '.join(sorted(set(group) - {url})))
    for url,row in rows.items():
        if 'error' in row:
            issue(url, row['error'])
            continue
        if len(row['redirects']) > 1:
            issue(url, 'Redirect chain')
        if url in internal and row['status'] != 200:
            issue(url, f"Internal link ends in {row['status']}")
        if row.get('pdf_valid') is False:
            issue(url, 'Invalid PDF response')
        flags = ','.join([row['robots_header'], *row.get('robots',{}).values()]).lower()
        if urlsplit(url).query and row['type'] == 'text/html' and row['status'] == 200:
            if not re.search(r'\b(noindex|none)\b',flags) and row.get('canonical') != [row['final'].split('?')[0]]:
                issue(url, 'Query variant has no clean canonical or noindex')
        if url in sitemap:
            if (row['status'] != 200 or row['redirects'] or row.get('canonical') != [url]
                    or re.search(r'\b(noindex|none)\b',flags)
                    or not all(robots.can_fetch(bot,url) for bot in ('Googlebot','bingbot'))
                    or row.get('digest') == missing.get('digest') or url not in reachable):
                issue(url, 'Sitemap URL failed status, canonical, robots, content or link discovery checks')
    result = {'sitemap':sorted(sitemap),'historical':sorted(historic),'reachable':sorted(reachable),
              'issues':issues,'rows':rows}
    print(json.dumps(result))
    return bool(issues)

if __name__ == '__main__':
    sys.exit(main())
