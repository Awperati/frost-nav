#!/usr/bin/env bash
# Pushes main only when everything is green. Stops at the first failing step (set -e + explicit checks).
# Usage: scripts/push-green.sh        (commit first; this rebases on origin/main, checks, pushes, never force-pushes)
set -euo pipefail
cd "$(dirname "$0")/.."
[ -z "$(git status --porcelain)" ] || { echo "STOP: uncommitted changes"; exit 1; }
git fetch -q origin || { echo "STOP: error: git fetch failed (nothing was tested)"; exit 1; }
git rebase origin/main || { echo "STOP: error: rebase failed (nothing was tested)"; exit 1; }
echo "== commits to push:"; git log --oneline origin/main..HEAD
[ -n "$(git log origin/main..HEAD --oneline)" ] || { echo "nothing to push"; exit 0; }
echo "== typecheck"; npm run typecheck || { echo "STOP: typecheck failed"; exit 1; }
echo "== tests"
out=$(npm test 2>&1) || { echo "$out" | tail -30; echo "STOP: tests failed"; exit 1; }
echo "$out" | grep -E "Tests " 
if echo "$out" | grep -Eq "[0-9]+ failed"; then echo "STOP: failing tests"; exit 1; fi
git push origin main
echo "pushed $(git rev-parse --short HEAD)"
