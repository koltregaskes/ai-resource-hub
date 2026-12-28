# Weekly digest draft and release checks

- **Issue:** https://github.com/koltregaskes/rooms-os-hub/issues/614 (parent `#66` AI Resource Hub, `KOL-6509`)
- **PR:** https://github.com/koltregaskes/ai-resource-hub/pull/394 (head `794210111d09349565be252c8fd7f604185b4920`, draft, 27/28 GitHub checks passing, 1 skipped, 0 failures)
- **Review addressed:** GPT-6.2 Sol comment `8167424135` (28 December 2026)
- **Checked date:** 28 December 2026
- **Scope note:** Editorial draft. Nothing sent, published or deployed.

## Live Verification Summary (28 December 2026)

| Check | Endpoint | Live Result | Verdict |
| --- | --- | --- | --- |
| Homepage | `https://theairesourcehub.com/` | `HTTP 200` (59,233 bytes), title `AI Resource Hub - Live Model Leaderboard, Pricing, Benchmarks, and AI News`, `leaderboard/scoreboard` markup present | Live; **stale-scoreboard check required before Release sends** |
| News index | `https://theairesourcehub.com/news/` | `HTTP 200` (71,909 bytes) | Live |
| Models directory | `https://theairesourcehub.com/models/` | `HTTP 200` (155,018 bytes) | Live |
| Model prices | `https://theairesourcehub.com/model-prices/` | `HTTP 200`, linked from the homepage | Confirm the freshness of the published data before release |
| Email PNG logo | `https://theairesourcehub.com/logo-email.png` | `HTTP 200`, `image/png`, `12,462` bytes, SHA-256 `e0d7059020973313109e2d78d37dde3206eaa3200f13400db22aa404673a7fee` | Verified live PNG |

## Weekly digest draft for 28 December 2026

**Subject:** AI Resource Hub Weekly Digest - 28 December 2026

**Preheader:** Five AI stories from the Hub and links to the model directory and price list.

### Top Stories (Live Hub Story URLs Verified HTTP 200 on 28 December 2026)

1. [2026 was the year that AI changed security forever](https://theairesourcehub.com/news/2026-12-28/2026-was-the-year-that-ai-changed-security-forever-0dedfc/)
2. [Can a word-guessing game keep AI under control?](https://theairesourcehub.com/news/2026-12-28/can-a-word-guessing-game-keep-ai-under-control-018aaf/)
3. [I'm ready to hand my inbox over to AI](https://theairesourcehub.com/news/2026-12-28/im-ready-to-hand-my-inbox-over-to-ai-5a5a3c/)
4. [The year AI broke our faith in the written world](https://theairesourcehub.com/news/2026-12-28/the-year-ai-broke-our-faith-in-the-written-world-9cddf2/)
5. [Trump refuses to sign tougher AI export control bill, but will let it become law](https://theairesourcehub.com/news/2026-12-28/trump-refuses-to-sign-tougher-ai-export-control-bill-but-will-let-it-cff451/)

Browse all coverage: https://theairesourcehub.com/news/

### Models and Pricing Update (Honest Evidence Status)

Browse the live model directory: https://theairesourcehub.com/models/

Browse the live model price list: https://theairesourcehub.com/model-prices/
- **Models referenced in `#614` awaiting fresh published scores / prices:**
  - Kimi K3.1 Pro - **no score yet**
  - MiniMax M3.1 Flash - **no score yet**
  - Flint - **no score yet**
  - Timestral - **no score yet**
  - Mercury 3 - **no score yet**
  - Nemotron 3.5 Bolt - **no score yet**
  - Gemini 4 Argon - **no score yet**
  - Muse Wonder - **no score yet**
  - Muse Spark - **no score yet**

*(Release note: swap any row marked "no score yet" only after the fresh model and price run lands with verified primary URLs.)*

### Homepage Scoreboard Note

The live homepage (`https://theairesourcehub.com/`) currently contains leaderboard/scoreboard markup (title advertises *Live Model Leaderboard*). Per `#614`, Release must either:

1. **Refresh** the homepage scoreboard snapshot from current verified evidence (replacing the 12 June snapshot noted in `#614`), **or**
2. **Remove** the scoreboard from the front door until the fresh model and price run is live.

## Email Header HTML & Image-Blocked Fallback Preview

The current template uses a decorative PNG with an empty alt attribute and adjacent live text reading **The AI Resource Hub**. The authored colour `#ab521d` on `#f6f0e3` has 4.67:1 contrast.

```html
<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 16px;"><tr>
<td style="padding:0 10px 0 0;vertical-align:middle;"><img src="https://theairesourcehub.com/logo-email.png" width="36" height="36" alt="" style="display:block;border:0;border-radius:8px;"></td>
<td style="vertical-align:middle;font-size:12px;letter-spacing:2px;text-transform:uppercase;color:#ab521d;font-weight:bold;">The AI Resource Hub</td>
</tr></table>
```

The live brand text remains in the markup when the image is blocked. Verification in an actual inbox remains a release check.

## Exact "Done when" Mapping (`rooms-os-hub#614`)

- **"News items have Hub story pages, proved with a live URL"** -> Met by the 5 live `/news/2026-12-28/...` story links verified on `https://theairesourcehub.com/` (`HTTP 200`, 28 December 2026).
- **"Fresh model and price run published, with pages for recent models where evidence exists (or 'no score yet')"** -> Draft marks all 9 listed models honestly as **`no score yet`** and notes `/models/` is live (`HTTP 200`) and `/model-prices/` is the live pricing route. Fresh model/price publication itself remains with Release.
- **"Homepage scoreboards refreshed from current evidence or taken off the front door"** -> Live homepage still renders leaderboard/scoreboard markup (`has_board=True`); Release gate recorded above (refresh from verified evidence or remove before sending).
- **"A PNG logo served from theairesourcehub.com that email clients can show"** -> Met for serving and URL validation by PR `#394` (`https://theairesourcehub.com/logo-email.png`, `HTTP 200`, `12,462` bytes, `192x192` 8-bit RGBA, SHA-256 `e0d7059020973313109e2d78d37dde3206eaa3200f13400db22aa404673a7fee`, 18/18 unit tests passing, 27/28 CI green). **Remaining Release/device blocker:** real inbox client screenshot verification (light mode, dark mode and image-blocked fallback).
