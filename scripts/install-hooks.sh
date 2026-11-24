#!/usr/bin/env bash
# Installs the green-only pre-push hook into this clone.
cp "$(dirname "$0")/pre-push.hook" "$(git rev-parse --git-path hooks)/pre-push" && chmod +x "$(git rev-parse --git-path hooks)/pre-push" && echo installed
