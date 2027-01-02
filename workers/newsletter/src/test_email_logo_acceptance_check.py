import json
import struct
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

_SRC_DIR = Path(__file__).resolve().parent
if str(_SRC_DIR) not in sys.path:
    sys.path.insert(0, str(_SRC_DIR))

from email_logo_acceptance_check import (  # noqa: E402
    DEFAULT_EXPECTED_LOGO_HOST,
    PNG_SIGNATURE,
    check_colour_pairs,
    check_email_logo_html,
    check_email_template_file,
    contrast_ratio,
    extract_html_colour_pairs,
    extract_visible_text,
    inspect_png_header,
    is_valid_logo_url,
)

EMAIL_TEMPLATE = _SRC_DIR / "email.ts"


class EmailLogoAcceptanceTests(unittest.TestCase):
    def test_contrast_flags_below_4_5_and_passes_above(self):
        ok = check_email_logo_html(
            '<table><tr><td><img src="https://theairesourcehub.com/logo-email.png" width="36" height="36" alt=""> The AI Resource Hub</td></tr></table>',
            "The AI Resource Hub",
            "#111827",
            "#FFFFFF",
        )
        self.assertTrue(ok["ok"])
        self.assertGreaterEqual(ok["contrast_ratio"], 4.5)

        low = check_email_logo_html(
            '<img src="https://theairesourcehub.com/logo-email.png" alt=""><span>The AI Resource Hub</span>',
            "The AI Resource Hub",
            "#767676",
            "#F5F5F5",
        )
        self.assertFalse(low["ok"])
        self.assertTrue(any(i.startswith("CONTRAST_BELOW_AA_NORMAL:") for i in low["issues"]))
        self.assertTrue(low["has_live_brand_text"])

    def test_old_brand_orange_fails_and_new_brand_rust_passes(self):
        old_ratio = contrast_ratio("#b4561f", "#f6f0e3")
        self.assertAlmostEqual(old_ratio, 4.308878, places=4)
        self.assertEqual(round(old_ratio, 2), 4.31)
        self.assertLess(old_ratio, 4.5)

        new_ratio = contrast_ratio("#ab521d", "#f6f0e3")
        self.assertAlmostEqual(new_ratio, 4.674082, places=4)
        self.assertEqual(round(new_ratio, 2), 4.67)
        self.assertGreaterEqual(new_ratio, 4.5)

        self.assertGreaterEqual(contrast_ratio("#ab521d", "#ffffff"), 4.5)

    def test_unrounded_boundary_below_4_5_still_fails(self):
        # #af541e on #f6f0e3 is 4.499587:1 (rounds to 4.50 but is strictly below 4.5).
        raw = contrast_ratio("#af541e", "#f6f0e3")
        self.assertEqual(round(raw, 2), 4.5)
        self.assertLess(raw, 4.5)
        res = check_email_logo_html(
            '<img src="https://theairesourcehub.com/logo-email.png" alt=""><span>The AI Resource Hub</span>',
            "The AI Resource Hub",
            "#af541e",
            "#f6f0e3",
        )
        self.assertFalse(res["ok"])
        self.assertTrue(any(i.startswith("CONTRAST_BELOW_AA_NORMAL:4.499") for i in res["issues"]))

    def test_missing_brand_text_rejected(self):
        res = check_email_logo_html(
            '<img src="https://theairesourcehub.com/logo-email.png" alt="">',
            "The AI Resource Hub",
            "#111827",
            "#FFFFFF",
        )
        self.assertIn("MISSING_LIVE_BRAND_TEXT", res["issues"])

    def test_hidden_and_non_rendered_brand_text_ignored(self):
        hidden_cases = [
            '<head><title>The AI Resource Hub</title></head><body><img src="https://theairesourcehub.com/logo-email.png" alt=""></body>',
            '<title>The AI Resource Hub</title><img src="https://theairesourcehub.com/logo-email.png" alt="">',
            '<style>.x{content:"The AI Resource Hub"}</style><img src="https://theairesourcehub.com/logo-email.png" alt="">',
            '<script>const b = "The AI Resource Hub";</script><img src="https://theairesourcehub.com/logo-email.png" alt="">',
            '<!-- The AI Resource Hub --><img src="https://theairesourcehub.com/logo-email.png" alt="">',
            '<img src="https://theairesourcehub.com/logo-email.png" alt=""><span style="display: none !important;">The AI Resource Hub</span>',
            '<img src="https://theairesourcehub.com/logo-email.png" alt=""><span style="visibility:hidden">The AI Resource Hub</span>',
            '<img src="https://theairesourcehub.com/logo-email.png" alt=""><span hidden>The AI Resource Hub</span>',
            '<img src="https://theairesourcehub.com/logo-email.png" alt=""><span aria-hidden="true">The AI Resource Hub</span>',
            '<img src="https://theairesourcehub.com/logo-email.png" alt=""><span style="opacity:0">The AI Resource Hub</span>',
            '<img src="https://theairesourcehub.com/logo-email.png" alt=""><span style="font-size:0px">The AI Resource Hub</span>',
            # Stray close tag must not break out of hidden parent container.
            '<div style="display:none"></span>The AI Resource Hub</div><img src="https://theairesourcehub.com/logo-email.png" alt="">',
        ]
        for html in hidden_cases:
            with self.subTest(html=html):
                res = check_email_logo_html(html, "The AI Resource Hub", "#111827", "#FFFFFF")
                self.assertFalse(res["has_live_brand_text"])
                self.assertIn("MISSING_LIVE_BRAND_TEXT", res["issues"])

    def test_commented_or_hidden_logo_image_rejected(self):
        for html in (
            '<!-- <img src="https://theairesourcehub.com/logo-email.png" alt=""> --><span>The AI Resource Hub</span>',
            '<img src="https://theairesourcehub.com/logo-email.png" style="display:none" alt=""><span>The AI Resource Hub</span>',
            '<div hidden><img src="https://theairesourcehub.com/logo-email.png" alt=""></div><span>The AI Resource Hub</span>',
        ):
            with self.subTest(html=html):
                res = check_email_logo_html(html, "The AI Resource Hub", "#111827", "#FFFFFF")
                self.assertFalse(res["has_logo_img"])
                self.assertIn("MISSING_EMAIL_LOGO_IMG", res["issues"])

    def test_visible_text_with_entities_and_mixed_hidden(self):
        html = '<head><title>Ignored</title></head><body><span hidden>Secret</span><p>The AI Resource &amp; Hub</p></body>'
        self.assertEqual(extract_visible_text(html), "The AI Resource & Hub")

    def test_check_colour_pairs_reports_all_failures(self):
        report = check_colour_pairs([
            ("body", "#1d1915", "#f6f0e3"),
            ("old-brand", "#b4561f", "#f6f0e3"),
            ("cta", "#fffaf0", "#1d1915"),
        ])
        self.assertFalse(report["ok"])
        self.assertEqual(len(report["results"]), 3)
        self.assertEqual([f["label"] for f in report["failures"]], ["old-brand"])

    def test_extract_html_colour_pairs_inherits_and_ignores_border(self):
        html = (
            '<body style="background:#f6f0e3;">'
            '<hr style="border-top:1px solid #d9cfbd;">'
            '<p style="color:#6b6155;">Muted</p>'
            '<a style="background:#1d1915;color:#fffaf0;">CTA</a>'
            '</body>'
        )
        pairs = {(p["fg"], p["bg"]) for p in extract_html_colour_pairs(html)}
        self.assertEqual(pairs, {("#6b6155", "#f6f0e3"), ("#fffaf0", "#1d1915")})

    def test_actual_email_ts_template_passes_all_pairs(self):
        self.assertTrue(EMAIL_TEMPLATE.is_file(), f"Expected template at {EMAIL_TEMPLATE}")
        source = EMAIL_TEMPLATE.read_text(encoding="utf-8")
        self.assertNotIn("#b4561f", source.lower(), "legacy low-contrast #b4561f still present in email.ts")
        self.assertEqual(source.lower().count("#ab521d"), 2)

        report = check_email_template_file(EMAIL_TEMPLATE)
        self.assertTrue(report["ok"], f"Unexpected issues: {report['issues']}")
        self.assertEqual(report["body_background"], "#f6f0e3")
        self.assertTrue(report["has_logo_img"])
        self.assertTrue(report["has_live_brand_text"])
        self.assertTrue(report["has_color_scheme_meta"])
        checked = {(p["fg"], p["bg"]): p for p in report["colour_pairs"]}
        for expected_pair in (
            ("#1d1915", "#f6f0e3"),
            ("#3b342d", "#f6f0e3"),
            ("#6b6155", "#f6f0e3"),
            ("#ab521d", "#f6f0e3"),
            ("#fffaf0", "#1d1915"),
        ):
            self.assertIn(expected_pair, checked)
            self.assertGreaterEqual(checked[expected_pair]["ratio_exact"], 4.5)
        self.assertEqual(checked[("#ab521d", "#f6f0e3")]["ratio"], 4.67)
        self.assertEqual(checked[("#ab521d", "#f6f0e3")]["occurrences"], 2)

    def test_template_reverted_to_b4561f_fails(self):
        source = EMAIL_TEMPLATE.read_text(encoding="utf-8")
        reverted = source.replace("#ab521d", "#b4561f")
        with tempfile.TemporaryDirectory() as td:
            bad = Path(td) / "email.ts"
            bad.write_text(reverted, encoding="utf-8")
            report = check_email_template_file(bad)
            self.assertFalse(report["ok"])
            self.assertTrue(
                any(i.startswith("CONTRAST_BELOW_AA_NORMAL:#b4561f_on_#f6f0e3:4.308") for i in report["issues"]),
                report["issues"],
            )

    def test_cli_template_exit_codes(self):
        script = _SRC_DIR / "email_logo_acceptance_check.py"
        ok_proc = subprocess.run(
            [sys.executable, str(script), "--template", str(EMAIL_TEMPLATE), "--json"],
            capture_output=True,
            text=True,
        )
        self.assertEqual(ok_proc.returncode, 0, ok_proc.stderr)
        payload = json.loads(ok_proc.stdout)
        self.assertTrue(payload["ok"])

        with tempfile.TemporaryDirectory() as td:
            bad = Path(td) / "email.ts"
            bad.write_text(EMAIL_TEMPLATE.read_text(encoding="utf-8").replace("#ab521d", "#b4561f"), encoding="utf-8")
            bad_proc = subprocess.run(
                [sys.executable, str(script), "--template", str(bad)],
                capture_output=True,
                text=True,
            )
            self.assertEqual(bad_proc.returncode, 1)

    def test_png_header_inspection(self):
        ihdr = struct.pack(">I", 13) + b"IHDR" + struct.pack(">II", 192, 192) + b"\x08\x06\x00\x00\x00"
        res = inspect_png_header(PNG_SIGNATURE + ihdr)
        self.assertEqual(res, {"valid": True, "width": 192, "height": 192})
        self.assertFalse(inspect_png_header(b"not-a-png")["valid"])
        zero = struct.pack(">I", 13) + b"IHDR" + struct.pack(">II", 0, 192) + b"\x08\x06\x00\x00\x00"
        self.assertFalse(inspect_png_header(PNG_SIGNATURE + zero)["valid"])
        bad_len = struct.pack(">I", 12) + b"IHDR" + struct.pack(">II", 192, 192) + b"\x08\x06\x00\x00\x00"
        self.assertFalse(inspect_png_header(PNG_SIGNATURE + bad_len)["valid"])

    def test_known_wcag_black_white(self):
        self.assertAlmostEqual(contrast_ratio("#000000", "#FFFFFF"), 21.0, places=2)


    def test_logo_url_requires_https_and_expected_host_and_path(self):
        self.assertEqual(DEFAULT_EXPECTED_LOGO_HOST, "theairesourcehub.com")
        self.assertTrue(is_valid_logo_url("https://theairesourcehub.com/logo-email.png"))
        self.assertTrue(is_valid_logo_url("HTTPS://THEAIRESOURCEHUB.COM/logo-email.png"))
        self.assertTrue(is_valid_logo_url("https://cdn.example.org/logo-email.png", expected_host="cdn.example.org"))

        bad_urls = [
            "/logo-email.png",
            "logo-email.png",
            "./logo-email.png",
            "//theairesourcehub.com/logo-email.png",
            "http://theairesourcehub.com/logo-email.png",
            "https://example.invalid/logo-email.png",
            "https://evil-theairesourcehub.com/logo-email.png",
            "https://theairesourcehub.com.evil.com/logo-email.png",
            "https://theairesourcehub.com@evil.example/logo-email.png",
            "https://user:pass@theairesourcehub.com/logo-email.png",
            "https://theairesourcehub.com:8443/logo-email.png",
            "https://theairesourcehub.com:99999/logo-email.png",
            "https://theairesourcehub.com/static/logo-email.png",
            "https://theairesourcehub.com/logo-email.png?v=1",
            "https://theairesourcehub.com/logo-email.png#top",
            "https://theairesourcehub.com\\@evil.example/logo-email.png",
            "https://theairesourcehub.com/logo-email.png.svg",
            "data:image/png;base64,iVBORw0KGgo=",
            "",
        ]
        for bad in bad_urls:
            with self.subTest(bad=bad):
                self.assertFalse(is_valid_logo_url(bad))
                html = f'<img src="{bad}" width="36" height="36" alt=""><span>The AI Resource Hub</span>'
                res = check_email_logo_html(html, "The AI Resource Hub", "#111827", "#FFFFFF")
                self.assertFalse(res["ok"])
                self.assertFalse(res["has_logo_img"])
                self.assertIn("MISSING_EMAIL_LOGO_IMG", res["issues"])
                if "logo-email.png" in bad.lower():
                    self.assertTrue(
                        any(i.startswith("INVALID_EMAIL_LOGO_URL:") for i in res["issues"]),
                        f"expected INVALID_EMAIL_LOGO_URL for {bad}, got {res['issues']}",
                    )

    def test_template_rejects_relative_or_wrong_host_logo_url(self):
        source = EMAIL_TEMPLATE.read_text(encoding="utf-8")
        for replacement in ("/logo-email.png", "https://example.invalid/logo-email.png"):
            with self.subTest(replacement=replacement), tempfile.TemporaryDirectory() as td:
                bad = Path(td) / "email.ts"
                bad.write_text(source.replace("https://theairesourcehub.com/logo-email.png", replacement), encoding="utf-8")
                report = check_email_template_file(bad)
                self.assertFalse(report["ok"])
                self.assertFalse(report["has_logo_img"])
                self.assertIn("MISSING_EMAIL_LOGO_IMG", report["issues"])
                self.assertIn(f"INVALID_EMAIL_LOGO_URL:{replacement}", report["issues"])

    def test_alt_text_alone_does_not_satisfy_live_brand_text(self):
        res = check_email_logo_html(
            '<img src="https://theairesourcehub.com/logo-email.png" width="36" height="36" alt="The AI Resource Hub">',
            "The AI Resource Hub",
            "#111827",
            "#FFFFFF",
        )
        self.assertFalse(res["ok"])
        self.assertTrue(res["has_logo_img"])
        self.assertFalse(res["has_live_brand_text"])
        self.assertIn("MISSING_LIVE_BRAND_TEXT", res["issues"])

    def test_cli_png_file_and_expected_host_flags(self):
        script = _SRC_DIR / "email_logo_acceptance_check.py"
        ihdr = struct.pack(">I", 13) + b"IHDR" + struct.pack(">II", 192, 192) + b"\x08\x06\x00\x00\x00"
        with tempfile.TemporaryDirectory() as td:
            good_png = Path(td) / "good.png"
            good_png.write_bytes(PNG_SIGNATURE + ihdr)
            bad_png = Path(td) / "bad.png"
            bad_png.write_bytes(b"not-a-png")
            ok_proc = subprocess.run(
                [sys.executable, str(script), "--template", str(EMAIL_TEMPLATE), "--png-file", str(good_png), "--json"],
                capture_output=True, text=True,
            )
            self.assertEqual(ok_proc.returncode, 0, ok_proc.stderr)
            payload = json.loads(ok_proc.stdout)
            self.assertEqual(payload["logo_srcs"], ["https://theairesourcehub.com/logo-email.png"])
            self.assertEqual(payload["png"], {"valid": True, "width": 192, "height": 192})

            bad_png_proc = subprocess.run(
                [sys.executable, str(script), "--template", str(EMAIL_TEMPLATE), "--png-file", str(bad_png)],
                capture_output=True, text=True,
            )
            self.assertEqual(bad_png_proc.returncode, 1)

            wrong_host_proc = subprocess.run(
                [sys.executable, str(script), "--template", str(EMAIL_TEMPLATE), "--expected-host", "other.example"],
                capture_output=True, text=True,
            )
            self.assertEqual(wrong_host_proc.returncode, 1)

            missing_png_proc = subprocess.run(
                [sys.executable, str(script), "--template", str(EMAIL_TEMPLATE), "--png-file", str(Path(td) / "nope.png")],
                capture_output=True, text=True,
            )
            self.assertEqual(missing_png_proc.returncode, 2)

if __name__ == "__main__":
    unittest.main()
