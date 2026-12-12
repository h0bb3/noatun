#!/usr/bin/env python3
"""Read-only receipt: does the published site serve the files of one commit?

Builds a SHA-256 manifest of index.html and the local files it references
(scripts, stylesheets, icon, delivery images, hero poster/film) from a git
commit or a source directory, then polls the live site over HTTP(S) until
every file matches in one full round or the deadline passes. It only issues
GET requests below the base URL. External links and unreferenced originals
are excluded. Run manually after deployment, outside offline CI.
"""

import argparse
from collections import Counter
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import time
from urllib.error import HTTPError, URLError
from urllib.parse import unquote, urljoin, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

import check_site

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_BASE = check_site.BASE
USER_AGENT = 'noatun-check-published/1 (read-only)'
SCOPE = ('One client checks each URL in turn. Responses can change between '
         'requests and vary across CDN caches.')
TYPES = {
    '.html': ('text/html',),
    '.js': ('text/javascript', 'application/javascript', 'application/x-javascript'),
    '.mjs': ('text/javascript', 'application/javascript'),
    '.css': ('text/css',),
    '.webp': ('image/webp',),
    '.jpg': ('image/jpeg',), '.jpeg': ('image/jpeg',),
    '.png': ('image/png',),
    '.svg': ('image/svg+xml',),
    '.ico': ('image/x-icon', 'image/vnd.microsoft.icon'),
    '.mp4': ('video/mp4',),
    '.json': ('application/json',),
}
# Attributes whose local targets are delivered by the page itself.
URL_ATTRS = ('href', 'src', 'poster', 'data-src')


class UsageError(Exception):
    pass


def git(root, *args):
    run = subprocess.run(['git', '-C', str(root), *args], capture_output=True)
    if run.returncode:
        raise UsageError(f'git {" ".join(args)}: {run.stderr.decode(errors="replace").strip()}')
    return run.stdout


def source_reader(root, commit, source):
    """Return (resolved commit label, reader(path) -> bytes | None)."""
    if source is not None:
        def read(path):
            target = (source / path).resolve()
            if not target.is_relative_to(source.resolve()) or not target.is_file():
                return None
            return target.read_bytes()
        return commit, read
    sha = git(root, 'rev-parse', '--verify', f'{commit}^{{commit}}').decode().strip()

    def read(path):
        try:
            return git(root, 'show', f'{sha}:{path}')
        except UsageError:
            return None
    return sha, read


def local_path(value, base_url):
    """Map a reference to a path below the site root, or None if external."""
    for base in dict.fromkeys((base_url, DEFAULT_BASE)):
        url = urlsplit(urljoin(base, value))
        root = urlsplit(base)
        if (url.scheme, url.netloc) == (root.scheme, root.netloc):
            if not url.path.startswith(root.path):
                if urlsplit(value).netloc:
                    return None  # Another site on the same host (e.g. the log).
                raise ValueError(f'local URL leaves the site root {root.path}: {value}')
            return unquote(url.path[len(root.path):]) or 'index.html', url.query
    return None


def build_manifest(read, base_url):
    index = read('index.html')
    if index is None:
        raise UsageError('index.html not found in the expected source')
    page = check_site.Page(index.decode('utf-8'))
    files = {'index.html': {'path': 'index.html', 'url': base_url, 'refs': ['(site root)']}}
    problems = []
    for node in page.elements:
        attrs = node['attrs']
        where = f'index.html:{node["line"]} <{node["tag"]}>'
        values = []  # Local <a href> files count: thumbnails link to delivery WebPs.
        for attr in URL_ATTRS:
            if attrs.get(attr):
                values.append((attr, attrs[attr]))
        if attrs.get('srcset'):
            values += [('srcset', c.split()[0]) for c in attrs['srcset'].split(',') if c.split()]
        if node['tag'] == 'meta' and attrs.get('property') == 'og:image' and attrs.get('content'):
            values.append(('og:image', attrs['content']))
        for attr, value in values:
            if urlsplit(value).scheme not in ('', 'http', 'https'):
                continue
            try:
                mapped = local_path(value, base_url)
            except ValueError as error:
                problems.append(f'{where} {attr}: {error}')
                continue
            if mapped is None:
                continue  # External: never followed.
            path, query = mapped
            if path == 'index.html':
                continue
            entry = files.setdefault(path, {'path': path, 'url': None, 'refs': []})
            entry['refs'].append(f'{where} {attr}')
            # Prefer the versioned URL the page actually requests.
            if entry['url'] is None or (query and '?' not in entry['url']):
                entry['url'] = urljoin(base_url, path) + (f'?{query}' if query else '')
    for path, entry in files.items():
        body = index if path == 'index.html' else read(path)
        if body is None:
            problems.append(f'{path}: referenced but absent from the expected source')
            continue
        entry['sha256'] = hashlib.sha256(body).hexdigest()
        entry['bytes'] = len(body)
        entry['expected_types'] = list(TYPES.get(Path(path).suffix.lower(), ()))
    if problems:
        raise UsageError('; '.join(problems))
    return [files[key] for key in sorted(files, key=lambda p: (p != 'index.html', p))]


class NoRedirectOutside(HTTPRedirectHandler):
    def __init__(self, base_url):
        self.base_url = base_url

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if not newurl.startswith(self.base_url):
            raise HTTPError(newurl, code, f'redirect outside {self.base_url}: {newurl}', headers, fp)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def fetch(opener, entry, timeout):
    """Return an observation dict for one file; never raises for HTTP/network errors."""
    seen = {'url': entry['url']}
    request = Request(entry['url'], headers={'User-Agent': USER_AGENT, 'Accept-Encoding': 'identity'})
    try:
        with opener.open(request, timeout=timeout) as response:
            seen['http'] = response.status
            seen['content_type'] = response.headers.get('Content-Type', '')
            # Bounded read: one byte past the expected size proves a mismatch.
            body = response.read(entry['bytes'] + 1)
    except HTTPError as error:
        seen.update(status='http-error', http=error.code, detail=str(error.reason))
        return seen
    except (URLError, OSError, ValueError) as error:
        seen.update(status='network-error', detail=str(getattr(error, 'reason', error)))
        return seen
    seen['bytes'] = len(body)
    seen['sha256'] = hashlib.sha256(body).hexdigest()
    media = seen['content_type'].split(';')[0].strip().lower()
    if entry['expected_types'] and media not in entry['expected_types']:
        seen.update(status='wrong-type', detail=f'{media or "no Content-Type"}, expected {" or ".join(entry["expected_types"])}')
    elif seen['bytes'] != entry['bytes']:
        seen.update(status='mismatch', detail=f'{len(body)}{"+" if len(body) > entry["bytes"] else ""} bytes, expected {entry["bytes"]}')
    elif seen['sha256'] != entry['sha256']:
        seen.update(status='mismatch', detail=f'SHA-256 differs at the expected size of {len(body)} bytes')
    else:
        seen['status'] = 'match'
    return seen


def read_round(opener, entries, deadline, request_timeout):
    """Keep a fresh set of observations, including any gaps at the deadline."""
    results = {}
    for entry in entries:
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            seen = {'url': entry['url'], 'status': 'timeout', 'detail': 'deadline passed before GET'}
        else:
            seen = fetch(opener, entry, min(request_timeout, remaining))
            if time.monotonic() >= deadline:
                seen.update(status='timeout', detail='deadline passed during GET')
        results[entry['path']] = seen
    return results


def verify(manifest, base_url, deadline_seconds, interval, request_timeout, log=print):
    """Only a round covering the entire manifest can supply the receipt."""
    opener = build_opener(NoRedirectOutside(base_url))
    started = time.monotonic()
    deadline = started + deadline_seconds
    targets = manifest
    rounds = 0
    while True:
        rounds += 1
        full = len(targets) == len(manifest)
        observations = read_round(opener, targets, deadline, request_timeout)
        if full:
            results, result_round = observations, rounds
        pending = [e for e in targets if observations[e['path']]['status'] != 'match']
        label = f'round {rounds} ({"full" if full else "poll"}, {time.monotonic() - started:.0f}s)'
        if pending:
            counts = Counter(observations[e['path']]['status'] for e in pending)
            summary = ', '.join(f'{n} {s}' for s, n in sorted(counts.items()))
            log(f'{label}: {len(targets) - len(pending)}/{len(targets)} match, waiting on {summary}')
            targets = pending
            if time.monotonic() + interval >= deadline:
                break
            time.sleep(interval)
        elif full:
            log(f'{label}: all {len(manifest)} files match')
            break
        else:
            # A poll only tells us when to try the entire manifest again.
            log(f'{label}: pending files match, rechecking all {len(manifest)} files')
            targets = manifest
        if time.monotonic() >= deadline:
            break
    return results, rounds, result_round


def write_receipt(report_dir, receipt):
    report_dir.mkdir(parents=True, exist_ok=True)
    stem = f'published-{receipt["expected_commit"][:12]}-{receipt["finished"].replace(":", "").replace("-", "")}'
    json_path = report_dir / f'{stem}.json'
    json_path.write_text(json.dumps(receipt, indent=2, ensure_ascii=False) + '\n')
    lines = [
        f'# Published site check: {"PASS" if receipt["ok"] else "FAIL"}', '',
        f'- Expected commit: `{receipt["expected_commit"]}`',
        f'- Checked URL: {receipt["base_url"]}',
        f'- Started: {receipt["started"]}; finished: {receipt["finished"]}; rounds: {receipt["rounds"]}',
        f'- Result from round {receipt["result_round"]} ({"complete" if receipt["result_round_complete"] else "incomplete"})',
        f'- Files: {len(receipt["files"])}; deviations: {len(receipt["deviations"])}', '',
        receipt['scope'], '',
        '| File | Status | HTTP | Content-Type | SHA-256 (expected) |', '|---|---|---|---|---|',
    ]
    for item in receipt['files']:
        seen = item['observed']
        lines.append(f'| `{item["path"]}` | {seen["status"]} | {seen.get("http", "")} | '
                     f'{seen.get("content_type", "")} | `{item["sha256"][:16]}` |')
    if receipt['deviations']:
        lines += ['', '## Deviations', '']
        lines += [f'- `{d["path"]}` ({d["url"]}): {d["status"]} {d.get("detail", "")}'.rstrip() for d in receipt['deviations']]
    md_path = report_dir / f'{stem}.md'
    md_path.write_text('\n'.join(lines) + '\n')
    return json_path, md_path


def now():
    return datetime.now(timezone.utc).isoformat(timespec='seconds')


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--commit', required=True, help='expected commit (any git revision, e.g. origin/main); with --source only a label')
    parser.add_argument('--source', type=Path, help='read expected files from this directory instead of the git commit')
    parser.add_argument('--root', type=Path, default=ROOT, help='git repository (default: this checkout)')
    parser.add_argument('--base-url', default=DEFAULT_BASE, help=f'published site root (default {DEFAULT_BASE})')
    parser.add_argument('--timeout', type=float, default=900, help='overall deadline in seconds (default 900: Pages build + 600 s CDN max-age)')
    parser.add_argument('--interval', type=float, default=20, help='seconds between polling rounds (default 20)')
    parser.add_argument('--request-timeout', type=float, default=30, help='per-request timeout in seconds (default 30)')
    parser.add_argument('--report-dir', type=Path, help='receipt directory (default ROOT/.local/published)')
    args = parser.parse_args(argv)
    base_url = args.base_url if args.base_url.endswith('/') else args.base_url + '/'
    started = now()
    try:
        if urlsplit(base_url).scheme not in ('http', 'https'):
            raise UsageError(f'base URL must be http(s): {base_url}')
        if args.timeout <= 0 or args.interval < 0 or args.request_timeout <= 0:
            raise UsageError('timeouts must be positive and the interval non-negative')
        commit, read = source_reader(args.root, args.commit, args.source)
        manifest = build_manifest(read, base_url)
    except (UsageError, OSError, UnicodeError) as error:
        print(f'ERROR {error}', file=sys.stderr)
        return 2
    print(f'Expecting {commit} at {base_url}: {len(manifest)} files, {sum(e["bytes"] for e in manifest)} bytes')
    results, rounds, result_round = verify(manifest, base_url, args.timeout, args.interval, args.request_timeout)
    files = [{**{k: e[k] for k in ('path', 'url', 'sha256', 'bytes', 'expected_types', 'refs')},
              'observed': results[e['path']]} for e in manifest]
    deviations = [{'path': f['path'], 'url': f['url'], **{k: f['observed'].get(k) for k in ('status', 'http', 'content_type', 'detail') if f['observed'].get(k) is not None}}
                  for f in files if f['observed']['status'] != 'match']
    ok = not deviations
    receipt = {'ok': ok, 'expected_commit': commit, 'base_url': base_url, 'started': started,
               'finished': now(), 'rounds': rounds, 'timeout_seconds': args.timeout,
               'result_round': result_round, 'scope': SCOPE,
               'result_round_complete': not any(d['status'] == 'timeout' for d in deviations),
               'files': files, 'deviations': deviations}
    json_path, md_path = write_receipt(args.report_dir or args.root / '.local/published', receipt)
    for item in deviations:
        print(f'FAIL {item["path"]}: {item["status"]} {item.get("detail", "")}'.rstrip(), file=sys.stderr)
    print(f'{"PASS" if ok else "FAIL"} {len(files) - len(deviations)}/{len(files)} files match {commit[:12]} in round {result_round}')
    print(f'Receipt: {json_path}\n         {md_path}')
    return 0 if ok else 1


if __name__ == '__main__':
    sys.exit(main())
