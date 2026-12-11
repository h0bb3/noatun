"""Real CLI negative fixtures; no browser, network or private resources."""

import json
import re
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

import check_site

ROOT = Path(__file__).resolve().parents[1]


class SiteChecks(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        # Isolated public delivery files; fixtures only mutate index.html.
        for file in ROOT.iterdir():
            if file.is_file() and file.suffix in ('.html', '.js', '.ico'):
                shutil.copyfile(file, self.root / file.name)
        shutil.copytree(ROOT / 'img', self.root / 'img')
        self.html = self.root / 'index.html'

    def replace(self, before, after):
        html = self.html.read_text()
        self.assertIn(before, html)
        self.html.write_text(html.replace(before, after, 1))

    def cli(self, error):
        run = subprocess.run([sys.executable, ROOT / 'tools/check_site.py', '--root', self.root], capture_output=True, text=True)
        self.assertEqual(run.returncode, 1, run.stdout + run.stderr)
        result = json.loads((self.root / '.local/site-checks.json').read_text())
        self.assertFalse(result['ok'])
        self.assertIn(error, run.stderr)
        self.assertTrue(any(error in item for item in result['errors']), result)

    def test_missing_alternative_srcset_image(self):
        self.replace('img/great-white-640.webp 640w', 'img/missing-small.webp 640w')
        self.cli('srcset: missing local file: img/missing-small.webp')

    def test_broken_local_link(self):
        self.replace('href="img/great-white.webp"', 'href="img/missing-link.webp"')
        self.cli('href: missing local file: img/missing-link.webp')

    def test_duplicate_gallery_id(self):
        self.replace('data-gallery-id="hammerheads"', 'data-gallery-id="great-white"')
        self.cli('Duplicate gallery-id')

    def test_wrong_poster_reference(self):
        poster = re.search(r'poster="([^"]+)"', self.html.read_text()).group(1)
        self.replace(f'src="{poster}"', 'src="img/manta.jpg"')
        self.cli('exact versioned poster URL')

    def test_wrong_poster_dimensions(self):
        self.replace('width="1600" height="900"', 'width="1600" height="800"')
        self.cli('film preview: expected declared dimensions 1600 x 900')

    def test_missing_normal_anchor(self):
        self.replace('href="#about"', 'href="#missing-section"')
        self.cli('missing anchor: #missing-section')

    def test_unknown_gallery_fragment(self):
        self.replace('href="#about"', 'href="#image-unknown"')
        self.cli('unknown gallery fragment: #image-unknown')

    def test_renamed_gallery_id(self):
        self.replace('data-gallery-id="great-white"', 'data-gallery-id="new-name"')
        self.cli('Gallery IDs changed')

    def test_duplicate_dom_id(self):
        self.replace('id="about"', 'id="status"')
        self.cli('Duplicate DOM id: status')

    def test_reuses_delivery_validators_without_fetching_external_links(self):
        self.replace('href="#about"', 'href="#image-longship"')
        self.replace('href="https://bevy.org"', 'href="https://offline.invalid/unavailable"')
        with mock.patch.object(check_site.hero, 'verify_media') as verify:
            result = check_site.check_site(self.root)
        self.assertTrue(result['ok'], result['errors'])
        self.assertIn('https://offline.invalid/unavailable', result['external_urls_not_requested'])
        self.assertEqual(verify.call_args_list, [mock.call(self.root / 'img/hero.mp4', 'video'), mock.call(self.root / 'img/hero.jpg', 'poster')])

    def test_real_delivery_media_and_successful_cli(self):
        run = subprocess.run([sys.executable, ROOT / 'tools/check_site.py', '--root', self.root], capture_output=True, text=True)
        self.assertEqual(run.returncode, 0, run.stdout + run.stderr)
        self.assertTrue(json.loads((self.root / '.local/site-checks.json').read_text())['ok'])


if __name__ == '__main__':
    unittest.main()
