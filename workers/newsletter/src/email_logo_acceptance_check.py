"""Offline inbox-safe logo and colour contrast acceptance checker (rooms-os-hub#614).

Validates email template header branding and authored colour pairs offline without
sending email or calling live APIs:
- Computes WCAG 2.1 relative luminance and contrast ratio for authored light/dark pairs.
- Compares the unrounded contrast ratio strictly against min_ratio (default 4.5:1) so
  borderline values such as 4.4996:1 (which round to 4.50) still fail.
- Extracts visible text via HTMLParser, ignoring <head>, <title>, <style>, <script>,
  <noscript>, <template>, <svg>, <iframe>, HTML comments, hidden / aria-hidden="true",
  and inline CSS hiding (display:none, visibility:hidden/collapse, opacity:0, font-size:0).
- Verifies a visible logo-email.png <img> uses an absolute HTTPS URL on the expected
  host and path (default https://theairesourcehub.com/logo-email.png), with no query,
  fragment, credentials, explicit port, or backslash, and that live visible branding text
  accompanies it so blocked images or broken URLs still display understandable branding.
- Checks multiple colour pairs and parses inline-styled HTML / TypeScript template files
  (such as workers/newsletter/src/email.ts) against the resolved background colour.
- Validates PNG signature, IHDR length, and non-zero width/height bytes offline (via
  inspect_png_header or CLI --png-file).

Known limits:
- TypeScript extraction scans backtick template literals rather than a full TS AST.
- Only inline styles are inspected; <style> blocks, dark-mode overrides, and actual
  email client rendering are not verified by this offline checker.
"""

from __future__ import annotations

import argparse
import json
import re
import struct
import sys
from html.parser import HTMLParser
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Sequence, Tuple, Union
from urllib.parse import urlsplit

PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"
DEFAULT_MIN_RATIO = 4.5
DEFAULT_EXPECTED_LOGO_HOST = "theairesourcehub.com"
DEFAULT_EXPECTED_LOGO_PATH = "/logo-email.png"

_VOID_TAGS = frozenset({
    "area", "base", "br", "col", "embed", "hr", "img",
    "input", "link", "meta", "param", "source", "track", "wbr",
})
_SKIP_TEXT_TAGS = frozenset({
    "head", "title", "style", "script", "noscript", "template", "svg", "iframe",
})
_HEX_TOKEN_RE = re.compile(r"#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b")
_CSS_COMMENT_RE = re.compile(r"/\*.*?\*/", re.DOTALL)
_STRICT_ZERO_RE = re.compile(r"^0+(?:\.0+)?(?:%|px|pt|em|rem|ex|ch|cm|mm|in|pc)?$", re.IGNORECASE)
_TS_BLOCK_COMMENT_RE = re.compile(r"/\*.*?\*/", re.DOTALL)
_TS_LINE_COMMENT_RE = re.compile(r"(^|[^\:])//[^\n]*")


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


def normalise_hex(color: str) -> str:
    r, g, b = hex_to_rgb(color)
    return f"#{r:02x}{g:02x}{b:02x}"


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
    ihdr_len = struct.unpack(">I", data[8:12])[0]
    if ihdr_len != 13:
        return {"valid": False, "reason": "invalid_ihdr_length"}
    chunk_type = data[12:16]
    if chunk_type != b"IHDR":
        return {"valid": False, "reason": "missing_ihdr_chunk"}
    width, height = struct.unpack(">II", data[16:24])
    if width == 0 or height == 0:
        return {"valid": False, "reason": "zero_dimensions"}
    return {"valid": True, "width": width, "height": height}


def is_valid_logo_url(
    src: str,
    *,
    expected_host: str = DEFAULT_EXPECTED_LOGO_HOST,
    expected_path: str = DEFAULT_EXPECTED_LOGO_PATH,
) -> bool:
    """Return True only for an exact absolute HTTPS URL on the expected host and path."""
    if not isinstance(src, str) or not src:
        return False
    if "\\" in src or "?" in src or "#" in src:
        return False
    if any(ch.isspace() or ord(ch) < 32 for ch in src):
        return False
    try:
        parsed = urlsplit(src)
        _ = parsed.port
    except ValueError:
        return False
    if parsed.scheme.lower() != "https":
        return False
    if parsed.username is not None or parsed.password is not None:
        return False
    if "@" in parsed.netloc or ":" in parsed.netloc:
        return False
    expected_h = expected_host.strip().lower()
    if not expected_h or not expected_path:
        return False
    if (parsed.hostname or "").lower() != expected_h:
        return False
    if parsed.netloc.lower() != expected_h:
        return False
    if parsed.path != expected_path:
        return False
    return True


def _is_logo_candidate_src(src: str, expected_path: str) -> bool:
    low = src.lower()
    if "logo-email.png" in low:
        return True
    basename = expected_path.rsplit("/", 1)[-1].lower()
    return bool(basename) and basename in low


def _parse_style(style_value: Optional[str]) -> Dict[str, str]:
    if not style_value:
        return {}
    cleaned = _CSS_COMMENT_RE.sub("", style_value)
    props: Dict[str, str] = {}
    for decl in cleaned.split(";"):
        if ":" not in decl:
            continue
        prop, val = decl.split(":", 1)
        prop_name = prop.strip().lower()
        val_clean = re.sub(r"\s*!important\s*$", "", val.strip(), flags=re.IGNORECASE).strip()
        if prop_name:
            props[prop_name] = val_clean
    return props


def _is_hidden_by_style(props: Dict[str, str]) -> bool:
    display = props.get("display", "").lower()
    if display == "none":
        return True
    visibility = props.get("visibility", "").lower()
    if visibility in ("hidden", "collapse"):
        return True
    opacity = props.get("opacity", "").lower()
    if opacity and _STRICT_ZERO_RE.fullmatch(opacity):
        return True
    font_size = props.get("font-size", "").lower()
    if font_size and _STRICT_ZERO_RE.fullmatch(font_size):
        return True
    return False


def _is_element_hidden(tag: str, attr_map: Dict[str, Optional[str]], props: Dict[str, str]) -> bool:
    if tag in _SKIP_TEXT_TAGS:
        return True
    if "hidden" in attr_map:
        return True
    aria_hidden = attr_map.get("aria-hidden")
    if aria_hidden is not None and aria_hidden.strip().lower() == "true":
        return True
    return _is_hidden_by_style(props)


def _extract_hex_from_value(value: Optional[str]) -> Optional[str]:
    if not value:
        return None
    low = value.strip().lower()
    if low in ("transparent", "none", "inherit", "initial", "unset", "currentcolor"):
        return None
    match = _HEX_TOKEN_RE.search(value)
    if not match:
        return None
    return normalise_hex(match.group(0))


def _extract_bg_hex(props: Dict[str, str]) -> Optional[str]:
    if "background-color" in props:
        hx = _extract_hex_from_value(props["background-color"])
        if hx:
            return hx
    if "background" in props:
        return _extract_hex_from_value(props["background"])
    return None


class _EmailHtmlInspector(HTMLParser):
    def __init__(
        self,
        default_bg: Optional[str] = None,
        *,
        expected_host: str = DEFAULT_EXPECTED_LOGO_HOST,
        expected_path: str = DEFAULT_EXPECTED_LOGO_PATH,
    ) -> None:
        super().__init__(convert_charrefs=True)
        # Stack entries: (tag, inherited_hidden, effective_bg)
        self._stack: List[Tuple[str, bool, Optional[str]]] = []
        self._default_bg = normalise_hex(default_bg) if default_bg else None
        self._expected_host = expected_host
        self._expected_path = expected_path
        self.visible_chunks: List[str] = []
        self.has_visible_logo_img = False
        self.logo_srcs: List[str] = []
        self.invalid_logo_srcs: List[str] = []
        self.body_bg: Optional[str] = None
        self.has_color_scheme_meta = False
        self.colour_occurrences: List[Dict[str, Optional[str]]] = []

    def _current_hidden(self) -> bool:
        return self._stack[-1][1] if self._stack else False

    def _current_bg(self) -> Optional[str]:
        return self._stack[-1][2] if self._stack else self._default_bg

    def _handle_open(self, tag: str, attrs: List[Tuple[str, Optional[str]]], self_closing: bool) -> None:
        tag_l = tag.lower()
        attr_map = {k.lower(): v for k, v in attrs}
        props = _parse_style(attr_map.get("style"))
        hidden = self._current_hidden() or _is_element_hidden(tag_l, attr_map, props)
        local_bg = _extract_bg_hex(props)
        effective_bg = local_bg if local_bg is not None else self._current_bg()

        if tag_l == "body" and local_bg is not None and self.body_bg is None:
            self.body_bg = local_bg

        if tag_l == "meta":
            name = (attr_map.get("name") or "").strip().lower()
            content = (attr_map.get("content") or "").strip().lower()
            if name == "color-scheme" and content:
                self.has_color_scheme_meta = True

        if tag_l == "img" and not hidden:
            src = (attr_map.get("src") or "").strip()
            if src and is_valid_logo_url(
                src, expected_host=self._expected_host, expected_path=self._expected_path
            ):
                self.has_visible_logo_img = True
                if src not in self.logo_srcs:
                    self.logo_srcs.append(src)
            elif src and _is_logo_candidate_src(src, self._expected_path):
                if src not in self.invalid_logo_srcs:
                    self.invalid_logo_srcs.append(src)

        if not hidden and "color" in props:
            fg = _extract_hex_from_value(props["color"])
            if fg is not None:
                self.colour_occurrences.append({
                    "tag": tag_l,
                    "fg": fg,
                    "bg": effective_bg,
                })

        if not self_closing and tag_l not in _VOID_TAGS:
            self._stack.append((tag_l, hidden, effective_bg))

    def handle_starttag(self, tag: str, attrs: List[Tuple[str, Optional[str]]]) -> None:
        self._handle_open(tag, attrs, self_closing=False)

    def handle_startendtag(self, tag: str, attrs: List[Tuple[str, Optional[str]]]) -> None:
        self._handle_open(tag, attrs, self_closing=True)

    def handle_endtag(self, tag: str) -> None:
        tag_l = tag.lower()
        for idx in range(len(self._stack) - 1, -1, -1):
            if self._stack[idx][0] == tag_l:
                del self._stack[idx:]
                break
        if tag_l in ("p", "div", "td", "th", "tr", "li", "h1", "h2", "h3", "h4", "h5", "h6", "span", "a"):
            self.visible_chunks.append(" ")

    def handle_data(self, data: str) -> None:
        if not self._current_hidden() and data:
            self.visible_chunks.append(data)


def extract_visible_text(html: str) -> str:
    inspector = _EmailHtmlInspector()
    inspector.feed(html)
    inspector.close()
    return re.sub(r"\s+", " ", "".join(inspector.visible_chunks)).strip()


PairInput = Union[Tuple[str, str, str], Dict[str, str]]


def check_colour_pairs(
    pairs: Iterable[PairInput],
    *,
    min_ratio: float = DEFAULT_MIN_RATIO,
) -> Dict[str, Any]:
    results: List[Dict[str, Any]] = []
    failures: List[Dict[str, Any]] = []
    for item in pairs:
        if isinstance(item, dict):
            label = str(item.get("label", ""))
            fg = normalise_hex(str(item["fg"]))
            bg = normalise_hex(str(item["bg"]))
        else:
            label, fg_raw, bg_raw = item
            label = str(label)
            fg = normalise_hex(fg_raw)
            bg = normalise_hex(bg_raw)
        raw = contrast_ratio(fg, bg)
        passes = raw >= min_ratio
        entry = {
            "label": label or f"{fg} on {bg}",
            "fg": fg,
            "bg": bg,
            "ratio_exact": raw,
            "ratio": round(raw, 2),
            "passes": passes,
        }
        results.append(entry)
        if not passes:
            failures.append(entry)
    return {
        "ok": len(failures) == 0,
        "min_ratio": min_ratio,
        "results": results,
        "failures": failures,
    }


def extract_html_colour_pairs(
    html: str,
    *,
    default_bg: Optional[str] = None,
) -> List[Dict[str, Any]]:
    inspector = _EmailHtmlInspector(default_bg=default_bg)
    inspector.feed(html)
    inspector.close()
    grouped: Dict[Tuple[str, Optional[str]], Dict[str, Any]] = {}
    for occ in inspector.colour_occurrences:
        fg = occ["fg"]
        bg = occ["bg"]
        assert fg is not None
        key = (fg, bg)
        if key not in grouped:
            grouped[key] = {
                "fg": fg,
                "bg": bg,
                "count": 0,
                "tags": [],
            }
        grouped[key]["count"] += 1
        tag = occ["tag"]
        if tag and tag not in grouped[key]["tags"]:
            grouped[key]["tags"].append(tag)
    return list(grouped.values())


def check_email_logo_html(
    html: str,
    expected_brand_text: str,
    fg_hex: str,
    bg_hex: str,
    *,
    min_ratio: float = DEFAULT_MIN_RATIO,
    extra_pairs: Optional[Sequence[PairInput]] = None,
    expected_host: str = DEFAULT_EXPECTED_LOGO_HOST,
    expected_path: str = DEFAULT_EXPECTED_LOGO_PATH,
) -> Dict[str, object]:
    issues: List[str] = []
    raw_ratio = contrast_ratio(fg_hex, bg_hex)
    rounded_ratio = round(raw_ratio, 2)
    if raw_ratio < min_ratio:
        issues.append(f"CONTRAST_BELOW_AA_NORMAL:{raw_ratio:.4f}")

    pair_report: Optional[Dict[str, Any]] = None
    if extra_pairs:
        pair_report = check_colour_pairs(extra_pairs, min_ratio=min_ratio)
        for fail in pair_report["failures"]:
            issues.append(
                f"PAIR_CONTRAST_BELOW_AA_NORMAL:{fail['label']}:{fail['fg']}_on_{fail['bg']}:{fail['ratio_exact']:.4f}"
            )

    inspector = _EmailHtmlInspector(
        default_bg=bg_hex, expected_host=expected_host, expected_path=expected_path
    )
    inspector.feed(html)
    inspector.close()

    has_img = inspector.has_visible_logo_img
    for bad_src in inspector.invalid_logo_srcs:
        issues.append(f"INVALID_EMAIL_LOGO_URL:{bad_src}")
    if not has_img:
        issues.append("MISSING_EMAIL_LOGO_IMG")

    visible_text = re.sub(r"\s+", " ", "".join(inspector.visible_chunks)).strip()
    expected_norm = re.sub(r"\s+", " ", expected_brand_text).strip()
    has_brand = bool(expected_norm) and expected_norm in visible_text
    if not has_brand:
        issues.append("MISSING_LIVE_BRAND_TEXT")

    out: Dict[str, object] = {
        "ok": len(issues) == 0,
        "contrast_ratio": rounded_ratio,
        "contrast_ratio_exact": round(raw_ratio, 6),
        "has_logo_img": has_img,
        "logo_srcs": list(inspector.logo_srcs),
        "has_live_brand_text": has_brand,
        "issues": issues,
    }
    if pair_report is not None:
        out["extra_pairs"] = pair_report
    return out


def _extract_ts_html_fragments(source: str) -> List[str]:
    """Extract backtick template segments containing HTML markup from a TS source file."""
    cleaned = _TS_BLOCK_COMMENT_RE.sub("", source)
    cleaned = "\n".join(_TS_LINE_COMMENT_RE.sub(r"\1", line) for line in cleaned.splitlines())

    fragments: List[str] = []
    i = 0
    n = len(cleaned)
    while i < n:
        if cleaned[i] != "`":
            i += 1
            continue
        i += 1
        buf: List[str] = []
        while i < n:
            ch = cleaned[i]
            if ch == "\\" and i + 1 < n:
                buf.append(cleaned[i + 1])
                i += 2
                continue
            if ch == "`":
                i += 1
                break
            if ch == "$" and i + 1 < n and cleaned[i + 1] == "{":
                # Emit nested template literals inside the interpolation as separate fragments.
                i += 2
                depth = 1
                inner_start = i
                while i < n and depth > 0:
                    c2 = cleaned[i]
                    if c2 == "\\" and i + 1 < n:
                        i += 2
                        continue
                    if c2 == "{":
                        depth += 1
                    elif c2 == "}":
                        depth -= 1
                    i += 1
                inner_expr = cleaned[inner_start:i - 1]
                if "`" in inner_expr and "<" in inner_expr:
                    fragments.extend(_extract_ts_html_fragments(inner_expr))
                buf.append("PLACEHOLDER")
                continue
            buf.append(ch)
            i += 1
        frag = "".join(buf)
        if "<" in frag and ">" in frag:
            fragments.append(frag)
    return fragments


def check_email_template_file(
    path: Union[str, Path],
    *,
    expected_brand_text: str = "The AI Resource Hub",
    min_ratio: float = DEFAULT_MIN_RATIO,
    expected_host: str = DEFAULT_EXPECTED_LOGO_HOST,
    expected_path: str = DEFAULT_EXPECTED_LOGO_PATH,
) -> Dict[str, Any]:
    template_path = Path(path)
    source = template_path.read_text(encoding="utf-8")
    if template_path.suffix.lower() in (".html", ".htm"):
        fragments = [source]
    else:
        fragments = _extract_ts_html_fragments(source)

    issues: List[str] = []
    body_bg: Optional[str] = None
    has_color_scheme_meta = False
    for frag in fragments:
        probe = _EmailHtmlInspector()
        probe.feed(frag)
        probe.close()
        if probe.body_bg and body_bg is None:
            body_bg = probe.body_bg
        if probe.has_color_scheme_meta:
            has_color_scheme_meta = True

    if body_bg is None:
        issues.append("MISSING_BODY_BACKGROUND")

    has_logo_img = False
    logo_srcs: List[str] = []
    invalid_logo_srcs: List[str] = []
    has_brand_text = False
    expected_norm = re.sub(r"\s+", " ", expected_brand_text).strip()
    merged_pairs: Dict[Tuple[str, str], Dict[str, Any]] = {}
    unresolved_pairs = 0

    for frag in fragments:
        insp = _EmailHtmlInspector(
            default_bg=body_bg, expected_host=expected_host, expected_path=expected_path
        )
        insp.feed(frag)
        insp.close()
        if insp.has_visible_logo_img:
            has_logo_img = True
        for good_src in insp.logo_srcs:
            if good_src not in logo_srcs:
                logo_srcs.append(good_src)
        for bad_src in insp.invalid_logo_srcs:
            if bad_src not in invalid_logo_srcs:
                invalid_logo_srcs.append(bad_src)
        vis = re.sub(r"\s+", " ", "".join(insp.visible_chunks)).strip()
        if expected_norm and expected_norm in vis:
            has_brand_text = True
        for occ in insp.colour_occurrences:
            fg = occ["fg"]
            bg = occ["bg"]
            assert fg is not None
            if bg is None:
                unresolved_pairs += 1
                continue
            key = (fg, bg)
            if key not in merged_pairs:
                merged_pairs[key] = {"fg": fg, "bg": bg, "count": 0, "tags": []}
            merged_pairs[key]["count"] += 1
            tag = occ["tag"]
            if tag and tag not in merged_pairs[key]["tags"]:
                merged_pairs[key]["tags"].append(tag)

    for bad_src in invalid_logo_srcs:
        issues.append(f"INVALID_EMAIL_LOGO_URL:{bad_src}")
    if not has_logo_img:
        issues.append("MISSING_EMAIL_LOGO_IMG")
    if not has_brand_text:
        issues.append("MISSING_LIVE_BRAND_TEXT")
    if unresolved_pairs > 0:
        issues.append(f"UNRESOLVED_BACKGROUND_FOR_TEXT:{unresolved_pairs}")
    if not merged_pairs:
        issues.append("NO_AUTHORED_TEXT_COLOURS_FOUND")

    pair_inputs = [
        (",".join(sorted(info["tags"])), info["fg"], info["bg"])
        for info in sorted(merged_pairs.values(), key=lambda x: (x["bg"], x["fg"]))
    ]
    pair_report = check_colour_pairs(pair_inputs, min_ratio=min_ratio)
    for res in pair_report["results"]:
        res["occurrences"] = merged_pairs[(res["fg"], res["bg"])]["count"]
    for fail in pair_report["failures"]:
        issues.append(
            f"CONTRAST_BELOW_AA_NORMAL:{fail['fg']}_on_{fail['bg']}:{fail['ratio_exact']:.4f}"
        )

    return {
        "ok": len(issues) == 0,
        "template": str(template_path.name),
        "body_background": body_bg,
        "has_logo_img": has_logo_img,
        "logo_srcs": logo_srcs,
        "has_live_brand_text": has_brand_text,
        "has_color_scheme_meta": has_color_scheme_meta,
        "min_ratio": min_ratio,
        "colour_pairs": pair_report["results"],
        "issues": issues,
    }


def main(argv: Optional[Sequence[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="Offline email logo and contrast acceptance checker.")
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--template", type=Path, help="Path to email .ts or .html template file.")
    mode.add_argument("--html", type=Path, help="Path to rendered HTML snippet to inspect with --fg/--bg.")
    parser.add_argument("--brand", default="The AI Resource Hub", help="Expected live visible brand text.")
    parser.add_argument("--fg", help="Foreground hex colour (required with --html).")
    parser.add_argument("--bg", help="Background hex colour (required with --html).")
    parser.add_argument("--expected-host", default=DEFAULT_EXPECTED_LOGO_HOST, help="Expected HTTPS hostname for the logo URL.")
    parser.add_argument("--expected-path", default=DEFAULT_EXPECTED_LOGO_PATH, help="Expected path for the logo URL.")
    parser.add_argument("--png-file", type=Path, help="Optional local PNG asset to validate with inspect_png_header.")
    parser.add_argument("--min-ratio", type=float, default=DEFAULT_MIN_RATIO, help="Minimum WCAG contrast ratio.")
    parser.add_argument("--json", action="store_true", help="Emit JSON output.")
    args = parser.parse_args(argv)

    try:
        if args.template is not None:
            result = check_email_template_file(
                args.template,
                expected_brand_text=args.brand,
                min_ratio=args.min_ratio,
                expected_host=args.expected_host,
                expected_path=args.expected_path,
            )
        else:
            if not args.fg or not args.bg:
                parser.error("--fg and --bg are required with --html")
            html_text = args.html.read_text(encoding="utf-8")
            result = check_email_logo_html(
                html_text,
                args.brand,
                args.fg,
                args.bg,
                min_ratio=args.min_ratio,
                expected_host=args.expected_host,
                expected_path=args.expected_path,
            )
        if args.png_file is not None:
            png_info = inspect_png_header(args.png_file.read_bytes())
            result["png"] = png_info
            if not png_info["valid"]:
                result["issues"].append(f"INVALID_PNG:{png_info['reason']}")
                result["ok"] = False
    except (OSError, ValueError) as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 2

    if args.json:
        print(json.dumps(result, indent=2))
    else:
        status = "PASS" if result["ok"] else "FAIL"
        print(f"{status}: {len(result['issues'])} issue(s)")
        for issue in result["issues"]:
            print(f"  - {issue}")
    return 0 if result["ok"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
