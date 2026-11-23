#!/usr/bin/env bash
# 开一张票的子 session：开 pane（直接起 agent，首条 prompt 走启动参数）→ 等底栏出现模型名 → 确认真的开工 → 记进状态文件。
# 首条 prompt 不用 `hc send`：它会把文本包成 <hc from=…> 标签，`/implement` 斜杠命令就失效了。
#
#   spawn.sh <PARENT> <ID> <flash|sonnet|opus> "<单行 prompt>"
#   ID 传父票号 = 统一 review 的修复轮：不写状态文件（父票不是子票）
#
# 驱动：herdr-core（`hc` 管终端，`herdr-app` 开 pane）。子 session 的 hc 终端 id 记进状态文件的 agent 字段，
# 之后的 watch / 读屏 / 发指令 / 关 pane 都用它。
#
# 环境变量（可选）：
#   PIPELINE_FLASH_MODEL   opencode 模型 id，默认 opencode-go/deepseek-v4.1-flash
#   PIPELINE_FLASH_LABEL   flash 底栏应出现的文字，默认 "DeepSeek V4.1 Flash|OpenCode Go"
#                          （任一 label 可用 | 分隔多个候选，命中一个即算就绪：窄 pane 里底栏会被截断，
#                          「… Flash 1017 OpenCode Go」常只剩前半截）
#   PIPELINE_SONNET_MODEL  claude 模型 id，默认 claude-sonnet-5-5
#   PIPELINE_SONNET_LABEL  sonnet 底栏应出现的模型名，默认 "Sonnet 5.5"
#   PIPELINE_OPUS_MODEL    claude 模型 id，默认 claude-opus-5-5
#   PIPELINE_OPUS_LABEL    opus 底栏应出现的模型名，默认 "Opus 5.5"
#   PIPELINE_SPLIT         pane 放在编排者 pane 的哪一侧：right（默认）/ down
# 成功：stdout 末行 `spawned <pane> <terminal>`，退出 0。任何一步不对：打印原因，退出非 0，pane 留着供人看。
set -euo pipefail

PARENT=$1 ID=$2 MODEL=$3 PROMPT=$4
HERE=$(cd "$(dirname "$0")" && pwd)
FLASH_MODEL=${PIPELINE_FLASH_MODEL:-opencode-go/deepseek-v4.1-flash}
FLASH_LABEL=${PIPELINE_FLASH_LABEL:-DeepSeek V4.1 Flash|OpenCode Go}
SONNET_MODEL=${PIPELINE_SONNET_MODEL:-claude-sonnet-5-5}
SONNET_LABEL=${PIPELINE_SONNET_LABEL:-Sonnet 5.5}
OPUS_MODEL=${PIPELINE_OPUS_MODEL:-claude-opus-5-5}
OPUS_LABEL=${PIPELINE_OPUS_LABEL:-Opus 5.5}
SPLIT=${PIPELINE_SPLIT:-right}

[ -n "${HC_TERMINAL_ID:-}" ] || { echo "不在 herdr-core 终端里（缺 HC_TERMINAL_ID）"; exit 2; }
case "$PROMPT" in *$'\n'*) echo "prompt 必须单行"; exit 2;; esac
case "$SPLIT" in right|down) ;; *) echo "PIPELINE_SPLIT 只能是 right / down"; exit 2;; esac
json() { python3 -c "import json,sys;d=json.load(sys.stdin);print($1)"; }
# LABEL 是 | 分隔的候选清单，屏幕上出现任意一个即命中（按固定串匹配，不当正则）
has_label() { hc read "$1" --lines 0 2>/dev/null | grep -qF "$(printf '%s' "$LABEL" | tr '|' '\n')"; }
state_of() { hc get "$1" 2>/dev/null | json "(d.get('status') or {}).get('state','')" 2>/dev/null || true; }

case "$MODEL" in
  flash) ARGV=$(python3 -c 'import json,sys;print(json.dumps(["env","OPENCODE_CONFIG_CONTENT="+json.dumps({"model":sys.argv[1]}),"opencode","--standalone","--prompt",sys.argv[2]]))' "$FLASH_MODEL" "$PROMPT"); LABEL=$FLASH_LABEL; MODEL_ID=$FLASH_MODEL;;
  sonnet) ARGV=$(python3 -c 'import json,sys;print(json.dumps(["claude","--model",sys.argv[1],sys.argv[2]]))' "$SONNET_MODEL" "$PROMPT"); LABEL=$SONNET_LABEL; MODEL_ID=$SONNET_MODEL;;
  opus)  ARGV=$(python3 -c 'import json,sys;print(json.dumps(["claude","--model",sys.argv[1],sys.argv[2]]))' "$OPUS_MODEL" "$PROMPT"); LABEL=$OPUS_LABEL; MODEL_ID=$OPUS_MODEL;;
  *) echo "模型只能是 flash | sonnet | opus"; exit 2;;
esac

# 新 pane 放在编排者旁边：先把焦点拉回编排者，pane 直接起 agent（不经 shell，没有 oh-my-zsh 询问）
herdr-app do agent.focus --terminal "$HC_TERMINAL_ID" >/dev/null
OUT=$(python3 -c 'import json,sys;print(json.dumps({"argv":json.loads(sys.argv[1]),"folder":sys.argv[2],"place":sys.argv[3],"name":sys.argv[4]}))' \
  "$ARGV" "$PWD" "$SPLIT" "$ID" | xargs -0 herdr-app do terminal.open)
PANE=$(printf '%s' "$OUT" | json "d['pane']")
TERM_ID=$(printf '%s' "$OUT" | json "d['terminal']")

# 就绪 + 模型核对：底栏出现模型名（60s）
for _ in $(seq 1 30); do
  has_label "$TERM_ID" && break
  sleep 2
done
if ! has_label "$TERM_ID"; then
  # 窄 pane 的底栏会被截断（「De...k…」），不能只靠固定串：回退看终端状态 + argv 里的模型 id。
  STATUS=$(state_of "$TERM_ID")
  case "$STATUS" in
    working|done)
      if hc get "$TERM_ID" 2>/dev/null | grep -qF "$MODEL_ID"; then
        echo "底栏被截断，按 argv 确认模型 ${MODEL_ID}（终端 ${TERM_ID}）" >&2
      else
        echo "60s 内底栏没看到「${LABEL}」，argv 里也没有 ${MODEL_ID}（pane ${PANE}，终端 ${TERM_ID}）"; exit 1
      fi;;
    *) echo "60s 内底栏没看到「${LABEL}」，终端状态 ${STATUS:-未知}（pane ${PANE}，终端 ${TERM_ID}）"; exit 1;;
  esac
fi

# prompt 偶尔停在输入框没提交：10s 内没进 working 就补一次 Enter
STATUS=""
for _ in 1 2 3 4 5; do
  sleep 2
  STATUS=$(state_of "$TERM_ID")
  case "$STATUS" in working|done) break;; esac
done
if [ "$STATUS" != working ] && [ "$STATUS" != done ]; then
  hc keys "$TERM_ID" enter >/dev/null; sleep 5
  STATUS=$(state_of "$TERM_ID")
  case "$STATUS" in working|done) ;; *) echo "prompt 发出后仍是 ${STATUS:-未知}（终端 ${TERM_ID}），hc read ${TERM_ID} --lines 40 看一眼"; exit 1;; esac
fi

if [ "$ID" != "$PARENT" ]; then
  node "$HERE/state.mjs" set "$PARENT" "$ID" status=running model="$MODEL" pane="$PANE" agent="$TERM_ID"
  # 认领：todo = 还没人认领（ADR-0315），开工即推 in_progress，看板不撒谎。
  case "$ID" in
    SIG-*) multica issue status "$ID" in_progress >/dev/null 2>&1 || echo "警告：未能把 ${ID} 推到 in_progress" >&2;;
    SIGLA-*) linear issue update "$ID" --state "In Progress" >/dev/null 2>&1 || true;;
  esac
fi
echo "spawned $PANE $TERM_ID"
