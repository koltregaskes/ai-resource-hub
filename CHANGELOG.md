# Changelog

## Unreleased

- Recheck the newsletter worker and outside links on current main (rooms-os-hub #2241): all 36 newsletter tests pass, the built-site link check finds no broken internal links, and the outside-link crawl finds none broken. The four dead links named in the issue (two Mistral pages, one OpenAI help page, one news link) no longer appear in the built site or answer again. No code change was needed; the fixes had landed through later work.
- Add a sourced MiniMax M4 model page (API, prices, weights status, MiniMax's own benchmark claims labelled as such) and a successor link on MiniMax M3; the reviewed-page labels now name the model's own vendor instead of always OpenAI (rooms-os-hub #2444).
- Add sourced GPT-6.2 Astra and Sol model-page evidence, scoped API prices, separately labelled vendor claims, and predecessor successor links (rooms-os-hub #2055).
