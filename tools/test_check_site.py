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
        # Isolated public delivery files. All mutations stay in the temporary copy.
        for file in ROOT.iterdir():
            if file.is_file() and file.suffix in ('.html', '.js', '.ico'):
                shutil.copyfile(file, self.root / file.name)
        shutil.copytree(ROOT / 'img', self.root / 'img')
        self.html = self.root / 'index.html'

    def replace(self, before, after):
        html = self.html.read_text()
        self.assertIn(before, html)
        self.html.write_text(html.replace(before, after, 1))

    def cli(self, error=None):
        run = subprocess.run([sys.executable, ROOT / 'tools/check_site.py', '--root', self.root], capture_output=True, text=True)
        self.assertEqual(run.returncode, 0 if error is None else 1, run.stdout + run.stderr)
        result = json.loads((self.root / '.local/site-checks.json').read_text())
        self.assertEqual(result['ok'], error is None)
        if error is not None:
            self.assertIn(error, run.stderr)
            self.assertTrue(any(error in item for item in result['errors']), result)
        return result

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

    def test_invalid_gallery_opener(self):
        html = self.html.read_text()
        for label, before, after, error in [
            ('unknown id', 'data-gallery-open="tholos"', 'data-gallery-open="unknown"', 'unknown data-gallery-open id: unknown'),
            ('wrong href', 'data-gallery-open="tholos" href="img/tholos.webp"', 'data-gallery-open="tholos" href="img/manta.webp"', 'data-gallery-open="tholos" href expected img/tholos.webp'),
            ('duplicate id', 'data-gallery-open="tholos" href="img/tholos.webp"', 'data-gallery-open="longship" href="img/longship.webp"', 'Duplicate data-gallery-open id'),
        ]:
            with self.subTest(label):
                self.html.write_text(html)
                self.replace(before, after)
                self.cli(error)

    def test_duplicate_dom_id(self):
        self.replace('<footer>', '<footer id="about">')
        self.cli('Duplicate DOM id: about')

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
    def encode(self, source, target, size, quality=None):
        """Write a real image with FFmpeg (libwebp or mjpeg by target suffix); never edits the checkout."""
        webp = Path(target).suffix == '.webp'
        staged = self.root / ('staged' + Path(target).suffix)
        subprocess.run(['ffmpeg', '-nostdin', '-v', 'error', '-y', '-i', self.root / source, '-vf', f'scale={size}',
                        '-frames:v', '1', '-c:v', 'libwebp' if webp else 'mjpeg',
                        *(['-quality', str(quality)] if quality is not None else []), '-f', 'webp' if webp else 'image2',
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
        result = self.cli()
        # Every gallery thumbnail, both srcset candidates and the viewer target, all decoded.
        gallery = [e for e in result['images'] if e['html'] != self.line('<img src="img/hero.jpg')]
        self.assertEqual(len(gallery), 12 * 4)
        self.assertTrue(all(e['type'] == 'webp' and (e['width'], e['height']) in ((640, 360), (1280, 720)) for e in gallery))
        pairs = result['gallery_pairs']
        self.assertCountEqual([p['id'] for p in pairs], check_site.GALLERY_IDS)
        for pair in pairs:
            name = pair['id']
            self.assertEqual(pair['html'], self.line(f'data-gallery-id="{name}"'))
            self.assertEqual(pair['files'], {'href': f'img/{name}.webp', 'src': f'img/{name}.webp',
                                             '640w': f'img/{name}-640.webp', '1280w': f'img/{name}.webp'})
            self.assertFalse(pair['errors'])
            self.assertLessEqual(pair['rgb_mae'], check_site.MAX_RGB_MAE)

    def test_gallery_references_bound_to_id(self):
        html = self.html.read_text()
        for key, before in [('href', 'href="img/shark.webp"'), ('src', 'src="img/shark.webp"'),
                            ('640w', 'img/shark-640.webp 640w'), ('1280w', 'img/shark.webp 1280w')]:
            with self.subTest(key=key):
                self.html.write_text(html)
                self.replace(before, before.replace('shark', 'manta'))
                line = self.line('data-gallery-id="shark"')
                result = self.cli(f'{line} gallery shark: {key} expected img/shark')
                self.assertFalse(any(e['errors'] for e in result['images']))
                failed = [p for p in result['gallery_pairs'] if p['errors']]
                self.assertEqual([p['id'] for p in failed], ['shark'])
                self.assertIn('img/manta', failed[0]['files'][key])
                self.assertIsNotNone(failed[0]['rgb_mae'])

    def test_consistent_files_under_wrong_gallery_ids(self):
        # Both pairs still match visually and the set of IDs is unchanged.
        self.replace('data-gallery-id="shark"', 'data-gallery-id="swap"')
        self.replace('data-gallery-id="manta"', 'data-gallery-id="shark"')
        self.replace('data-gallery-id="swap"', 'data-gallery-id="manta"')
        result = self.cli('gallery shark: href expected img/shark.webp, got img/manta.webp')
        failed = [p for p in result['gallery_pairs'] if p['errors']]
        self.assertCountEqual([p['id'] for p in failed], ['shark', 'manta'])
        self.assertTrue(all(p['rgb_mae'] <= p['max_rgb_mae'] for p in failed))

    def test_swapped_thumbnail_bytes(self):
        shark, manta = (self.root / f'img/{name}-640.webp' for name in ('shark', 'manta'))
        a, b = shark.read_bytes(), manta.read_bytes()
        shark.write_bytes(b)
        manta.write_bytes(a)
        result = self.cli('gallery shark: img/shark-640.webp vs img/shark.webp: RGB MAE')
        self.assertFalse(any(e['errors'] for e in result['images']))
        failed = [p for p in result['gallery_pairs'] if p['errors']]
        self.assertCountEqual([p['id'] for p in failed], ['shark', 'manta'])
        for pair in failed:
            self.assertEqual(pair['html'], self.line(f'data-gallery-id="{pair["id"]}"'))
            self.assertGreater(pair['rgb_mae'], pair['max_rgb_mae'])
            self.assertEqual(len(pair['errors']), 1)
            self.assertIn('exceeds', pair['errors'][0])

    def test_gallery_requires_both_widths_and_local_delivery_files(self):
        self.replace('img/shark-640.webp 640w, ', '')
        self.replace('src="img/manta.webp"', 'src="https://offline.invalid/img/manta.webp"')
        result = self.cli('gallery shark: expected 640w and 1280w')
        self.assertIn('https://offline.invalid/img/manta.webp', result['external_urls_not_requested'])
        pairs = {p['id']: p for p in result['gallery_pairs']}
        self.assertIsNone(pairs['shark']['rgb_mae'])
        self.assertIn('src expected img/manta.webp', pairs['manta']['errors'][0])

    def test_reordered_gallery_and_resolved_urls(self):
        lines = self.html.read_text().splitlines(keepends=True)
        a, b = (next(i for i, line in enumerate(lines) if f'data-gallery-id="{name}"' in line)
                for name in ('shark', 'manta'))
        lines[a], lines[b] = lines[b], lines[a]
        self.html.write_text(''.join(lines))
        self.replace('href="img/shark.webp"', f'href="{check_site.BASE}img/shark.webp?v=1"')
        self.replace('src="img/shark.webp"', 'src="./img/%73hark.webp"')
        self.replace('img/shark-640.webp 640w, img/shark.webp 1280w',
                     '/noatun/img/shark.webp 1280w, img/shark-640.webp?v=2 640w')
        self.cli()

    def test_recompressed_thumbnails(self):
        for quality in (35, 60, 90):
            with self.subTest(quality=quality):
                for name in check_site.GALLERY_IDS:
                    self.encode(f'img/{name}.webp', f'img/{name}-640.webp', '640:360', quality)
                result = self.cli()
                self.assertEqual(len(result['gallery_pairs']), 12)
                self.assertTrue(all(p['rgb_mae'] <= p['max_rgb_mae'] for p in result['gallery_pairs']))

    def test_all_cross_pairs_exceed_tolerance(self):
        def sample(name):
            return check_site.probe_image(self.root / f'img/{name}.webp')['sample']
        large = {name: sample(name) for name in check_site.GALLERY_IDS}
        for name in large:
            small = sample(f'{name}-640')
            for other, pixels in large.items():
                if name != other:
                    with self.subTest(small=name, large=other):
                        self.assertGreater(check_site.rgb_mae(small, pixels), check_site.MAX_RGB_MAE)


def run_errors(root):
    return '\n'.join(json.loads((root / '.local/site-checks.json').read_text())['errors'])


if __name__ == '__main__':
    unittest.main()
