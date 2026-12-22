#!/usr/bin/env bash
# Publish generated data to main through the release gate.
#
# main is protected by a required "release-gate" check, so a direct bot push
# is rejected (GH006). This delegates to publish-via-gate.sh, which pushes to
# a bot branch, opens or reuses a pull request, waits for the required check,
# and squash-merges.
#
# Usage: push-generated-data.sh ["<pr title>"] [<branch-slug>]
set -euo pipefail

exec bash "$(dirname "$0")/publish-via-gate.sh" \
  "${1:-chore: publish generated data}" \
  "${2:-generated-data}"
