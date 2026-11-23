#!/usr/bin/env bash
# PreToolUse hook：在装配层**新建**文件时，把目录落点判据递到眼前。
#
# 为什么需要它：lint 规则与 arch-dir-shape 探针都是**结果闸**——落点错了要等到
# commit/push 才红，那时可能已经放错十几个文件，只能返工。而目录落点是「写下那一刻」
# 的决策，那一刻才是改道成本最低的时候。
#
# ⚠️ 只提示不阻断（exit 0）。硬闸已由 lint + 探针提供，这里再当第二道锁只会
# 徒增误伤面（票 03 原设计是 blocker，实测风险不明，故改写成 advisor——
# 风险归零而收益基本不变）。
#
# 只对**新建**文件触发：改既有文件不需要落点建议，这一条把噪音降到接近零。

INPUT=$(cat)

FILE_PATH=$(python3 -c "
import json, sys
d = json.load(sys.stdin)
print(d.get('tool_input', {}).get('file_path', ''))
" <<< "$INPUT" 2>/dev/null) || exit 0

[ -n "$FILE_PATH" ] || exit 0
# 已存在 = 改既有文件，不是落点决策。
[ -e "$FILE_PATH" ] && exit 0

# 锚到子项目根：本仓是「容器 git 仓库」并排装两个 monorepo，git rev-parse 会返回容器根。
SUBPROJECT_ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd) || exit 0
REL_PATH="${FILE_PATH#"$SUBPROJECT_ROOT"/}"

# scope 判定走 arch-scopes 单一事实源——hook 内不写死任何仓库路径（harness-path-probe 强制）。
node "$SUBPROJECT_ROOT/scripts/arch-scopes.mjs" --match assembly "$REL_PATH" || exit 0

# 区块名 = 装配层根之下的第一段，用于把 AGENTS.md 指到具体区块。
BLOCK_DIR=$(python3 -c "
import re, sys
m = re.match(r'^(apps/(?:web/src/pages|mobile/src/screens)/[^/]+)/', sys.argv[1])
print(m.group(1) if m else '')
" "$REL_PATH" 2>/dev/null)

cat >&2 <<EOF
📁 装配层新建文件——落点判据（package by feature）：

  1. 先问「这文件服务哪个**路由面**」
  2. 只服务一个面 → 落该面目录（**默认选项**）
  3. 被两个面消费 → 上提到**最近共同祖先**（多数情况是区块根）
  4. 禁「看起来像通用原语就放根」——投机上提正是 pages/prediction
     退化成 53 文件平铺的直接原因

  机器闸会在 commit/push 时兜底（兄弟面禁互引 / 禁类型桶目录 / 区块根只许住
  跨面共享件 / 单层上限 20 文件），但那时改道要返工。现在选对最省事。

  该区块的目录语义与落点判据：${BLOCK_DIR:-<区块>}/AGENTS.md
EOF

exit 0
