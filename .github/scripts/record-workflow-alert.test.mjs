import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { alertConnectionOptions } from "./alert-connection-options.mjs";
import { insertAlertEvent } from "./record-alert-event.mjs";
import {
  latestMainRun,
  loadWorkflowRuns,
  missedSchedule,
  workflowRunsUrl,
} from "./check-missed-schedules.mjs";
import {
  ALERT_WORKFLOW_NAMES,
  SCHEDULED_WORKFLOWS,
  WATCHED_WORKFLOWS,
} from "./watched-workflows.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, "..", "..");
const workflowsDir = join(repoRoot, ".github", "workflows");

function workflowName(file) {
  const text = readFileSync(join(workflowsDir, file), "utf8");
  const match = text.match(/^name:\s*(.+)$/m);
  assert.ok(match, `${file} has a name`);
  return match[1].trim();
}

test("connection URL cannot replace verified TLS or read certificate files", () => {
  for (const suffix of ["", "?sslmode=disable", "?sslmode=no-verify", "?sslmode=require",
    "?ssl=false", "?sslmode=prefer&uselibpqcompat=true", "?sslcert=x&sslkey=y&sslrootcert=z",
    "?SSLMODE=disable&sslmode=require&application_name=alert"]) {
    const options = alertConnectionOptions(`postgres://fake:fixture@db.invalid/fixture${suffix}`);
    assert.equal(options.ssl.rejectUnauthorized, true);
    const parsed = new URL(options.connectionString);
    assert.ok([...parsed.searchParams.keys()].every((key) => !/^(ssl|uselibpqcompat)/i.test(key)));
    assert.equal(parsed.hostname, "db.invalid");
    if (suffix.includes("application_name")) assert.equal(parsed.searchParams.get("application_name"), "alert");
  }
});

test("alert sources never disable certificate verification", () => {
  const files = [
    "alert-connection-options.mjs",
    "record-alert-event.mjs",
    "record-workflow-alert.mjs",
    "check-missed-schedules.mjs",
  ];
  for (const file of files) {
    const source = readFileSync(join(here, file), "utf8");
    assert.equal(source.includes("rejectUnauthorized: false"), false, file);
    assert.equal(source.includes("rejectUnauthorized:false"), false, file);
  }
  const helper = readFileSync(join(here, "alert-connection-options.mjs"), "utf8");
  assert.match(helper, /rejectUnauthorized:\s*true/);
});

test("watch list matches current main workflow names, including freshness and scrape", () => {
  const files = readdirSync(workflowsDir).filter((name) => name.endsWith(".yml"));
  const repoNames = files
    .map((file) => ({ file, name: workflowName(file) }))
    .filter((item) => !ALERT_WORKFLOW_NAMES.includes(item.name));
  assert.deepEqual(
    repoNames.map((item) => item.name).sort(),
    WATCHED_WORKFLOWS.map((item) => item.name).sort(),
  );
  for (const watched of WATCHED_WORKFLOWS) {
    assert.equal(workflowName(watched.file), watched.name);
  }
  assert.ok(WATCHED_WORKFLOWS.some((item) => item.name === "Hourly freshness honesty"));
  assert.ok(WATCHED_WORKFLOWS.some((item) => item.name === "Update data (scrape + rebuild)"));
  const alertYaml = readFileSync(join(workflowsDir, "workflow-failure-alert.yml"), "utf8");
  for (const watched of WATCHED_WORKFLOWS) {
    assert.match(alertYaml, new RegExp(`- "${watched.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`));
  }
  assert.equal(alertYaml.includes("issues: write"), false);
  const watchdogYaml = readFileSync(join(workflowsDir, "schedule-watchdog.yml"), "utf8");
  assert.equal(watchdogYaml.includes("issues: write"), false);
  assert.match(watchdogYaml, /ROOMS_OS_DATABASE_URL/);
});

test("scheduled watch list matches workflow cron lines", () => {
  for (const scheduled of SCHEDULED_WORKFLOWS) {
    const text = readFileSync(join(workflowsDir, scheduled.file), "utf8");
    assert.match(text, new RegExp(`cron:\\s*['"]${scheduled.cron.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}['"]`));
    assert.equal(workflowName(scheduled.file), scheduled.name);
  }
});

test("parameterized insert uses the ledger unique key", async () => {
  const queries = [];
  const client = {
    async query(sql, params) {
      queries.push({ sql, params });
      return { rows: [{ id: "fixture-id", ingested_at: "2026-12-30T10:00:00Z" }] };
    },
  };
  const result = await insertAlertEvent(client, {
    repository: "fixture/repo",
    sourceEventId: "123",
    eventKind: "workflow_failure",
    title: "Validate failed",
    summary: "Validate failure",
    sourceRefType: "github_actions_run",
    sourceUrl: "https://example.invalid/runs/123",
    occurredAt: "2026-12-30T10:00:00Z",
    metadata: { producer: "workflow-failure-alert" },
  });
  assert.equal(result.alertId, "fixture-id");
  assert.equal(queries.length, 1);
  assert.match(queries[0].sql, /INSERT INTO public.rooms_os_alert_events/);
  assert.match(queries[0].sql, /ON CONFLICT \(source_system, source_stream, source_event_id\) DO NOTHING/);
  assert.equal(queries[0].params[0], "fixture/repo");
  assert.equal(queries[0].params[1], "123");
  assert.equal(queries[0].params[2], "workflow_failure");
});

test("duplicate event returns the existing ledger id", async () => {
  const client = {
    calls: 0,
    async query() {
      this.calls += 1;
      if (this.calls === 1) return { rows: [] };
      return { rows: [{ id: "existing", ingested_at: "fixture-time" }] };
    },
  };
  const result = await insertAlertEvent(client, {
    repository: "fixture/repo",
    sourceEventId: "missed-schedule:scrape.yml:2026-12-30T10",
    eventKind: "missed_schedule",
    title: "Update data (scrape + rebuild) schedule missed or stale",
    summary: "stale",
    sourceRefType: "github_actions_schedule",
    sourceUrl: "https://example.invalid/actions",
    occurredAt: "2026-12-30T10:07:00Z",
    metadata: {},
  });
  assert.equal(result.deduped, true);
  assert.equal(result.alertId, "existing");
});

test("a recent main schedule is not missed, a stale one is", () => {
  const workflow = SCHEDULED_WORKFLOWS.find((item) => item.file === "scrape.yml");
  const now = Date.parse("2026-12-30T10:07:00Z");
  const fresh = missedSchedule(workflow, [{
    id: 1,
    head_branch: "main",
    event: "schedule",
    status: "completed",
    run_started_at: "2026-12-30T09:12:00Z",
    html_url: "https://example.invalid/runs/1",
  }], now);
  assert.equal(fresh, null);

  const stale = missedSchedule(workflow, [{
    id: 2,
    head_branch: "main",
    event: "schedule",
    status: "completed",
    run_started_at: "2026-12-30T03:28:00Z",
    html_url: "https://example.invalid/runs/2",
  }], now);
  assert.ok(stale);
  assert.equal(stale.sourceEventId, "missed-schedule:scrape.yml:2026-12-30T10");
  assert.match(stale.title, /missed or stale/);

  const inProgressRecent = missedSchedule(workflow, [{
    id: 3,
    head_branch: "main",
    event: "schedule",
    status: "in_progress",
    run_started_at: "2026-12-30T09:12:00Z",
  }], now);
  assert.equal(inProgressRecent, null);
});

test("a queued run does not hide a stale last start", () => {
  const workflow = SCHEDULED_WORKFLOWS.find((item) => item.file === "scrape.yml");
  const now = Date.parse("2026-12-30T10:07:00Z");
  const stale = missedSchedule(workflow, [
    {
      id: 4,
      head_branch: "main",
      event: "schedule",
      status: "queued",
      created_at: "2026-12-30T10:06:00Z",
    },
    {
      id: 2,
      head_branch: "main",
      event: "schedule",
      status: "completed",
      run_started_at: "2026-12-29T03:28:00Z",
      html_url: "https://example.invalid/runs/2",
    },
  ], now);
  assert.ok(stale);
  assert.match(stale.summary, /Last main start: 2026-12-29T03:28:00.000Z/);
});

test("workflow run listing asks for main and paginates past push runs", async () => {
  const workflow = SCHEDULED_WORKFLOWS.find((item) => item.file === "launch-links.yml");
  const now = Date.parse("2026-12-30T10:07:00Z");
  const pages = [];
  const fetchImpl = async (url) => {
    pages.push(url);
    const parsed = new URL(url);
    assert.equal(parsed.searchParams.get("branch"), "main");
    const page = parsed.searchParams.get("page");
    if (page === "1") {
      return {
        ok: true,
        async json() {
          return {
            workflow_runs: Array.from({ length: 100 }, (_, index) => ({
              id: 1000 + index,
              head_branch: "main",
              event: "push",
              status: "completed",
              run_started_at: "2026-12-30T09:00:00Z",
            })),
          };
        },
      };
    }
    return {
      ok: true,
      async json() {
        return {
          workflow_runs: [{
            id: 8,
            head_branch: "main",
            event: "schedule",
            status: "completed",
            run_started_at: "2026-12-29T05:31:00Z",
            html_url: "https://example.invalid/runs/8",
          }],
        };
      },
    };
  };
  const runs = await loadWorkflowRuns({
    repository: "fixture/repo",
    token: "fixture-token",
    file: workflow.file,
    workflow,
    nowMs: now,
    fetchImpl,
  });
  assert.equal(pages.length, 2);
  assert.equal(workflowRunsUrl({ repository: "fixture/repo", file: workflow.file, page: 1 }).includes("branch=main"), true);
  assert.equal(missedSchedule(workflow, runs, now), null);
});

test("pull request runs do not hide a missed main schedule", () => {
  const latest = latestMainRun([
    {
      id: 9,
      head_branch: "feature",
      event: "pull_request",
      status: "completed",
      run_started_at: "2026-12-30T10:00:00Z",
    },
    {
      id: 8,
      head_branch: "main",
      event: "schedule",
      status: "completed",
      run_started_at: "2026-12-29T05:31:00Z",
    },
  ]);
  assert.equal(latest.id, 8);
});

test("missing connection fails closed without printing a URL", () => {
  const result = spawnSync(process.execPath, [join(here, "record-workflow-alert.mjs")], {
    encoding: "utf8",
    env: {
      PATH: process.env.PATH,
      ALERT_RUN_ID: "123",
      ALERT_REPOSITORY: "fixture/repo",
      ALERT_WORKFLOW: "Validate",
      ALERT_HTML_URL: "https://example.invalid/runs/123",
      ALERT_OCCURRED_AT: "2026-12-30T10:00:00Z",
    },
  });
  assert.equal(result.status, 1);
  assert.match(result.stdout, /NOT DELIVERED/);
  assert.match(result.stdout, /ROOMS_OS_DATABASE_URL is not set/);
  assert.equal(result.stdout.includes("postgres://"), false);
});

test("watchdog missing connection fails closed", () => {
  const result = spawnSync(process.execPath, [join(here, "check-missed-schedules.mjs")], {
    encoding: "utf8",
    env: {
      PATH: process.env.PATH,
      GITHUB_TOKEN: "fixture-token",
      ALERT_REPOSITORY: "fixture/repo",
    },
  });
  assert.equal(result.status, 1);
  assert.match(result.stdout, /NOT DELIVERED/);
  assert.match(result.stdout, /ROOMS_OS_DATABASE_URL is not set/);
});
