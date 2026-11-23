#!/usr/bin/env bash
# 等子 session 真正停下：`hc wait` 默认约 2 分钟就超时，且「idle 但挂着后台 shell」不算停。
# 编排者在收尾（等 check / 等构建）时用它替代反复 hc wait。
#
#   wait-idle.sh <终端> [最长分钟数，默认 180]
# 末行：idle（真停了）| gone（终端没了）| timeout
set -uo pipefail

TERM_ID=$1 MAX_MIN=${2:-180}
json() { python3 -c "import json,sys;d=json.load(sys.stdin);print($1)" 2>/dev/null || true; }

deadline=$(( $(date +%s) + MAX_MIN * 60 ))
while [ "$(date +%s)" -lt "$deadline" ]; do
  RAW=$(hc get "$TERM_ID" 2>/dev/null || true)
  [ -n "$RAW" ] || { echo gone; exit 0; }
  case "$RAW" in *'"error"'*) echo gone; exit 0;; esac
  STATE=$(printf '%s' "$RAW" | json "(d.get('status') or {}).get('state','')")
  if [ "$STATE" != "working" ]; then
    SCREEN=$(hc read "$TERM_ID" --lines 0 2>/dev/null || true)
    # 「N shells still running」= 还有后台任务，不算停
    if ! printf '%s' "$SCREEN" | grep -Eq '[1-9][0-9]* shells?( still running)?'; then
      echo idle
      exit 0
    fi
  fi
  sleep 20
done
echo timeout
