#!/usr/bin/env bash
# PreToolUse hook: 写入金融敏感 .ts 文件前拦截算术反模式
# exit 2 = 阻断写入并将原因反馈给 Claude；exit 0 = 放行

INPUT=$(cat)
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

# 提取文件路径和新内容：用 stdin 传 JSON 避免 ARG_MAX 截断
# Edit 的新内容在 new_string，Write 在 content，MultiEdit 在 edits[].new_string
TMP_DIR="$TMP" python3 -c "
import json, sys, os

d = json.load(sys.stdin)
inp = d.get('tool_input', {})
tmp = os.environ['TMP_DIR']

file_path = inp.get('file_path', inp.get('new_file_path', ''))

# MultiEdit: 合并所有 new_string
if 'edits' in inp:
    parts = [e.get('new_string', '') for e in inp['edits'] if isinstance(e, dict)]
    content = '\n'.join(parts)
else:
    content = inp.get('new_string', inp.get('content', ''))

open(os.path.join(tmp, 'path'), 'w').write(file_path)
open(os.path.join(tmp, 'content'), 'w').write(content)
" <<< "$INPUT" 2>/dev/null || exit 0

FILE_PATH=$(cat "$TMP/path" 2>/dev/null)

# 锚到子项目根：本仓是「容器 git 仓库」并排装两个 monorepo，git rev-parse 会返回容器根而非
# hyperliquid-rewrite/。故锚点取 hook 自身位置上两级（.claude/hooks/../.. = 子项目根），与 cwd 无关。
SUBPROJECT_ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd) || exit 0
REL_PATH="${FILE_PATH#"$SUBPROJECT_ROOT"/}"
# scope 判定走 arch-scopes 单一事实源（financial = features 非 ui 非 test，镜像 eslint
# FINANCIAL_LAYER_FILES）。hook 内不写死任何仓库路径——迁移时路径变了由 arch-scopes 一处跟随，
# harness-path-probe 兜底断言 scope 未失活。
node "$SUBPROJECT_ROOT/scripts/arch-scopes.mjs" --match financial "$REL_PATH" || exit 0

CONTENT=$(cat "$TMP/content" 2>/dev/null)
[ -z "$CONTENT" ] && exit 0

# 三类反模式：
#   1. Number() 参与算术运算（前后均检测）
#   2. .toNumber() 后直接算术（注：变量间接运算属静态分析盲区，由 ESLint 补充）
#   3. Math.ceil/round/floor 内含乘除（精度截断反模式）
HITS=$(echo "$CONTENT" | grep -nE \
  "Number\([^)]+\)\s*[*/+\-]|[*/+\-]\s*Number\([^)]+\)|\.toNumber\(\)\s*[*/+\-]|Math\.(ceil|round|floor)\([^)]*[*/]" \
  2>/dev/null | grep -vE "^\s*[0-9]+:\s*//|^\s*[0-9]+:\s*\*" | head -5)

[ -z "$HITS" ] && exit 0

echo "⛔ 金融算术反模式，写入被阻断："
echo ""
echo "$HITS"
echo ""
echo "规则：金额/价格/数量/PnL 必须全程 BigNumber，禁 Number() 算术 / .toNumber() 后运算 / Math.ceil 截断。"
echo "正确写法：BigNumber(price).multipliedBy(size).toFixed(p, BigNumber.ROUND_CEIL)"
echo "参考：CLAUDE.md §金融算术硬规则 + coding-standards skill references/financial-arithmetic.md"
exit 2
