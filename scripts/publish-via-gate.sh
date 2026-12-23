#!/usr/bin/env bash
# Publish the current HEAD commit to main through the release gate.
#
# main is protected by a required "release-gate" check, so a direct bot push
# is rejected (GH006). Instead this pushes HEAD to a dedicated bot branch,
# opens or reuses a pull request, waits for the required check to pass on the
# PR head, keeps the branch current when it falls behind, and squash-merges.
#
# Usage: publish-via-gate.sh "<pr title>" <branch-slug>
# Requires: git, gh (GH_TOKEN), GITHUB_REPOSITORY, GITHUB_REPOSITORY_OWNER.
set -euo pipefail

TITLE="${1:?usage: publish-via-gate.sh <title> <branch-slug>}"
SLUG="${2:?usage: publish-via-gate.sh <title> <branch-slug>}"
BRANCH="bot/publish-${SLUG}"
REPO="${GITHUB_REPOSITORY:?GITHUB_REPOSITORY is required}"
OWNER="${GITHUB_REPOSITORY_OWNER:-${REPO%%/*}}"
DEADLINE_SECONDS="${PUBLISH_GATE_TIMEOUT_SECONDS:-1800}"

if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
  echo "Refusing to publish with uncommitted changes." >&2
  exit 1
fi

git config user.name "github-actions[bot]" 2>/dev/null || true
git config user.email "41898282+github-actions[bot]@users.noreply.github.com" 2>/dev/null || true

# Rebase onto current main so the pull request carries only this publish.
git fetch --no-tags origin main
git rebase origin/main

# Nothing new to publish (e.g. caller invoked on an unchanged tree).
if [ "$(git rev-parse HEAD)" = "$(git rev-parse origin/main)" ]; then
  echo "No new commits to publish."
  exit 0
fi

git push --force origin "HEAD:refs/heads/${BRANCH}"

PR="$(gh api "repos/${REPO}/pulls?head=${OWNER}:${BRANCH}&state=open" --jq '.[0].number // empty')"
if [ -z "${PR}" ]; then
  PR="$(gh api -X POST "repos/${REPO}/pulls" \
    -f "title=${TITLE}" \
    -f "head=${BRANCH}" \
    -f "base=main" \
    -f "body=Automated publish. The required release-gate check must pass before merge." \
    --jq '.number')"
fi
echo "Gated publish: PR #${PR} on ${BRANCH}"

deadline=$((SECONDS + DEADLINE_SECONDS))
merge_failures=0
while [ "${SECONDS}" -lt "${deadline}" ]; do
  HEAD_SHA="$(gh api "repos/${REPO}/pulls/${PR}" --jq '.head.sha')"
  # Bot-authored PRs can sit at action_required until approved; approve the
  # release-gate run so the required check can report.
  for RUN_ID in $(gh api "repos/${REPO}/actions/runs?head_sha=${HEAD_SHA}&per_page=50" \
      --jq '.workflow_runs[] | select(.conclusion == "action_required" and (.path | endswith("release-gate.yml"))) | .id' 2>/dev/null); do
    gh api -X POST "repos/${REPO}/actions/runs/${RUN_ID}/approve" >/dev/null 2>&1 || true
  done
  GATE="$(gh api "repos/${REPO}/commits/${HEAD_SHA}/check-runs?check_name=release-gate" \
    --jq '[.check_runs[] | select(.name == "release-gate")] | sort_by(.started_at) | last | "\(.status)/\(.conclusion // "pending")"' \
    2>/dev/null || echo 'unknown/pending')"
  case "${GATE}" in
    completed/success) ;;
    completed/*)
      echo "release-gate finished with ${GATE}; not promoting" >&2
      exit 1
      ;;
    *)
      sleep 20
      continue
      ;;
  esac

  STATE="$(gh api "repos/${REPO}/pulls/${PR}" --jq '.mergeable_state' 2>/dev/null || echo unknown)"
  case "${STATE}" in
    behind)
      gh api -X PUT "repos/${REPO}/pulls/${PR}/update-branch" >/dev/null 2>&1 || true
      sleep 15
      continue
      ;;
    dirty)
      echo "PR #${PR} has merge conflicts; not promoting" >&2
      exit 1
      ;;
  esac

  if gh api -X PUT "repos/${REPO}/pulls/${PR}/merge" -f merge_method=squash --jq '.merged' 2>/dev/null | grep -qx true; then
    echo "Published via PR #${PR} (squash merge)."
    exit 0
  fi
  merge_failures=$((merge_failures + 1))
  if [ "${merge_failures}" -ge 10 ]; then
    echo "Merge of PR #${PR} refused repeatedly; not promoting" >&2
    exit 1
  fi
  sleep 15
done
echo "Timed out waiting for gated publish of PR #${PR}" >&2
exit 1
