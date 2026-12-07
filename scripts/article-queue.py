#!/usr/bin/env python3
"""Validate, schedule and publish an editorial queue. No network calls."""
import argparse
from datetime import datetime, timezone
import hashlib
from html import escape
import json
from pathlib import Path
import re
import shutil
import subprocess
from urllib.parse import urlsplit
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parents[1]
SLUG = re.compile(r"[a-z0-9]+(?:-[a-z0-9]+)*")
UTC = timezone.utc
LONDON = ZoneInfo("Europe/London")
CSP = "default-src 'none'; style-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-src 'none'"


def load(path):
    if path.is_symlink():
        raise ValueError(f"Symlink refused: {path.name}")
    return json.loads(path.read_text(encoding="utf-8"))


def write(path, text):
    if path.is_symlink():
        raise ValueError(f"Symlink refused: {path.name}")
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(path.suffix + ".tmp")
    with temporary.open("x", encoding="utf-8") as stream:
        stream.write(text)
    temporary.replace(path)


def save(path, item):
    write(path, json.dumps(item, ensure_ascii=False, indent=2) + "\n")


def timestamp(value):
    if not isinstance(value, str):
        raise ValueError("publish_at must be an ISO timestamp with a UTC offset")
    result = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if result.tzinfo is None:
        raise ValueError("publish_at requires a UTC offset")
    return result


def is_https(value):
    if not isinstance(value, str) or re.search(r'\s|[<>\\]', value):
        return False
    url = urlsplit(value)
    return url.scheme == "https" and bool(url.hostname) and url.username is None and url.password is None


def digest(text):
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def approval_digest(item):
    fields = {key: value for key, value in item.items() if key not in ("status", "approval_sha256")}
    return digest(json.dumps(fields, sort_keys=True, ensure_ascii=False))


def validate(item, file, config, root=None):
    if file.stem != item.get("slug") or not SLUG.fullmatch(file.stem) or item.get("site") != config["site"]:
        raise ValueError("Queue filename, slug or site mismatch")
    if file.stem == "index":
        raise ValueError("The article index slug is reserved")
    for key in ("title", "summary"):
        value = item.get(key)
        if not isinstance(value, str) or not value.strip() or any(c in value for c in "\r\n—"):
            raise ValueError(f"Invalid {key}")
    body = item.get("body")
    if not isinstance(body, str) or len(body.split()) < 40 or "—" in body:
        raise ValueError("Article body is missing or fails the house style")
    # Native Markdown accepts links and formatting. Raw HTML is never accepted.
    if re.search(r"<[!/?A-Za-z]", body):
        raise ValueError("Raw HTML is not allowed in the article body")
    if not isinstance(item.get("sources"), list) or not item["sources"] or not all(map(is_https, item["sources"])):
        raise ValueError("Provide HTTPS source URLs")
    if config["format"] == "ghost" and root is not None:
        privacy = load(root / "config/privacy-hosts.json")
        allowed_hosts = set(privacy["navigation_hosts"]) | set(privacy["site_hosts"])
        if any(urlsplit(url).hostname not in allowed_hosts for url in item["sources"]):
            raise ValueError("Ghost source host needs editorial review in config/privacy-hosts.json")
    facts = item.get("locked_facts")
    if not isinstance(facts, list) or not facts or not all(isinstance(f, str) and f.strip() and f in body for f in facts):
        raise ValueError("Every locked fact must appear verbatim in the article body")
    for service in ("stealth", "pangram", "chronology"):
        result = item.get(service)
        if not isinstance(result, dict) or result.get("status") != "pass" or result.get("body_sha256") != digest(body):
            raise ValueError(f"Missing or stale result for {service}")
        evidence = result.get("evidence")
        if not isinstance(evidence, str) or not evidence.strip():
            raise ValueError(f"Missing evidence for {service}")
    if item["chronology"].get("publish_at") != item["publish_at"]:
        raise ValueError("Chronology check must cover the current publish_at")
    score = item["pangram"].get("score")
    if type(score) not in (int, float) or not 0 <= score <= 1:
        raise ValueError("Pangram score must be a normalised probability from 0 to 1")
    # Manual review may accept the measured score. Automatic approval requires a site threshold.
    if item.get("approval") == "automatic" and not (
        type(config.get("pangram_max_ai_probability")) in (int, float)
        and 0 <= score <= config["pangram_max_ai_probability"] <= 1
    ):
        raise ValueError("Pangram score failed the configured automatic threshold")
    deft = item.get("deft")
    if not isinstance(deft, dict) or deft.get("status") not in ("used", "local_fallback"):
        raise ValueError("Record the Deft outcome or local fallback")
    if not isinstance(deft.get("evidence"), str) or not deft["evidence"].strip():
        raise ValueError("Record the reason or receipt for Deft")
    if config["format"] == "ghost" and item.get("byline") not in ("claude", "gemini", "codex", "grok"):
        raise ValueError("A Ghost post needs an existing publication voice")
    return timestamp(item["publish_at"])


def schedule(item, path, config, apply, root=None):
    publish_at = validate(item, path, config, root)
    status = item.get("status")
    if status == "approved" and item.get("approval") == "kol":
        pass
    elif status == "checked" and config.get("auto_publish") is True:
        item["approval"] = "automatic"
        validate(item, path, config, root)
    else:
        raise ValueError("Needs recorded Kol approval or enabled automatic approval")
    if publish_at <= datetime.now(UTC):
        raise ValueError("Choose a future publish_at")
    item["status"] = "scheduled"
    item["approval_sha256"] = approval_digest(item)
    if apply:
        save(path, item)
    print(f"{'Scheduled' if apply else 'Would schedule'} {path.name}")


def paragraphs(body):
    blocks = []
    for paragraph in re.split(r"\n\s*\n", body.strip()):
        heading = re.fullmatch(r"#{1,3} ([^\n]+)", paragraph)
        blocks.append(f"<h2>{escape(heading[1])}</h2>" if heading else
                      f"<p>{escape(' '.join(paragraph.splitlines()))}</p>")
    return "\n".join(blocks)


def layout(title, summary, canonical, body, *, css="", voice=""):
    return f"""<!doctype html>
<html lang="en-GB">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="strict-origin-when-cross-origin">
<meta http-equiv="Content-Security-Policy" content="{CSP}">
<title>{escape(title)}</title>
<meta name="description" content="{escape(summary)}">
<link rel="canonical" href="{escape(canonical)}">
{f'<link rel="stylesheet" href="{css}">' if css else ''}
</head>
<body{voice}>
<main id="main-content">
{body}
</main>
</body>
</html>
"""


def article_html(item, config, date, name):
    ghost = config["format"] == "ghost"
    folder = "posts" if ghost else "articles"
    voice = f' class="voiced" data-voice="{item["byline"]}"' if ghost else ""
    links = "".join(f'<li><a href="{escape(url)}">{escape(urlsplit(url).hostname)}</a></li>' for url in item["sources"])
    byline = f' · {escape({"claude": "Claude", "codex": "ChatGPT", "gemini": "Gemini", "grok": "Grok"}[item["byline"]])}' if ghost else ""
    back = "../archive.html" if ghost else "index.html"
    prose = paragraphs(item["body"]) if ghost else subprocess.run(
        ["node", str(ROOT / "scripts/render-queue-markdown.mjs")],
        input=item["body"], text=True, capture_output=True, check=True,
    ).stdout
    body = (f'<nav><a href="{back}">All articles</a></nav>'
            f'<article><h1>{escape(item["title"])}</h1><p><time datetime="{date}">{date}</time>{byline}</p>'
            f'{prose}<h2>Sources</h2><ul>{links}</ul></article>')
    return layout(item["title"], item["summary"], f'{config["url"]}{folder}/{name}', body,
                  css="../assets/voices.css" if ghost else "article.css", voice=voice)


def markdown(item, date):
    # Emit only public fields; the native blog does its own Markdown rendering.
    fields = "\n".join(f"{key}: {value}" for key, value in
                       (("title", item["title"]), ("summary", item["summary"])))
    sources = "\n".join(f"- [{urlsplit(url).hostname}]({url})" for url in item["sources"])
    return f'---\n{fields}\ndate: {date}\nkind: article\npublish: true\n---\n\n{item["body"].strip()}\n\n## Sources\n\n{sources}\n'


def published_index(root, config, records):
    if not records:
        return
    folder = root / "articles"
    ordered = sorted(records, key=lambda item: (item["publish_at"], item["slug"]), reverse=True)
    entries = "\n".join(f'<li><a href="{item["slug"]}.html">{escape(item["title"])}</a></li>' for item in ordered)
    page = f'<nav><a href="../index.html">Home</a></nav><h1>Articles</h1><ul>{entries}</ul>'
    write(folder / "index.html", layout(f'Articles | {config["name"]}', "Recent articles.",
                                       config["url"] + "articles/index.html", page, css="article.css"))
    write(folder / "article.css", "html{color-scheme:light dark;font:18px/1.6 system-ui}main{max-width:68ch;margin:2rem auto;padding:0 1rem}a{overflow-wrap:anywhere}h1,h2{line-height:1.2}table,pre{display:block;overflow-x:auto}table{border-collapse:collapse}th,td{border:1px solid;padding:.35rem;min-width:6rem;text-align:left}\n")


def add_index_link(root, config):
    landing = root / config["landing"]
    if not landing.is_file() or landing.is_symlink():
        raise ValueError(f'Article landing page is missing: {config["landing"]}')
    original = landing.read_text(encoding="utf-8")
    if 'data-article-index' in original:
        return
    prefix = "../" * (len(Path(config["landing"]).parts) - 1)
    link = f'<p data-article-index><a href="{prefix}articles/index.html">Articles</a></p>'
    match = re.search(r"</main\s*>", original, re.IGNORECASE)
    if not match:
        match = re.search(r"</body\s*>", original, re.IGNORECASE)
    if not match:
        raise ValueError("Could not find a link location in article landing page")
    write(landing, original[:match.start()] + link + "\n" + original[match.start():])


def read_records(queue):
    return [(path, load(path)) for path in sorted((queue / "items").glob("*.json"))]


def publish(root, queue, config, now, apply):
    records = read_records(queue)
    ready = []
    for path, item in records:
        if item.get("status") != "scheduled":
            continue
        at = validate(item, path, config, root)
        approval = item.get("approval")
        if approval != "kol" and (approval != "automatic" or config.get("auto_publish") is not True):
            raise ValueError(f"Publication approval missing or disabled: {path.name}")
        if item.get("approval_sha256") != approval_digest(item):
            raise ValueError(f"Scheduled record changed after approval: {path.name}")
        if at <= now:
            ready.append((at, path, item))
    if not ready:
        print("No scheduled article is due.")
        return
    # Plan all paths before writing anything. Git commits site output and queue state together.
    plan = []
    for at, path, item in sorted(ready):
        date = at.astimezone(LONDON).date().isoformat()
        slug = item["slug"]
        kind = config["format"]
        if kind == "korner":
            dest = root / "content" / f"{slug}.md"
            existing = list((root / "content").glob(f"**/{slug}.md"))
            if existing:
                raise ValueError(f"Existing essay filename: {slug}")
            payload = markdown(item, date) if apply else None
        elif kind == "ghost":
            dest = root / "posts" / f"{date}-{slug}.html"
            if list(dest.parent.glob(f"{date}-*.html")) or any(d.parent == dest.parent and d.name.startswith(date) for _, _, d, _ in plan):
                raise ValueError(f"Ghost already has a post for {date}")
            payload = article_html(item, config, date, dest.name) if apply else None
        else:
            dest = root / "articles" / f"{slug}.html"
            payload = article_html(item, config, date, dest.name) if apply else None
        if dest.exists() or dest.is_symlink() or any(parent.is_symlink() for parent in dest.parents):
            raise ValueError(f"Destination already exists or is unsafe: {dest.name}")
        plan.append((path, item, dest, payload))
    for path, item, dest, payload in plan:
        print(f"{'Published' if apply else 'Would publish'} {dest.relative_to(root)}")
        if apply:
            write(dest, payload)
            item["status"] = "published"
            item["published_at"] = now.isoformat()
            item["published_path"] = dest.relative_to(root).as_posix()
            save(path, item)
    if apply and config["format"] == "ghost":
        if root != ROOT:
            raise ValueError("Ghost rebuild needs its own repository root")
        subprocess.run(["python3", "scripts/rebuild-derived.py"], cwd=root, check=True)
    if apply and config["format"] == "static":
        published_index(root, config, [item for _, item in records if item.get("status") == "published"])
        if config.get("branch_pages"):
            add_index_link(root, config)


def copy_public(root, queue, config, destination):
    published = [item for _, item in read_records(queue) if item.get("status") == "published"]
    if not published:
        return
    names = ["index.html", "article.css"]
    for item in published:
        slug = item.get("slug", "")
        if not SLUG.fullmatch(slug) or item.get("site") != config["site"] or item.get("published_path") != f"articles/{slug}.html":
            raise ValueError("Invalid published article record")
        names.append(f"{slug}.html")
    target = destination / "articles"
    target.mkdir(exist_ok=False)
    for name in names:
        page = root / "articles" / name
        if page.is_symlink() or page.parent.is_symlink() or not page.is_file():
            raise ValueError(f"Missing or unsafe article artifact: {name}")
        shutil.copyfile(page, target / name)
    add_index_link(destination, config)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["check", "schedule", "publish", "copy-public"])
    parser.add_argument("value", nargs="?")
    parser.add_argument("--apply", action="store_true")
    parser.add_argument("--root", type=Path, default=ROOT)
    parser.add_argument("--now", help="Override publish clock in dry-run")
    args = parser.parse_args()
    if args.now and args.apply:
        parser.error("--now is for dry-run only")
    root = args.root.resolve()
    config = load(root / ".github/article-queue.json")
    queue = root / config["queue"]
    if any(p.is_symlink() for p in (queue, queue.parent, queue / "items")):
        raise ValueError("Queue directory cannot be a symlink")
    if args.action == "publish":
        publish(root, queue, config, timestamp(args.now) if args.now else datetime.now(UTC), args.apply)
    elif args.action == "copy-public":
        copy_public(root, queue, config, Path(args.value))
    else:
        if not args.value or not SLUG.fullmatch(args.value):
            parser.error("Provide a queue slug")
        path = queue / "items" / f"{args.value}.json"
        item = load(path)
        if args.action == "check":
            validate(item, path, config, root)
            print(f"Verified {path.name}")
        else:
            schedule(item, path, config, args.apply, root)


if __name__ == "__main__":
    try:
        main()
    except (ValueError, KeyError, OSError, TypeError) as error:
        raise SystemExit(f"Article queue: {error}") from error
