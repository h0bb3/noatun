#!/usr/bin/env python3
"""Check the public page's references offline; reuse the hero delivery validator."""

import argparse
from collections import Counter
from html.parser import HTMLParser
import json
from pathlib import Path
import sys
from urllib.parse import unquote, urljoin, urlsplit

import render_hero as hero

BASE = 'https://h0bb3.github.io/noatun/'
GALLERY_IDS = frozenset(('great-white', 'hammerheads', 'longship', 'orca', 'whale',
                         'shark', 'manta', 'reef', 'statue', 'tholos', 'submarine', 'night'))
VOID = {'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta',
        'param', 'source', 'track', 'wbr'}


class Page(HTMLParser):
    def __init__(self, html):
        super().__init__(convert_charrefs=True)
        self.elements = []
        self.stack = []
        self.feed(html)
        self.close()

    def handle_starttag(self, tag, attrs):
        node = {'tag': tag, 'attrs': {key: value or '' for key, value in attrs}, 'line': self.getpos()[0], 'parents': tuple(self.stack)}
        self.elements.append(node)
        if tag not in VOID:
            self.stack.append(node)

    def handle_startendtag(self, tag, attrs):
        self.handle_starttag(tag, attrs)
        if tag not in VOID:
            self.stack.pop()

    def handle_endtag(self, tag):
        for index in range(len(self.stack) - 1, -1, -1):
            if self.stack[index]['tag'] == tag:
                del self.stack[index:]
                break


def check_site(root):
    original = (root / 'index.html').read_bytes()
    page = Page(original.decode('utf-8'))
    errors, local, external = [], set(), set()
    ids = Counter(node['attrs']['id'] for node in page.elements if 'id' in node['attrs'])
    gallery = [node['attrs']['data-gallery-id'] for node in page.elements if 'data-gallery-id' in node['attrs']]
    for value, count in ids.items():
        if count != 1:
            errors.append(f'Duplicate DOM id: {value}')
    for node in page.elements:
        if 'data-gallery-id' in node['attrs'] and (node['tag'] != 'a' or not node['attrs'].get('href') or
                not any('shots' in parent['attrs'].get('class', '').split() for parent in node['parents'])):
            errors.append('Gallery IDs must belong to thumbnail links inside .shots')
    if len(gallery) != len(set(gallery)):
        errors.append('Duplicate gallery-id')
    if set(gallery) != GALLERY_IDS:
        errors.append(f'Gallery IDs changed: missing {sorted(GALLERY_IDS - set(gallery))}, unexpected {sorted(set(gallery) - GALLERY_IDS)}')
    if any(f'image-{value}' in ids for value in gallery):
        errors.append('Gallery image fragments must not also be DOM anchor IDs')

    def reference(value, where):
        if not value:
            errors.append(f'{where}: empty URL')
            return
        original_url = urlsplit(value)
        url = urlsplit(urljoin(BASE, value))
        base = urlsplit(BASE)
        if url.scheme not in ('http', 'https', 'mailto', 'tel', 'data'):
            errors.append(f'{where}: unsupported URL scheme: {value}')
            return
        if (url.scheme, url.netloc) != (base.scheme, base.netloc) or not url.path.startswith(base.path):
            if not original_url.scheme and not original_url.netloc:
                errors.append(f'{where}: local URL leaves the Pages root: {value}')
            else:
                external.add(value)
            return
        path = unquote(url.path[len(base.path):]) or 'index.html'
        target = (root / path).resolve()
        if not target.is_relative_to(root.resolve()) or not target.is_file():
            errors.append(f'{where}: missing local file: {path}')
        local.add(path)
        if path == 'index.html' and url.fragment:
            fragment = unquote(url.fragment)
            if fragment.startswith('image-'):
                if fragment[6:] not in GALLERY_IDS:
                    errors.append(f'{where}: unknown gallery fragment: #{fragment}')
            elif fragment not in ids:
                errors.append(f'{where}: missing anchor: #{fragment}')

    for node in page.elements:
        attrs = node['attrs']
        where = f'index.html:{node["line"]} <{node["tag"]}>'
        for attr in ('href', 'src', 'poster', 'data-src'):
            if attr in attrs:
                reference(attrs[attr], f'{where} {attr}')
        if 'srcset' in attrs:
            # This site's delivery URLs contain no literal commas (encode those as %2C).
            for candidate in attrs['srcset'].split(','):
                parts = candidate.split()
                reference(parts[0] if parts else '', f'{where} srcset')
        if node['tag'] == 'meta' and attrs.get('property') == 'og:image':
            reference(attrs.get('content'), f'{where} og:image')

    def one(label, predicate):
        matches = [node['attrs'] for node in page.elements if predicate(node)]
        if len(matches) != 1:
            errors.append(f'Expected one {label}, found {len(matches)}')
        return matches[0] if len(matches) == 1 else {}

    video = one('hero video', lambda n: n['tag'] == 'video' and n['attrs'].get('id') == 'hero-video')
    source = one('hero source', lambda n: n['tag'] == 'source' and any(p['attrs'].get('id') == 'hero-video' for p in n['parents']))
    preview = one('film preview image', lambda n: n['tag'] == 'img' and any('film-preview' in p['attrs'].get('class', '').split() for p in n['parents']))
    og = one('Open Graph image', lambda n: n['tag'] == 'meta' and n['attrs'].get('property') == 'og:image')
    for label, attrs, width, height in [('hero video', video, '1280', '720'), ('film preview', preview, '1600', '900')]:
        if (attrs.get('width'), attrs.get('height')) != (width, height):
            errors.append(f'{label}: expected declared dimensions {width} x {height}')
    for dimension, expected in [('width', '1600'), ('height', '900')]:
        attrs = one(f'Open Graph {dimension}', lambda n: n['tag'] == 'meta' and n['attrs'].get('property') == f'og:image:{dimension}')
        if attrs.get('content') != expected:
            errors.append(f'Open Graph image {dimension}: expected {expected}')
    if video.get('poster') != preview.get('src') or og.get('content') != urljoin(BASE, video.get('poster', '')):
        errors.append('Hero poster, film preview and Open Graph must share the exact versioned poster URL')
    if 'src' in source or 'src' in video or video.get('preload') != 'none' or not source.get('data-src'):
        errors.append('Hero source must remain in data-src with preload=none')
    if urljoin(BASE, source.get('data-src', '')).split('?')[0] != BASE + 'img/hero.mp4':
        errors.append('Hero source must point to img/hero.mp4')
    if urljoin(BASE, video.get('poster', '')).split('?')[0] != BASE + 'img/hero.jpg':
        errors.append('Hero poster must point to img/hero.jpg')

    # Reuse t207's HTML count/hash and decoded delivery-format contracts.
    try:
        if hero.versioned_html(original, root / 'img/hero.mp4', root / 'img/hero.jpg') != original:
            errors.append('Hero URLs must carry the current content hashes')
    except (hero.HeroError, OSError) as error:
        errors.append(str(error))
    if not errors:
        for path, kind in [('img/hero.mp4', 'video'), ('img/hero.jpg', 'poster')]:
            try:
                hero.verify_media(root / path, kind)
            except (hero.HeroError, OSError) as error:
                errors.append(str(error))
    return {'ok': not errors, 'errors': errors, 'local_files': sorted(local),
            'external_urls_not_requested': sorted(external), 'gallery_ids': sorted(gallery)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--root', type=Path, default=Path(__file__).resolve().parents[1])
    parser.add_argument('--report', type=Path, help='JSON report (default: ROOT/.local/site-checks.json)')
    args = parser.parse_args()
    try:
        result = check_site(args.root)
    except (OSError, UnicodeError, ValueError) as error:
        result = {'ok': False, 'errors': [str(error)]}
    report = args.report or args.root / '.local/site-checks.json'
    report.parent.mkdir(parents=True, exist_ok=True)
    report.write_text(json.dumps(result, indent=2, ensure_ascii=False) + '\n')
    for error in result['errors']:
        print(f'FAIL {error}', file=sys.stderr)
    if result['ok']:
        print(f'PASS {len(result["local_files"])} local files, stable gallery IDs, hero references and decoded media')
        print(f'{len(result["external_urls_not_requested"])} external URLs listed without network requests')
    print(f'Report: {report}')
    return 0 if result['ok'] else 1


if __name__ == '__main__':
    sys.exit(main())
