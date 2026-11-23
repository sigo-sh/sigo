#!/usr/bin/env bash
# 给一张票开打磨子会话：在当前 herdr tab 开 pane → 起 claude（opus）→ 发首条指令 → 确认开工。
#
#   spawn.sh <SIG-n> <right|down> "<这票的重点，一行>"
#
# 成功：末行 `spawned <terminal> <ticket>`，退出 0。失败：打印原因，退出非 0，pane 留着供人看。
set -euo pipefail

TICKET=$1 PLACE=$2 FOCUS=$3
MODEL=${A2T_MODEL:-claude-opus-5-5}

[ -n "${HC_TERMINAL_ID:-}" ] || { echo "不在 herdr-core 终端里（缺 HC_TERMINAL_ID）"; exit 2; }
case "$PLACE" in right|down) ;; *) echo "place 只能是 right / down"; exit 2;; esac
case "$FOCUS" in *$'\n'*) echo "重点必须单行"; exit 2;; esac

ROOT=$(git rev-parse --show-toplevel)
BRIEF="$ROOT/.agents/skills/architecture-to-tickets/references/brief.md"
[ -f "$BRIEF" ] || { echo "找不到 $BRIEF"; exit 2; }

PROMPT="你负责 Multica 票 ${TICKET}，编排者终端 ${HC_TERMINAL_ID}。先完整读 ${BRIEF} 并照做。重点：${FOCUS}"

OUT=$(python3 - "$MODEL" "$PROMPT" "$ROOT" "$PLACE" "$TICKET" <<'PY' | xargs -0 herdr-app do terminal.open
import json, sys
model, prompt, root, place, name = sys.argv[1:]
sys.stdout.write(json.dumps({"argv": ["claude", "--model", model, prompt],
                             "folder": root, "place": place, "name": name}))
PY
)
TERM_ID=$(printf '%s' "$OUT" | python3 -c 'import json,sys;print(json.load(sys.stdin)["terminal"])')

# 等它真的开工：claude 启动 + 读首条指令，通常 10–30s
for _ in $(seq 1 20); do
  STATE=$(hc get "$TERM_ID" 2>/dev/null | python3 -c 'import json,sys;print((json.load(sys.stdin).get("status") or {}).get("state",""))' 2>/dev/null || true)
  [ "$STATE" = working ] && { echo "spawned $TERM_ID $TICKET"; exit 0; }
  sleep 3
done
echo "$TERM_ID 60s 内没进入 working，先 hc read $TERM_ID --lines 40 看屏幕（信任弹窗 / 登录 / 首条指令丢失）"
exit 1
