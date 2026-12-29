# Estate release gate

Pre-promotion check that lets every public website prove a deployed preview
can survive its first visitor **before** the release reaches production.

All nine public sites deploy to GitHub Pages on push to `main`. A bad release
there is seen by the first real visitor. This gate runs the same checks
against the preview — the exact artifact or URL that would be promoted — and
returns `HELD` (exit 2) when a critical journey, freshness contract or
rendering marker fails, so promotion stops before production changes.

## What it checks

Per `sites/<site-id>.json`:

- **journeys** — critical routes must answer the expected status, contain
  required markers in the server-rendered HTML (the rendering check), contain
  no failure markers (`Application error`, `404`, GitHub Pages error pages),
  and any listed subresources must answer. `min_bytes` catches blank shells.
- **freshness** — published data files must carry a timestamp inside their
  cadence. Kinds: `json_timestamp` (dotted pointer), `json_dates` (newest ISO
  date anywhere in the JSON, e.g. digest filename lists), `rss` (newest
  pubDate/lastBuildDate). `severity: "warn"` reports without holding.

## Usage

```sh
# Against a deployed preview URL (PR preview, Pages preview, local server):
node gate.mjs --site axylusion --base https://axylusion.com/ \
  --report release-gate.json

# Against a built artifact directory (the bytes that would deploy):
node gate.mjs --site gametrackdaily --dir dist --report release-gate.json
```

`--stale warn` reports data older than its cadence as a warning instead of
holding. Use it where the gate blocks the deploy itself: holding a release
because data is old leaves even older data live, and stops the refresh or fix
that would replace it. Missing, unreadable and future-dated data still hold.

Exit codes: `0` PASS, `2` HELD (a check failed — do not promote), `1` the
gate itself could not run. The JSON report lists every check and its detail.

All manifest paths are site-relative: pass the site root as `--base`
(`https://koltregaskes.github.io/gametrackdaily/` for a project site,
`http://127.0.0.1:8765/` for a local preview of the artifact).

## Wiring a site repository

Each site repo adds `.github/workflows/release-gate.yml` (see
`release-gate.workflow.yml` in this folder). On `pull_request` it:

1. Checks out the PR head.
2. Builds the same artifact the Pages deploy builds (or uses the static
   source tree directly for allowlisted static sites).
3. Serves the artifact on loopback — the deployed-preview equivalent — or
   points `--base` at a real preview URL when one exists.
4. Sparse-checks out this gate and runs `node gate.mjs --site <id>`.

A failing gate fails the PR check, so the bad release is held before merge
and before the first visitor.

## Tests

```sh
node --test gate.test.mjs
```

Synthetic fixtures under `fixtures/` prove both directions: the healthy
preview passes every check over HTTP and from a directory; the broken preview
(error page, stale feed, missing digest index) is HELD with named failures.
No production system is touched.
