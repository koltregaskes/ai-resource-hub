"""Offline inbox-safe logo & colour contrast acceptance checker (rooms-os-hub#614).

Validates email template header branding rules without sending email or calling live APIs:
- Computes WCAG 2.1 relative luminance and contrast ratio for authored light/dark pairs.
- Flags ratios below 4.5:1 for normal body/brand text (reproduces the 4.31:1 observation).
- Verifies live visible branding text accompanies any logo image so blocked images or
  broken URLs still show understandable branding.
- Validates basic PNG signature and IHDR width/height bytes offline.
"""

from __future__ import annotations

import re
import struct
from typing import Dict, List, Tuple

PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"


def _srgb_channel_to_linear(c: int) -> float:
    s = c / 255.0
    return s / 12.92 if s <= 0.04045 else ((s + 0.055) / 1.055) ** 2.4


def hex_to_rgb(color: str) -> Tuple[int, int, int]:
    h = color.strip().lstrip("#")
    if len(h) == 3:
        h = "".join(ch * 2 for ch in h)
    if len(h) != 6 or not re.fullmatch(r"[0-9a-fA-F]{6}", h):
        raise ValueError(f"Invalid hex colour: {color!r}")
    return int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16)


def relative_luminance(color: str) -> float:
    r, g, b = hex_to_rgb(color)
    return (
        0.2126 * _srgb_channel_to_linear(r)
        + 0.7152 * _srgb_channel_to_linear(g)
        + 0.0722 * _srgb_channel_to_linear(b)
    )


def contrast_ratio(fg: str, bg: str) -> float:
    l1 = relative_luminance(fg)
    l2 = relative_luminance(bg)
    lighter, darker = max(l1, l2), min(l1, l2)
    return (lighter + 0.05) / (darker + 0.05)


def inspect_png_header(data: bytes) -> Dict[str, object]:
    if len(data) < 24 or data[:8] != PNG_SIGNATURE:
        return {"valid": False, "reason": "missing_png_signature"}
    chunk_type = data[12:16]
    if chunk_type != b"IHDR":
        return {"valid": False, "reason": "missing_ihdr_chunk"}
    width, height = struct.unpack(">II", data[16:24])
    return {"valid": True, "width": width, "height": height}


def check_email_logo_html(html: str, expected_brand_text: str, fg_hex: str, bg_hex: str) -> Dict[str, object]:
    issues: List[str] = []
    ratio = round(contrast_ratio(fg_hex, bg_hex), 2)
    if ratio < 4.5:
        issues.append(f"CONTRAST_BELOW_AA_NORMAL:{ratio}")

    has_img = bool(re.search(r"<img\b[^>]*logo-email\.png", html, re.IGNORECASE))
    if not has_img:
        issues.append("MISSING_EMAIL_LOGO_IMG")

    # Strip tags to verify live visible branding text remains when images are blocked or broken.
    visible_text = re.sub(r"<[^>]+>", " ", html)
    visible_text = re.sub(r"\s+", " ", visible_text).strip()
    if expected_brand_text not in visible_text:
        issues.append("MISSING_LIVE_BRAND_TEXT")

    return {
        "ok": len(issues) == 0,
        "contrast_ratio": ratio,
        "has_logo_img": has_img,
        "has_live_brand_text": expected_brand_text in visible_text,
        "issues": issues,
    }
