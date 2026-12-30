# Workflow alert recorder

Failed watched workflows and missed or stale schedules insert a row into
`public.rooms_os_alert_events`. Rooms OS NOW reads that table through
`public.rooms_os_alert_feed_v`.

The recorder requires TLS with certificate verification using the Node platform
trust store. Connection URL `ssl`, `sslmode`, `sslcert`, `sslkey`, `sslrootcert`
and `uselibpqcompat` options are removed before passing the URL to pg, so URL
parsing cannot replace this policy or load certificate/key files. Other URL
options are preserved. A URL requesting plaintext or unverified TLS is upgraded
to verified TLS; a server without a trusted certificate fails delivery.

The database URL is read only from `ROOMS_OS_DATABASE_URL`. If that secret is
absent, the alert run fails closed and writes `NOT DELIVERED`. This repository
does not add the secret.

These workflows do not open a GitHub Issue and do not change the repository
Issues setting.

Run the offline regression with:

```sh
node --test .github/scripts/record-workflow-alert.test.mjs
node --check .github/scripts/record-workflow-alert.mjs
node --check .github/scripts/check-missed-schedules.mjs
```

The regression reads source and injects synthetic process, filesystem and pg
objects. It never reads real environment or credential files. It does not prove
a real TLS handshake, ledger delivery or NOW reader visibility. Those remain
owner-controlled acceptance dependencies after merge, once
`ROOMS_OS_DATABASE_URL` is present.
