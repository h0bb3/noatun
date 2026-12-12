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
        self.assertEqual(verify.call_args_list, [mock.call(self.root / 'img/hero.mp4', 'video'), mock.call(self.root / 'img/hero.jpg', 'poster'),
                                                 mock.call(self.root / 'img/hero-540.mp4', 'mobile')])

    # t287: the phone film must come first, behind its media query, and be versioned.
    def test_phone_film_source_order_and_media(self):
        html = self.html.read_text()
        phone = re.search(r'<source data-src="img/hero-540\.mp4[^>]*>\n?\s*', html).group(0)
        for label, before, after, error in [
            ('missing media', f'media="{check_site.MOBILE_MEDIA}"', '', 'img/hero-540.mp4 (media='),
            ('reordered', phone, '', 'Expected two hero sources'),
            ('stale hash', 'hero-540.mp4?v=', 'hero-540.mp4?v=0', 'current content hashes'),
        ]:
            with self.subTest(label):
                self.html.write_text(html)
                if label == 'reordered':
                    self.replace(phone, '')
                    self.replace('</video>', phone + '</video>')
                    error = 'img/hero-540.mp4 (media='
                else:
                    self.replace(before, after)
                self.cli(error)

    # t261: decoded gallery images, srcset widths and proportions.
    def encode(self, source, target, size):
        """Write a real image with FFmpeg (libwebp or mjpeg by target suffix); never edits the checkout."""
        webp = Path(target).suffix == '.webp'
        staged = self.root / ('staged' + Path(target).suffix)
        subprocess.run(['ffmpeg', '-nostdin', '-v', 'error', '-y', '-i', self.root / source, '-vf', f'scale={size}',
                        '-frames:v', '1', '-c:v', 'libwebp' if webp else 'mjpeg', '-f', 'webp' if webp else 'image2',
                        staged], check=True)
        staged.replace(self.root / target)

    def line(self, text):
        # Line numbers follow index.html, so edits above the gallery don't break the fixtures.
        lines = (self.root / 'index.html').read_text().splitlines()
        return 'index.html:%d' % next(i for i, line in enumerate(lines, 1) if text in line)

    def image_errors(self, file):
        result = json.loads((self.root / '.local/site-checks.json').read_text())
        return [entry for entry in result['images'] if entry['file'] == file and entry['errors']]

    def test_truncated_gallery_image(self):
        image = self.root / 'img/orca-640.webp'
        image.write_bytes(image.read_bytes()[:len(image.read_bytes()) // 2])
        self.cli('img/orca-640.webp: full decode failed')
        entries = self.image_errors('img/orca-640.webp')
        self.assertEqual({(e['html'], e['attribute']) for e in entries}, {(self.line('data-gallery-id="orca"'), 'srcset[0]')})

    def test_wrong_encoding_behind_extension(self):
        self.encode('img/manta-640.webp', 'fixture.jpg', '640:360')
        shutil.copyfile(self.root / 'fixture.jpg', self.root / 'img/manta-640.webp')
        self.cli('img/manta-640.webp: encoded as mjpeg, expected webp for .webp')
        self.assertIn('file signature does not match .webp', run_errors(self.root))

    def test_wrong_viewer_and_thumbnail_proportion(self):
        self.encode('img/whale.webp', 'img/whale.webp', '1280:800')
        self.cli('img/whale.webp: natural 1280 x 800 does not keep declared 1280 x 720 proportion')
        attributes = {e['attribute'] for e in self.image_errors('img/whale.webp')}
        self.assertEqual(attributes, {'src', 'srcset[1]', 'href (viewer image)'})

    def test_descriptor_mismatch_with_correct_proportion(self):
        self.encode('img/shark-640.webp', 'img/shark-640.webp', '600:338')
        self.cli('srcset[0]: img/shark-640.webp: descriptor 640w but natural width is 600px')

    def test_wrong_later_srcset_candidate(self):
        self.replace('img/reef-640.webp 640w, img/reef.webp 1280w', 'img/reef-640.webp 640w, img/reef-640.webp 1280w')
        self.cli(self.line('img/reef-640.webp 640w') + ' <img> srcset[1]: img/reef-640.webp: descriptor 1280w but natural width is 640px')

    def test_viewer_image_must_be_declared_delivery_size(self):
        self.replace('href="img/night.webp"', 'href="img/night-640.webp"')
        self.cli('href (viewer image): img/night-640.webp: viewer image is 640 x 360, expected declared 1280 x 720')

    def test_object_fit_cropping_is_not_a_size_error(self):
        # Display-box CSS changes must not affect natural-size checks.
        self.replace('aspect-ratio: 16 / 9; object-fit: cover;', 'aspect-ratio: 1 / 1; object-fit: cover;')
        with mock.patch.object(check_site.hero, 'verify_media'):
            result = check_site.check_site(self.root)
        self.assertTrue(result['ok'], result['errors'])

    def test_real_delivery_media_and_successful_cli(self):
        run = subprocess.run([sys.executable, ROOT / 'tools/check_site.py', '--root', self.root], capture_output=True, text=True)
        self.assertEqual(run.returncode, 0, run.stdout + run.stderr)
        result = json.loads((self.root / '.local/site-checks.json').read_text())
        self.assertTrue(result['ok'])
        # Every gallery thumbnail, both srcset candidates and the viewer target, all decoded.
        gallery = [e for e in result['images'] if e['html'] != self.line('<img src="img/hero.jpg')]
        self.assertEqual(len(gallery), 12 * 4)
        self.assertTrue(all(e['type'] == 'webp' and (e['width'], e['height']) in ((640, 360), (1280, 720)) for e in gallery))


def run_errors(root):
    return '\n'.join(json.loads((root / '.local/site-checks.json').read_text())['errors'])


if __name__ == '__main__':
    unittest.main()
