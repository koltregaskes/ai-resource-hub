import struct
import unittest
from email_logo_acceptance_check import (
    PNG_SIGNATURE,
    check_email_logo_html,
    contrast_ratio,
    inspect_png_header,
)


class EmailLogoAcceptanceTests(unittest.TestCase):
    def test_contrast_flags_below_4_5_and_passes_above(self):
        # High contrast passes AA normal text.
        ok = check_email_logo_html(
            '<table><tr><td><img src="https://theairesourcehub.com/logo-email.png" width="36" height="36" alt=""> The AI Resource Hub</td></tr></table>',
            "The AI Resource Hub",
            "#111827",
            "#FFFFFF",
        )
        self.assertTrue(ok["ok"])
        self.assertGreaterEqual(ok["contrast_ratio"], 4.5)

        # Mid-tone contrast (< 4.5:1) fails explicitly while still confirming live brand text.
        low = check_email_logo_html(
            '<img src="https://theairesourcehub.com/logo-email.png" alt=""><span>The AI Resource Hub</span>',
            "The AI Resource Hub",
            "#767676",
            "#F5F5F5",
        )
        self.assertFalse(low["ok"])
        self.assertTrue(any(i.startswith("CONTRAST_BELOW_AA_NORMAL:") for i in low["issues"]))
        self.assertTrue(low["has_live_brand_text"])

    def test_missing_brand_text_rejected(self):
        res = check_email_logo_html(
            '<img src="https://theairesourcehub.com/logo-email.png" alt="">',
            "The AI Resource Hub",
            "#111827",
            "#FFFFFF",
        )
        self.assertIn("MISSING_LIVE_BRAND_TEXT", res["issues"])

    def test_png_header_inspection(self):
        ihdr = struct.pack(">I", 13) + b"IHDR" + struct.pack(">II", 192, 192) + b"\x08\x06\x00\x00\x00"
        res = inspect_png_header(PNG_SIGNATURE + ihdr)
        self.assertEqual(res, {"valid": True, "width": 192, "height": 192})
        self.assertFalse(inspect_png_header(b"not-a-png")["valid"])

    def test_known_wcag_black_white(self):
        self.assertAlmostEqual(contrast_ratio("#000000", "#FFFFFF"), 21.0, places=2)


if __name__ == "__main__":
    unittest.main()
