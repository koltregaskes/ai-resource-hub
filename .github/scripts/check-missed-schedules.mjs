import { SCHEDULED_WORKFLOWS } from "./watched-workflows.mjs";
import {
  insertAlertEvent,
  redact,
  requireDatabaseUrl,
  withAlertClient,
  writeSummary,
} from "./record-alert-event.mjs";

const MAIN_EVENTS = new Set(["schedule", "workflow_dispatch"]);
const PAGE_SIZE = 100;
const MAX_PAGES = 10;

export function actualStartMs(run) {
  const started = Date.parse(run?.run_started_at || "");
  return Number.isFinite(started) ? started : NaN;
}

export function latestMainRun(runs) {
  const eligible = (runs || []).filter((run) => {
    const branch = run.head_branch || "";
    const event = run.event || "";
    return branch === "main" && MAIN_EVENTS.has(event) && Number.isFinite(actualStartMs(run));
  });
  eligible.sort((a, b) => actualStartMs(b) - actualStartMs(a));
  return eligible[0] || null;
}

export function missedSchedule(workflow, runs, nowMs) {
  const latest = latestMainRun(runs);
  const startedAt = latest ? actualStartMs(latest) : NaN;
  if (Number.isFinite(startedAt) && nowMs - startedAt <= workflow.staleAfterMs) {
    return null;
  }
  const occurredAt = new Date(nowMs).toISOString();
  const slot = occurredAt.slice(0, 13);
  const lastStart = Number.isFinite(startedAt) ? new Date(startedAt).toISOString() : "never";
  return {
    workflow,
    latest,
    occurredAt,
    sourceEventId: `missed-schedule:${workflow.file}:${slot}`,
    title: `${workflow.name} schedule missed or stale`,
    summary: [
      `${workflow.name} has no main schedule or dispatch start within ${Math.round(workflow.staleAfterMs / 3600000)} hours.`,
      `Cron ${workflow.cron}.`,
      `Last main start: ${lastStart}.`,
      latest?.html_url || "",
    ].filter(Boolean).join(" "),
  };
}

async function githubJson(url, token, fetchImpl = fetch) {
  const response = await fetchImpl(url, {
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "ai-resource-hub-schedule-watchdog",
    },
  });
  if (!response.ok) {
    throw new Error(`GitHub Actions API returned ${response.status}`);
  }
  return response.json();
}

export function workflowRunsUrl({ repository, file, page }) {
  const params = new URLSearchParams({
    branch: "main",
    per_page: String(PAGE_SIZE),
    page: String(page),
  });
  return `https://api.github.com/repos/${repository}/actions/workflows/${encodeURIComponent(file)}/runs?${params}`;
}

export async function loadWorkflowRuns({
  repository,
  token,
  file,
  workflow,
  nowMs,
  fetchImpl = fetch,
}) {
  const runs = [];
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const body = await githubJson(
      workflowRunsUrl({ repository, file, page }),
      token,
      fetchImpl,
    );
    const pageRuns = body.workflow_runs || [];
    runs.push(...pageRuns);
    if (pageRuns.length < PAGE_SIZE) break;
    if (workflow && Number.isFinite(nowMs) && latestMainRun(runs)) {
      const startedAt = actualStartMs(latestMainRun(runs));
      if (nowMs - startedAt <= workflow.staleAfterMs) break;
    }
  }
  return runs;
}

function failClosed(reason, extra = []) {
  writeSummary("NOT DELIVERED: missed schedule alert", [
    `Reason: ${reason}`,
    "",
    ...extra,
    "",
    "Route: public.rooms_os_alert_events in rooms-os-cloud-postgres / neondb.",
    "This workflow does not open a GitHub Issue and does not change the repository Issues setting.",
  ]);
  process.exit(1);
}

const isDirectRun = process.argv[1] && process.argv[1].endsWith("check-missed-schedules.mjs");
if (isDirectRun) {
  const repository = process.env.ALERT_REPOSITORY || process.env.GITHUB_REPOSITORY || "";
  const token = process.env.GITHUB_TOKEN || "";
  const nowMs = process.env.ALERT_NOW ? Date.parse(process.env.ALERT_NOW) : Date.now();

  try {
    requireDatabaseUrl();
  } catch (error) {
    failClosed(error.message);
  }
  if (!repository) failClosed("ALERT_REPOSITORY is not set.");
  if (!token) failClosed("GITHUB_TOKEN is not set.");
  if (!Number.isFinite(nowMs)) failClosed("ALERT_NOW is not a valid timestamp.");

  try {
    const missed = [];
    for (const workflow of SCHEDULED_WORKFLOWS) {
      const runs = await loadWorkflowRuns({
        repository,
        token,
        file: workflow.file,
        workflow,
        nowMs,
      });
      const finding = missedSchedule(workflow, runs, nowMs);
      if (finding) missed.push(finding);
    }

    if (missed.length === 0) {
      writeSummary("OK: scheduled workflows are within grace", [
        `Checked ${SCHEDULED_WORKFLOWS.length} scheduled workflows on ${repository}.`,
        "No missed or stale schedule was recorded.",
      ]);
      process.exit(0);
    }

    const delivered = await withAlertClient(async (client) => {
      const rows = [];
      for (const finding of missed) {
        const result = await insertAlertEvent(client, {
          repository,
          sourceEventId: finding.sourceEventId,
          eventKind: "missed_schedule",
          severity: "WARN",
          title: finding.title,
          summary: finding.summary,
          sourceRefType: "github_actions_schedule",
          sourceUrl: finding.latest?.html_url || `https://github.com/${repository}/actions/workflows/${finding.workflow.file}`,
          occurredAt: finding.occurredAt,
          metadata: {
            repository,
            workflow: finding.workflow.name,
            workflowFile: finding.workflow.file,
            cron: finding.workflow.cron,
            lastRunId: finding.latest?.id ? String(finding.latest.id) : "",
            lastEvent: finding.latest?.event || "",
            lastStartedAt: finding.latest?.run_started_at || "",
            linearIssue: "KOL-6328",
            route: "rooms_os_alert_events",
            producer: "schedule-watchdog",
            issuesEnabled: false,
          },
        });
        rows.push({ finding, result });
      }
      return rows;
    });

    writeSummary("DELIVERED: missed schedule alert", [
      `Recorded ${delivered.length} missed or stale schedule row(s).`,
      "",
      ...delivered.map(({ finding, result }) =>
        `- ${finding.workflow.name}: alert ${result.alertId}${result.deduped ? " (deduped)" : ""}`,
      ),
      "",
      "Route: public.rooms_os_alert_events. Reader: public.rooms_os_alert_feed_v.",
    ]);
  } catch (error) {
    failClosed(redact(error));
  }
}
