"""check_published.py against a local HTTP fixture; no internet or real Pages."""

from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
import unittest
from unittest import mock

import check_published

ROOT = Path(__file__).resolve().parents[1]
TOOL = ROOT / 'tools/check_published.py'
INDEX = b'''<!doctype html><html><head>
<link rel="icon" href="favicon.ico"><link rel="stylesheet" href="site.css">
<meta property="og:image" content="https://h0bb3.github.io/noatun/img/hero.jpg?v=1">
</head><body><a href="#x" id="x">self</a>
<a href="https://youtu.be/example">external</a><a href="https://h0bb3.github.io/log/">log</a>
<video poster="img/hero.jpg?v=1"><source data-src="img/hero.mp4?v=2" type="video/mp4"></video>
<a href="img/a.webp"><img src="img/a.webp" srcset="img/a-640.webp 640w, img/a.webp 1280w"></a>
<script src="app.js" defer></script></body></html>
'''
FILES = {'index.html': INDEX, 'favicon.ico': b'\0\0\1\0ico', 'site.css': b'body{}', 'app.js': b'void 0;',
         'img/hero.jpg': b'\xff\xd8jpeg', 'img/hero.mp4': b'\0\0\0\x18ftypmp4' + bytes(4096),
         'img/a.webp': b'RIFFwebp-big', 'img/a-640.webp': b'RIFFwebp-small',
         'img/unused-original.jpg': b'\xff\xd8never requested'}
TYPES = {'.html': 'text/html; charset=utf-8', '.ico': 'image/vnd.microsoft.icon', '.css': 'text/css',
         '.js': 'application/javascript; charset=utf-8', '.jpg': 'image/jpeg', '.mp4': 'video/mp4',
         '.webp': 'image/webp'}
NOT_FOUND = b'<!doctype html><title>404</title>'
OLD_INDEX = INDEX.replace(b'app.js', b'old.js')
FILM = '/noatun/img/hero.mp4?v=2'
FULL_ROUND = ['/noatun/', '/noatun/app.js', '/noatun/favicon.ico', '/noatun/img/a-640.webp',
              '/noatun/img/a.webp', '/noatun/img/hero.jpg?v=1', FILM, '/noatun/site.css']


class Site:
    """Serves FILES under /noatun/; tests override per-path behaviour."""

    def __init__(self):
        self.files = dict(FILES)
        self.types = {}
        self.missing = set()
        self.stale_until = {}  # path -> (stale body, number of stale responses)
        self.after_get = None  # Change the site after choosing a response, before the next GET.
        self.requests = []
        self.lock = threading.Lock()
        site = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def do_GET(self):
                path = self.path.split('?')[0]
                with site.lock:
                    site.requests.append(self.path)
                    rel = path[len('/noatun/'):] if path.startswith('/noatun/') else None
                    rel = 'index.html' if rel == '' else rel
                    body, ctype, code = NOT_FOUND, 'text/html', 404
                    if rel in site.files and rel not in site.missing:
                        body, code = site.files[rel], 200
                        ctype = site.types.get(rel, TYPES[Path(rel).suffix])
                        if rel in site.stale_until and site.stale_until[rel][1] > 0:
                            old, left = site.stale_until[rel]
                            site.stale_until[rel] = (old, left - 1)
                            body = old
                    if site.after_get:
                        site.after_get(rel)
                self.send_response(code)
                self.send_header('Content-Type', ctype)
                self.send_header('Content-Length', str(len(body)))
                self.end_headers()
                self.wfile.write(body)

        self.server = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.base = f'http://127.0.0.1:{self.server.server_port}/noatun/'

    def close(self):
        self.server.shutdown()
        self.server.server_close()


class PublishedChecks(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.tmp = Path(temporary.name)
        self.source = self.tmp / 'source'
        for rel, body in FILES.items():
            (self.source / rel).parent.mkdir(parents=True, exist_ok=True)
            (self.source / rel).write_bytes(body)
        self.site = Site()
        self.addCleanup(self.site.close)

    def run_tool(self, *extra, timeout='1.5'):
        run = subprocess.run([sys.executable, TOOL, '--commit', 'fixture-commit', '--source', self.source,
                              '--base-url', self.site.base, '--report-dir', self.tmp / 'receipts',
                              '--timeout', timeout, '--interval', '0.2', '--request-timeout', '2', *extra],
                             capture_output=True, text=True, timeout=60)
        receipts = sorted((self.tmp / 'receipts').glob('*.json')) if (self.tmp / 'receipts').exists() else []
        receipt = json.loads(receipts[-1].read_text()) if receipts else None
        return run, receipt

    def deviation(self, receipt, path):
        return next(d for d in receipt['deviations'] if d['path'] == path)

    def markdown(self):
        return next((self.tmp / 'receipts').glob('*.md')).read_text()

    def test_healthy_set_passes_with_receipt(self):
        run, receipt = self.run_tool()
        self.assertEqual(run.returncode, 0, run.stdout + run.stderr)
        self.assertTrue(receipt['ok'])
        self.assertEqual(receipt['expected_commit'], 'fixture-commit')
        self.assertEqual(receipt['base_url'], self.site.base)
        self.assertTrue(receipt['started'] and receipt['finished'])
        paths = {f['path'] for f in receipt['files']}
        self.assertEqual(paths, {'index.html', 'favicon.ico', 'site.css', 'app.js', 'img/hero.jpg',
                                 'img/hero.mp4', 'img/a.webp', 'img/a-640.webp'})
        self.assertEqual(receipt['deviations'], [])
        hero = next(f for f in receipt['files'] if f['path'] == 'img/hero.jpg')
        self.assertTrue(hero['url'].endswith('img/hero.jpg?v=1'))  # og:image mapped to the base URL.
        # Only the page's own files were requested: no external link, no unused original.
        self.assertFalse(any('unused-original' in r for r in self.site.requests))
        self.assertTrue(all(r.startswith('/noatun/') for r in self.site.requests))
        self.assertEqual(self.site.requests, FULL_ROUND)
        self.assertEqual(receipt['rounds'], 1)
        self.assertEqual(receipt['result_round'], 1)
        self.assertTrue(receipt['result_round_complete'])
        self.assertIn('# Published site check: PASS', self.markdown())
        self.assertIn('Result from round 1 (complete)', self.markdown())
        self.assertIn(receipt['scope'], self.markdown())

    def test_stale_index_times_out_nonzero(self):
        self.site.files['index.html'] = OLD_INDEX
        run, receipt = self.run_tool()
        self.assertEqual(run.returncode, 1, run.stdout)
        self.assertFalse(receipt['ok'])
        self.assertEqual(self.deviation(receipt, 'index.html')['status'], 'mismatch')
        self.assertGreater(receipt['rounds'], 1)  # Polled until the deadline.
        self.assertIn('FAIL index.html: mismatch', run.stderr)

    def test_stale_asset(self):
        self.site.files['img/a-640.webp'] = b'RIFFwebp-old-small'
        run, receipt = self.run_tool()
        self.assertEqual(run.returncode, 1)
        self.assertEqual([d['path'] for d in receipt['deviations']], ['img/a-640.webp'])
        self.assertEqual(receipt['deviations'][0]['status'], 'mismatch')

    def test_missing_file_404(self):
        self.site.missing.add('app.js')
        run, receipt = self.run_tool()
        self.assertEqual(run.returncode, 1)
        self.assertEqual(self.deviation(receipt, 'app.js')['http'], 404)
        self.assertEqual(self.deviation(receipt, 'app.js')['status'], 'http-error')

    def test_html_served_instead_of_image(self):
        self.site.files['img/a.webp'] = NOT_FOUND
        self.site.types['img/a.webp'] = 'text/html; charset=utf-8'
        run, receipt = self.run_tool()
        self.assertEqual(run.returncode, 1)
        self.assertEqual(self.deviation(receipt, 'img/a.webp')['status'], 'wrong-type')

    def test_right_bytes_wrong_mime(self):
        self.site.types['img/hero.mp4'] = 'application/octet-stream'
        run, receipt = self.run_tool()
        self.assertEqual(run.returncode, 1)
        item = self.deviation(receipt, 'img/hero.mp4')
        self.assertEqual(item['status'], 'wrong-type')
        self.assertIn('expected video/mp4', item['detail'])

    def test_first_stale_then_correct_passes(self):
        self.site.stale_until['index.html'] = (OLD_INDEX, 2)
        self.site.stale_until['img/hero.mp4'] = (b'old film', 1)
        run, receipt = self.run_tool(timeout='20')
        self.assertEqual(run.returncode, 0, run.stdout + run.stderr)
        self.assertEqual(receipt['rounds'], 4)
        self.assertEqual(receipt['result_round'], 4)
        self.assertIn('waiting on', run.stdout)
        self.assertEqual(self.site.requests, FULL_ROUND + ['/noatun/', FILM, '/noatun/'] + FULL_ROUND)

    def switch_versions(self, stabilize=False):
        # Never serve the right index and film together until explicitly stabilized.
        film = 'img/hero.mp4'
        self.site.files[film] = b'old film'

        def switch(path):
            if path == film and self.site.files[film] != FILES[film]:
                self.site.files.update({film: FILES[film], 'index.html': OLD_INDEX})
            elif stabilize and path == 'index.html':
                self.site.files[path] = INDEX

        self.site.after_get = switch

    def test_mixed_versions_never_pass(self):
        self.switch_versions()
        run, receipt = self.run_tool()
        self.assertEqual(run.returncode, 1, run.stdout + run.stderr)
        self.assertFalse(receipt['ok'])
        self.assertEqual(receipt['result_round'], 3)
        self.assertTrue(receipt['result_round_complete'])
        self.assertGreater(receipt['rounds'], 3)
        self.assertEqual(self.site.requests, FULL_ROUND + [FILM] + FULL_ROUND + ['/noatun/'] * (receipt['rounds'] - 3))
        self.assertEqual([(d['path'], d['status']) for d in receipt['deviations']], [('index.html', 'mismatch')])
        self.assertIn('SHA-256 differs', receipt['deviations'][0]['detail'])
        md = self.markdown()
        self.assertIn('# Published site check: FAIL', md)
        self.assertIn('Result from round 3 (complete)', md)
        self.assertIn(f'- `index.html` ({self.site.base}): mismatch SHA-256 differs', md)
        self.assertIn('| `img/hero.mp4` | match | 200 | video/mp4 |', md)

    def test_mixed_versions_must_stabilize_for_a_full_round(self):
        self.switch_versions(stabilize=True)
        run, receipt = self.run_tool(timeout='20')
        self.assertEqual(run.returncode, 0, run.stdout + run.stderr)
        self.assertEqual(self.site.requests, FULL_ROUND + [FILM] + FULL_ROUND + ['/noatun/'] + FULL_ROUND)
        self.assertEqual(receipt['rounds'], 5)
        self.assertEqual(receipt['result_round'], 5)
        self.assertTrue(receipt['result_round_complete'])
        self.assertEqual(receipt['deviations'], [])
        self.assertIn('Result from round 5 (complete)', self.markdown())
        self.assertNotIn('## Deviations', self.markdown())

    def test_deadline_interrupts_recheck_without_reusing_old_matches(self):
        self.site.stale_until['img/hero.mp4'] = (b'old film', 1)
        # A real GET returns the right index, but too late for the new full round.
        with mock.patch.object(check_published, 'time') as clock, mock.patch('sys.stdout'), mock.patch('sys.stderr'):
            clock.monotonic.return_value = 0

            def advance(path):
                if path == 'index.html' and self.site.requests.count('/noatun/') == 2:
                    clock.monotonic.return_value = 10

            self.site.after_get = advance
            code = check_published.main(['--commit', 'fixture-commit', '--source', str(self.source),
                                         '--base-url', self.site.base, '--report-dir', str(self.tmp / 'receipts'),
                                         '--timeout', '10', '--interval', '1'])
        self.assertEqual(code, 1)
        clock.sleep.assert_called_once_with(1)
        self.assertEqual(self.site.requests, FULL_ROUND + [FILM, '/noatun/'])
        receipt = json.loads(next((self.tmp / 'receipts').glob('*.json')).read_text())
        self.assertEqual(receipt['rounds'], 3)
        self.assertEqual(receipt['result_round'], 3)
        self.assertFalse(receipt['result_round_complete'])
        self.assertEqual([d['status'] for d in receipt['deviations']], ['timeout'] * len(FULL_ROUND))
        self.assertIn('during GET', self.deviation(receipt, 'index.html')['detail'])
        self.assertIn('before GET', self.deviation(receipt, 'app.js')['detail'])
        self.assertIn('Result from round 3 (incomplete)', self.markdown())
        self.assertIn('timeout', self.markdown())

    def test_unreachable_site_is_bounded(self):
        port = self.site.server.server_port
        self.site.close()
        # Windows can spend the whole second connecting to one closed port.
        # Budget one complete round so every file sees a network error.
        run = subprocess.run([sys.executable, TOOL, '--commit', 'x', '--source', self.source,
                              '--base-url', f'http://127.0.0.1:{port}/noatun/', '--report-dir', self.tmp / 'r',
                              '--timeout', '1', '--request-timeout', '0.05', '--interval', '1'],
                             capture_output=True, text=True, timeout=60)
        self.assertEqual(run.returncode, 1)
        receipt = json.loads(next((self.tmp / 'r').glob('*.json')).read_text())
        self.assertEqual(len(receipt['deviations']), len(FULL_ROUND))
        self.assertTrue(all(d['status'] == 'network-error' for d in receipt['deviations']))

    def test_missing_referenced_source_file_is_usage_error(self):
        (self.source / 'app.js').unlink()
        run, receipt = self.run_tool()
        self.assertEqual(run.returncode, 2)
        self.assertIsNone(receipt)
        self.assertIn('app.js: referenced but absent', run.stderr)
        self.assertEqual(self.site.requests, [])

    def test_git_commit_manifest_matches_checkout(self):
        # Reads expected files from git, so the real page's manifest resolves.
        sha, read = check_published.source_reader(ROOT, 'HEAD', None)
        manifest = check_published.build_manifest(read, check_published.DEFAULT_BASE)
        paths = {e['path'] for e in manifest}
        self.assertIn('img/hero.mp4', paths)
        self.assertIn('gallery-history.js', paths)
        self.assertFalse(any(p.endswith('.jpg') and p != 'img/hero.jpg' for p in paths),
                         'unreferenced JPEG originals must not be downloaded')
        self.assertEqual(len(sha), 40)


if __name__ == '__main__':
    unittest.main()
