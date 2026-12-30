import {
  insertAlertEvent,
  redact,
  requireDatabaseUrl,
  withAlertClient,
  writeSummary,
} from "./record-alert-event.mjs";

const required = [
  "ALERT_RUN_ID",
  "ALERT_REPOSITORY",
  "ALERT_WORKFLOW",
  "ALERT_HTML_URL",
  "ALERT_OCCURRED_AT",
];

function detailLines() {
  return [
    `- Repository: ${process.env.ALERT_REPOSITORY || ""}`,
    `- Workflow: ${process.env.ALERT_WORKFLOW || ""}`,
    `- Conclusion: ${process.env.ALERT_CONCLUSION || ""}`,
    `- Run: ${process.env.ALERT_HTML_URL || ""}`,
    `- Run ID: ${process.env.ALERT_RUN_ID || ""}`,
    `- SHA: ${process.env.ALERT_HEAD_SHA || ""}`,
    `- Branch: ${process.env.ALERT_HEAD_BRANCH || ""}`,
    `- Event: ${process.env.ALERT_EVENT || ""}`,
    `- Actor: ${process.env.ALERT_TRIGGERING_ACTOR || process.env.ALERT_ACTOR || ""}`,
    `- Time: ${process.env.ALERT_OCCURRED_AT || ""}`,
  ];
}

function failClosed(reason) {
  writeSummary("NOT DELIVERED: workflow failure alert", [
    `Reason: ${reason}`,
    "",
    ...detailLines(),
    "",
    "Route: public.rooms_os_alert_events in rooms-os-cloud-postgres / neondb.",
    "Key: (source_system, source_stream, source_event_id) = (github-actions, owner/repo, run id).",
    "Reader: public.rooms_os_alert_feed_v, which Rooms OS NOW already reads.",
    "This workflow does not open a GitHub Issue and does not change the repository Issues setting.",
  ]);
  process.exit(1);
}

const missing = required.filter((name) => !process.env[name]);
try {
  requireDatabaseUrl();
} catch (error) {
  failClosed(
    [error.message, missing.length ? `Missing payload: ${missing.join(", ")}.` : ""]
      .filter(Boolean)
      .join(" "),
  );
}
if (missing.length > 0) {
  failClosed(`Missing payload: ${missing.join(", ")}.`);
}

const repository = process.env.ALERT_REPOSITORY;
const runId = String(process.env.ALERT_RUN_ID);
const workflow = process.env.ALERT_WORKFLOW;
const conclusion = process.env.ALERT_CONCLUSION || "failure";
const htmlUrl = process.env.ALERT_HTML_URL;
const headSha = process.env.ALERT_HEAD_SHA || "";
const headBranch = process.env.ALERT_HEAD_BRANCH || "";
const eventName = process.env.ALERT_EVENT || "";
const actor = process.env.ALERT_ACTOR || "";
const triggeringActor = process.env.ALERT_TRIGGERING_ACTOR || actor;
const occurredAt = process.env.ALERT_OCCURRED_AT;
const workflowPath = process.env.ALERT_WORKFLOW_PATH || "";

const metadata = {
  repository,
  workflow,
  workflowPath,
  workflowRunId: runId,
  conclusion,
  headSha,
  headBranch,
  event: eventName,
  triggeringActor,
  actor,
  linearIssue: "KOL-6328",
  route: "rooms_os_alert_events",
  producer: "workflow-failure-alert",
  issuesEnabled: false,
};

const summary = [
  `${workflow} ${conclusion} in ${repository}.`,
  `Run ${runId} on ${headBranch} at ${headSha.slice(0, 7) || "unknown"}.`,
  `Event ${eventName || "unknown"}, actor ${triggeringActor || "unknown"}, time ${occurredAt}.`,
  htmlUrl,
].join(" ");

try {
  const result = await withAlertClient((client) =>
    insertAlertEvent(client, {
      repository,
      sourceEventId: runId,
      eventKind: "workflow_failure",
      severity: "WARN",
      title: `${workflow} failed`,
      summary,
      sourceRefType: "github_actions_run",
      sourceUrl: htmlUrl,
      occurredAt,
      metadata,
    }),
  );

  writeSummary("DELIVERED: workflow failure alert", [
    `Alert id: ${result.alertId}`,
    `Ingested at: ${result.ingestedAt}`,
    result.deduped
      ? "Deduped: this run id was already in rooms_os_alert_events."
      : "Inserted one rooms_os_alert_events row.",
    "",
    ...detailLines(),
    "",
    "Route: public.rooms_os_alert_events. Reader: public.rooms_os_alert_feed_v.",
  ]);
} catch (error) {
  failClosed(`database error ${redact(error)}`);
}
