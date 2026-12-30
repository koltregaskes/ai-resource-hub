// Current ai-resource-hub main workflows. Names must match the workflow `name:`
// fields so workflow_run can watch them. Dependabot and the alert workflows
// themselves are excluded.

export const WATCHED_WORKFLOWS = [
  { name: "Validate", file: "validate.yml" },
  { name: "Deploy to GitHub Pages", file: "deploy.yml" },
  { name: "Update data (scrape + rebuild)", file: "scrape.yml" },
  { name: "Refresh provider status", file: "status-refresh.yml" },
  { name: "Hourly freshness honesty", file: "launch-freshness.yml" },
  { name: "Launch links and redirects", file: "launch-links.yml" },
  { name: "Launch built SEO", file: "launch-seo-built.yml" },
  { name: "Launch phone geometry and accessibility", file: "launch-phone.yml" },
  { name: "Launch dependency audit", file: "launch-dependencies.yml" },
  { name: "Pages host policy", file: "launch-host-policy.yml" },
  { name: "Security launch checks", file: "security.yml" },
  { name: "Blog article chronology", file: "chronology.yml" },
  { name: "Release gate (pre-promotion preview check)", file: "release-gate.yml" },
  { name: "Re-check official model prices", file: "model-prices-recheck.yml" },
  { name: "Publish scheduled articles", file: "publish-article-queue.yml" },
  { name: "Prepare AI and jobs source review", file: "ai-and-jobs-refresh.yml" },
  { name: "Prepare weekly Lab Standings snapshot", file: "lab-standings-snapshot.yml" },
];

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

// Grace is longer than the cron interval so a delayed GitHub schedule is not
// treated as missed on the first late hour. A later start still clears it.
export const SCHEDULED_WORKFLOWS = [
  {
    name: "Update data (scrape + rebuild)",
    file: "scrape.yml",
    cron: "12 * * * *",
    staleAfterMs: 3 * HOUR_MS,
  },
  {
    name: "Refresh provider status",
    file: "status-refresh.yml",
    cron: "42 * * * *",
    staleAfterMs: 3 * HOUR_MS,
  },
  {
    name: "Publish scheduled articles",
    file: "publish-article-queue.yml",
    cron: "26 * * * *",
    staleAfterMs: 3 * HOUR_MS,
  },
  {
    name: "Re-check official model prices",
    file: "model-prices-recheck.yml",
    cron: "20 6 * * *",
    staleAfterMs: 36 * HOUR_MS,
  },
  {
    name: "Prepare weekly Lab Standings snapshot",
    file: "lab-standings-snapshot.yml",
    cron: "0 6 * * 1",
    staleAfterMs: 9 * DAY_MS,
  },
  {
    name: "Prepare AI and jobs source review",
    file: "ai-and-jobs-refresh.yml",
    cron: "30 6 * * 1",
    staleAfterMs: 9 * DAY_MS,
  },
  {
    name: "Security launch checks",
    file: "security.yml",
    cron: "17 5 * * 2",
    staleAfterMs: 9 * DAY_MS,
  },
  {
    name: "Launch links and redirects",
    file: "launch-links.yml",
    cron: "31 5 * * 2",
    staleAfterMs: 9 * DAY_MS,
  },
];

export const ALERT_WORKFLOW_NAMES = [
  "Workflow failure alert",
  "Schedule watchdog",
];
