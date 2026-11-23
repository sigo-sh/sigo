#!/usr/bin/env bash
# 后台盯一张票，直到子 session 真停下。用 run_in_background 跑，结束时编排者会被唤醒。
#
#   watch.sh <ID> <终端> [最长分钟数，默认 360]
#   <终端> = spawn.sh 输出的 hc 终端 id（也记在状态文件的 agent 字段）
#
# 末行输出之一：
#   done-tracker         tracker 上该票已是 done（每轮先查，没有仓库提交的票也能收到）——直接去跑 audit.mjs
#   committed-<status>   出现该票的提交（标题带票号、非 merge，见 commits.mjs），且 agent 不在干活——去跑 audit.mjs
#   stopped-<status>     agent 连续两次（隔 60s）不在干活、也没新提交——读屏幕判断：提问 / 卡住 / 偷停
#   blocked              agent 停在审批或提问 UI——读屏幕作答
#   gone                 agent 没了（终端不存在 / 进程已结束：hc get 的 state 为 finished、status 为 null）
#   timeout              超过最长时长
# 「idle 但还挂着后台 shell」（屏幕上有「N shell(s)」）先接着等；连续超过 15 分钟按停处理
# （子会话收尾常挂着永不退出的后台 watch）。判定逻辑在 watch.mjs 的纯函数 step()，测试见 watch.test.mjs。
set -uo pipefail

ID=$1 TERM_ID=$2 MAX_MIN=${3:-360}
HERE=$(cd "$(dirname "$0")" && pwd)
MEMO=$(mktemp)
trap 'rm -f "$MEMO"' EXIT

sleep 120
deadline=$(( $(date +%s) + MAX_MIN * 60 ))
while [ "$(date +%s)" -lt "$deadline" ]; do
  node "$HERE/watch.mjs" tick "$ID" "$TERM_ID" "$MEMO" && exit 0
  sleep 60
done
echo timeout
