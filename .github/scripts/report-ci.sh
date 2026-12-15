#!/bin/bash
# Posts this gate job's result to the dashboard push-collector (POST /ci/runs). Runs as the
# final workflow step on the self-hosted runner. It MUST NEVER fail the gate, so it exits 0 on
# every path, but it is never silent about a lost report: an empty URL prints a notice and a
# failed POST prints a warning annotation. (Until 2026-12 it swallowed POST errors, and the
# dashboard missed months of results behind green steps.)
# The warning holds the HTTP status or curl's exit code only: no URL, response body or secrets.
set -u

warn() { echo "::warning title=report-ci::collector POST failed ($1)"; }

if [ -z "${CI_COLLECTOR_URL:-}" ]; then
  echo "::notice title=report-ci::CI_COLLECTOR_URL is empty, result not reported"
  exit 0
fi

# conclusion = the workflow job.status, passed in as JOB_STATUS (success/failure/cancelled).
if ! body=$(jq -n \
  --arg repo "${GITHUB_REPOSITORY:-}" --arg node "${CI_REPORT_NODE:-}" \
  --arg conclusion "${JOB_STATUS:-unknown}" --arg sha "${GITHUB_SHA:-}" \
  --arg workflow "${GITHUB_WORKFLOW:-}" --arg branch "${GITHUB_REF_NAME:-}" \
  --arg run_id "${GITHUB_RUN_ID:-}" --arg run_attempt "${GITHUB_RUN_ATTEMPT:-}" \
  --arg job "${GITHUB_JOB:-}" \
  '{repo:$repo,node:$node,conclusion:$conclusion,sha:$sha,workflow:$workflow,branch:$branch,run_id:$run_id,run_attempt:$run_attempt,job:$job}'); then
  warn "jq could not build the body"
  exit 0
fi

status=$(curl -fsS --max-time 5 -o /dev/null -w '%{http_code}' -X POST "$CI_COLLECTOR_URL" \
  -H "Authorization: Bearer ${CI_COLLECTOR_TOKEN:-}" \
  -H "Content-Type: application/json" \
  -d "$body" 2>/dev/null)
rc=$?

# 000 means no HTTP answer at all (DNS, TLS, timeout), where curl's exit code says more.
# A redirect is not an error to curl -f, but the report did not land.
case "$status" in
  2??) [ "$rc" -eq 0 ] || warn "curl exit $rc" ;;
  "" | 000) [ "$rc" -eq 0 ] || warn "curl exit $rc" ;;
  *) warn "HTTP $status" ;;
esac
exit 0
