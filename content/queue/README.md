# Editorial queue

Seven topic slots live in `topics.json`. Day numbers express the planning horizon. The topics are prompts for research and carry no approval or publication time. The site's editorial input is `src/data/news-feed-latest.json`.

Working queue entries are JSON files in `items/<slug>.json`. A staged editorial draft can reserve a slot using `status: draft` and `publish_at`. The publisher only reads `scheduled` records. Complete the editorial checks and record approval before advancing a draft. Scheduled source in a public Git repository is publicly readable as source before it appears on the website.

Use these fields for each article.

- `site` is `ai-resource-hub`. `slug` matches the filename. `title`, `summary` and `body` are the editorial copy. Use Markdown for paragraphs, headings, lists, links and tables. Give each AIRH record a `source_pr` when it comes from a reviewed pull request. Ghost entries also carry a `byline` identifying an existing publication voice. Ghost source hosts must already be in its privacy inventory.
- `status` progresses through `draft`, `humanised`, `checked`, `approved`, `scheduled` and `published`. `publish_at` is an ISO timestamp with a UTC offset, set before checking or scheduling. `sources` contains verified public HTTPS URLs. `locked_facts` contains the precise strings that must survive editing.
- `stealth`, `pangram` and `chronology` each carry a `status`, `evidence` and `body_sha256`. Successful checks use `pass`. Pangram also records `score` as a probability of AI-generated prose from 0 to 1. `deft` records `status` (`used` or `local_fallback`) and `evidence`. Use public-safe evidence identifiers.
- Kol can mark a reviewed record `approved` and set `approval` to `kol`. Run `python3 scripts/article-queue.py schedule SLUG --apply` to bind the reviewed record and schedule it. Automatic approval requires `auto_publish: true` and a Pangram threshold in `.github/article-queue.json`. Kol or the Chief decides both per site. The default is off.

`python3 scripts/article-queue.py check SLUG` checks the evidence and locked facts. The chronology result requires the separate website-tools checker. Record a blocked result while it is unavailable.

`python3 scripts/article-queue.py publish` previews due articles. The scheduled Actions job checks only `main`, publishes only due, validated `scheduled` records, then dispatches the normal Pages deployment. Run the normal deployment workflow directly if its dispatch needs recovery after a publishing commit.

For AIRH, `node scripts/check-article-chronology.mjs` checks the built blog and every queue record. Pass the local checkout of the shared website-tools checker as the second argument to also run its release catalogue and relative-date checks (for example, `node scripts/check-article-chronology.mjs dist ../website-tools/chronology-check`). Rerun after any change to the copy or slot date.
