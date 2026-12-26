#!/usr/bin/env python3
"""Check the public page's references offline; reuse the hero delivery validator."""

import argparse
from collections import Counter
from html.parser import HTMLParser
import json
from pathlib import Path
import subprocess
import sys
from urllib.parse import unquote, urljoin, urlsplit

import render_hero as hero

BASE = 'https://h0bb3.github.io/noatun/'
MOBILE_MEDIA = '(max-width: 1000px) and (max-height: 1000px)'  # t287: phone film; keep equal to index.html
GALLERY_IDS = frozenset(('great-white', 'hammerheads', 'longship', 'orca', 'whale',
                         'shark', 'manta', 'reef', 'statue', 'tholos', 'submarine', 'night'))
# Mean absolute error per 8-bit RGB channel. See docs/t261-image-validation.md
# for the matching, recompressed and cross-paired delivery images (t324).
SAMPLE_WIDTH, SAMPLE_HEIGHT = 96, 54
MAX_RGB_MAE = 4.0
# Image formats the page may deliver: extension -> (ffprobe codec, magic-byte test).
IMAGE_TYPES = {
    '.webp': ('webp', lambda head: head[:4] == b'RIFF' and head[8:12] == b'WEBP'),
    '.jpg': ('mjpeg', lambda head: head[:3] == b'\xff\xd8\xff'),
    '.jpeg': ('mjpeg', lambda head: head[:3] == b'\xff\xd8\xff'),
    '.png': ('png', lambda head: head[:8] == b'\x89PNG\r\n\x1a\n'),
}
VOID = {'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta',
        'param', 'source', 'track', 'wbr'}


def probe_image(path):
    """Fully decode once, keeping a small RGB sample for WebP comparisons."""
    info = {'file': str(path), 'type': None, 'width': None, 'height': None, 'errors': []}
    expected = IMAGE_TYPES.get(path.suffix.lower())
    if not expected:
        info['errors'].append(f'unsupported image extension {path.suffix}')
        return info
    with path.open('rb') as source:
        head = source.read(16)
    if not expected[1](head):
        info['errors'].append(f'file signature does not match {path.suffix}')
    probe = subprocess.run(['ffprobe', '-v', 'error', '-show_streams', '-of', 'json', str(path)],
                           capture_output=True, text=True, timeout=60)
    try:
        streams = json.loads(probe.stdout or '{}').get('streams', [])
    except ValueError:
        streams = []
    videos = [stream for stream in streams if stream.get('codec_type') == 'video']
    if probe.returncode or len(videos) != 1:
        info['errors'].append(f'ffprobe found no single image stream: {probe.stderr.strip()}')
    else:
        stream = videos[0]
        info.update(type=stream.get('codec_name'), width=stream.get('width'), height=stream.get('height'))
        if info['type'] != expected[0]:
            info['errors'].append(f'encoded as {info["type"]}, expected {expected[0]} for {path.suffix}')
        if not info['width'] or not info['height']:
            info['errors'].append('decoder reports no pixel dimensions')
    # Full decode; -err_detect explode plus any stderr output catches truncated or corrupt data.
    webp = path.suffix.lower() == '.webp'
    output = (['-vf', f'scale={SAMPLE_WIDTH}:{SAMPLE_HEIGHT}:flags=area', '-pix_fmt', 'rgb24',
               '-threads', '1', '-f', 'rawvideo', '-'] if webp else ['-f', 'null', '-'])
    decode = subprocess.run(['ffmpeg', '-nostdin', '-hide_banner', '-loglevel', 'error', '-xerror',
                             '-err_detect', 'explode', '-i', str(path), '-map', '0:v:0', *output],
                            capture_output=True, timeout=60)
    message = decode.stderr.decode(errors='replace').strip()
    if decode.returncode or message:
        info['errors'].append(f'full decode failed: {message.splitlines()[0] if message else decode.returncode}')
    elif webp and not info['errors']:
        if len(decode.stdout) != SAMPLE_WIDTH * SAMPLE_HEIGHT * 3:
            info['errors'].append('expected exactly one decoded RGB frame')
        else:
            info['sample'] = decode.stdout
    return info


def rgb_mae(small, large):
    """Mean absolute error between equally sized RGB24 samples, in channel levels."""
    return sum(abs(a - b) for a, b in zip(small, large)) / len(small)


def same_ratio(width, height, ref_width, ref_height):
    """Natural size keeps the declared proportion, allowing one pixel of rounding in height."""
    return abs(height - width * ref_height / ref_width) <= 1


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
    openers = []
    for node in page.elements:
        if 'data-gallery-open' not in node['attrs']:
            continue
        target_id = node['attrs']['data-gallery-open']
        where = f'index.html:{node["line"]} <{node["tag"]}>'
        if node['tag'] != 'a' or not node['attrs'].get('href'):
            errors.append(f'{where}: data-gallery-open must belong to a link with href')
            continue
        openers.append(target_id)
        if target_id not in GALLERY_IDS:
            errors.append(f'{where}: unknown data-gallery-open id: {target_id}')
        elif urljoin(BASE, node['attrs']['href']).split('?')[0] != f'{BASE}img/{target_id}.webp':
            errors.append(f'{where}: data-gallery-open="{target_id}" href expected img/{target_id}.webp, got {node["attrs"]["href"]}')
    if len(openers) != len(set(openers)):
        errors.append('Duplicate data-gallery-open id')

    def reference(value, where):
        if not value:
            errors.append(f'{where}: empty URL')
            return None
        original_url = urlsplit(value)
        url = urlsplit(urljoin(BASE, value))
        base = urlsplit(BASE)
        if url.scheme not in ('http', 'https', 'mailto', 'tel', 'data'):
            errors.append(f'{where}: unsupported URL scheme: {value}')
            return None
        if (url.scheme, url.netloc) != (base.scheme, base.netloc) or not url.path.startswith(base.path):
            if not original_url.scheme and not original_url.netloc:
                errors.append(f'{where}: local URL leaves the Pages root: {value}')
            else:
                external.add(value)
            return None
        path = unquote(url.path[len(base.path):]) or 'index.html'
        target = (root / path).resolve()
        exists = target.is_relative_to(root.resolve()) and target.is_file()
        if not exists:
            errors.append(f'{where}: missing local file: {path}')
        local.add(path)
        if path == 'index.html' and url.fragment:
            fragment = unquote(url.fragment)
            if fragment.startswith('image-'):
                if fragment[6:] not in GALLERY_IDS:
                    errors.append(f'{where}: unknown gallery fragment: #{fragment}')
            elif fragment not in ids:
                errors.append(f'{where}: missing anchor: #{fragment}')
        return path if exists else None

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
    images, pairs = check_images(root, page, reference, errors)

    def one(label, predicate):
        matches = [node['attrs'] for node in page.elements if predicate(node)]
        if len(matches) != 1:
            errors.append(f'Expected one {label}, found {len(matches)}')
        return matches[0] if len(matches) == 1 else {}

    video = one('hero video', lambda n: n['tag'] == 'video' and n['attrs'].get('id') == 'hero-video')
    sources = [n['attrs'] for n in page.elements
               if n['tag'] == 'source' and any(p['attrs'].get('id') == 'hero-video' for p in n['parents'])]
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
    # t287: the phone film comes first with its media query; hero-playback.js takes the
    # first source whose media matches, so the unconditional 720p film must be last.
    if len(sources) != 2:
        errors.append(f'Expected two hero sources (phone, then default), found {len(sources)}')
    if ('src' in video or video.get('preload') != 'none'
            or any('src' in source or not source.get('data-src') for source in sources)):
        errors.append('Hero sources must remain in data-src with preload=none')
    if len(sources) == 2:
        expected = [('img/hero-540.mp4', MOBILE_MEDIA), ('img/hero.mp4', None)]
        for source, (path, media) in zip(sources, expected):
            if urljoin(BASE, source.get('data-src', '')).split('?')[0] != BASE + path or source.get('media') != media:
                errors.append(f'Hero sources must be img/hero-540.mp4 (media="{MOBILE_MEDIA}"), then img/hero.mp4 without media')
                break
    if urljoin(BASE, video.get('poster', '')).split('?')[0] != BASE + 'img/hero.jpg':
        errors.append('Hero poster must point to img/hero.jpg')

    # Reuse t207's HTML count/hash and decoded delivery-format contracts.
    try:
        if hero.versioned_html(original, root / 'img/hero.mp4', root / 'img/hero.jpg', root / 'img/hero-540.mp4') != original:
            errors.append('Hero URLs must carry the current content hashes')
    except (hero.HeroError, OSError) as error:
        errors.append(str(error))
    if not errors:
        for path, kind in [('img/hero.mp4', 'video'), ('img/hero.jpg', 'poster'), ('img/hero-540.mp4', 'mobile')]:
            try:
                hero.verify_media(root / path, kind)
            except (hero.HeroError, OSError) as error:
                errors.append(str(error))
    return {'ok': not errors, 'errors': errors, 'local_files': sorted(local),
            'external_urls_not_requested': sorted(external), 'gallery_ids': sorted(gallery),
            'images': images, 'gallery_pairs': pairs}


def gallery_pair(link, thumbnails, viewer, probes):
    """Bind the resolved references to a stable ID, then compare what the visitor sees."""
    name = link['attrs']['data-gallery-id']
    small, large = f'img/{name}-640.webp', f'img/{name}.webp'
    thumbnail = thumbnails[0] if thumbnails else {}
    candidates = thumbnail.get('candidates', {})
    refs = {'href': viewer, 'src': thumbnail.get('src'), **candidates}
    files = {key: entry['file'] if entry else None for key, entry in refs.items()}
    errors = []
    pair = {'id': name, 'html': f'index.html:{link["line"]}', 'img_html': thumbnail.get('html'),
            'files': files, 'rgb_mae': None, 'max_rgb_mae': MAX_RGB_MAE, 'errors': errors}
    if len(thumbnails) != 1:
        errors.append(f'expected one thumbnail, found {len(thumbnails)}')
    if set(candidates) != {'640w', '1280w'}:
        errors.append(f'expected 640w and 1280w srcset candidates, found {sorted(candidates)}')
    for key, expected in [('href', large), ('src', large), ('640w', small), ('1280w', large)]:
        if files.get(key) != expected:
            errors.append(f'{key} expected {expected}, got {files.get(key) or "no local file"}')
    # Compare the actual 640w and viewer files even when one URL is wrong.
    # Only use samples from the normal local reference and full-decode pass.
    left = probes.get(files.get('640w'), {}).get('sample')
    right = probes.get(files['href'], {}).get('sample')
    if left is None or right is None:
        errors.append('cannot compare 640w and href without two decoded local WebPs')
    else:
        score = pair['rgb_mae'] = rgb_mae(left, right)
        if score > MAX_RGB_MAE:
            errors.append(f'{files["640w"]} vs {files["href"]}: RGB MAE {score:.4f} exceeds {MAX_RGB_MAE}')
    return pair


def check_images(root, page, reference, errors):
    """t261: decode every local <img> src/srcset candidate and gallery viewer target.

    Natural pixel sizes are compared with srcset w-descriptors and the declared
    width/height proportion. CSS (object-fit, aspect-ratio) only crops the
    display box and is deliberately ignored.
    """
    probes, entries, thumbnails = {}, [], {}

    def inspect(node, attribute, url, descriptor=None, declared=None):
        where = f'index.html:{node["line"]} <{node["tag"]}> {attribute}'
        # Same URL/fragment/basepath rules as the reference pass, which already reported its errors.
        before = len(errors)
        path = reference(url, where) if url else None
        del errors[before:]
        if path is None:
            return None
        if path not in probes:
            probes[path] = probe_image(root / path)
        info = probes[path]
        entry = {'html': f'index.html:{node["line"]}', 'element': node['tag'], 'attribute': attribute,
                 'url': url, 'file': path, 'type': info['type'], 'width': info['width'],
                 'height': info['height'], 'descriptor': descriptor, 'errors': list(info['errors'])}
        width, height = info['width'], info['height']
        if width and height and not info['errors']:
            if descriptor and descriptor.endswith('w') and int(descriptor[:-1]) != width:
                entry['errors'].append(f'descriptor {descriptor} but natural width is {width}px')
            if declared and not same_ratio(width, height, *declared):
                entry['errors'].append(f'natural {width} x {height} does not keep declared {declared[0]} x {declared[1]} proportion')
        for error in entry['errors']:
            errors.append(f'{where}: {path}: {error}')
        entries.append(entry)
        return entry

    for node in page.elements:
        attrs = node['attrs']
        if node['tag'] != 'img':
            continue
        declared = None
        try:
            declared = (int(attrs['width']), int(attrs['height']))
            if min(declared) <= 0:
                raise ValueError
        except (KeyError, ValueError):
            if attrs.get('src') or attrs.get('srcset'):
                errors.append(f'index.html:{node["line"]} <img>: needs positive integer width/height to reserve layout')
            declared = None
        src = inspect(node, 'src', attrs.get('src'), declared=declared)
        candidates = {}
        if attrs.get('srcset'):
            for index, candidate in enumerate(attrs['srcset'].split(',')):
                parts = candidate.split()
                if not parts:
                    continue
                descriptor = parts[1] if len(parts) > 1 else '1x'
                width = descriptor.endswith('w') and descriptor[:-1].isdecimal()
                density = descriptor.endswith('x') and descriptor[:-1].replace('.', '', 1).isdigit()
                if len(parts) > 2 or not (width or density):
                    errors.append(f'index.html:{node["line"]} <img> srcset[{index}]: invalid descriptor {candidate.strip()!r}')
                    continue
                if descriptor in candidates:
                    errors.append(f'index.html:{node["line"]} <img> srcset[{index}]: duplicate descriptor {descriptor}')
                candidates[descriptor] = inspect(node, f'srcset[{index}]', parts[0], descriptor, declared)
            if any(d.endswith('w') for d in candidates) and not attrs.get('sizes'):
                errors.append(f'index.html:{node["line"]} <img>: srcset with w-descriptors needs sizes')
        # Group by actual enclosing link, even when two links share an ID or HTML line.
        link = next((p for p in reversed(node['parents']) if p['tag'] == 'a' and 'data-gallery-id' in p['attrs']), None)
        if link:
            thumbnails.setdefault(id(link), []).append({'html': f'index.html:{node["line"]}', 'declared': declared,
                                                        'src': src, 'candidates': candidates})

    pairs = []
    for link in page.elements:
        if 'data-gallery-id' not in link['attrs']:
            continue
        children = thumbnails.get(id(link), [])
        declared = children[0]['declared'] if children else None
        entry = inspect(link, 'href (viewer image)', link['attrs'].get('href'), declared=declared)
        if declared and entry and not entry['errors'] and (entry['width'], entry['height']) != declared:
            message = f'viewer image is {entry["width"]} x {entry["height"]}, expected declared {declared[0]} x {declared[1]}'
            entry['errors'].append(message)
            errors.append(f'index.html:{link["line"]} <a> href (viewer image): {entry["file"]}: {message}')
        pair = gallery_pair(link, children, entry, probes)
        pairs.append(pair)
        errors.extend(f'{pair["html"]} gallery {pair["id"]}: {error}' for error in pair['errors'])
    return entries, pairs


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
        print(f'PASS {len(result["images"])} image references decoded ({len({i["file"] for i in result["images"]})} files): '
              'types, srcset widths and proportions')
        worst = max(result['gallery_pairs'], key=lambda pair: pair['rgb_mae'])
        print(f'PASS {len(result["gallery_pairs"])} gallery pairs, highest RGB MAE '
              f'{worst["rgb_mae"]:.4f} ({worst["id"]}), limit {MAX_RGB_MAE}')
        print(f'{len(result["external_urls_not_requested"])} external URLs listed without network requests')
    print(f'Report: {report}')
    return 0 if result['ok'] else 1


if __name__ == '__main__':
    sys.exit(main())
