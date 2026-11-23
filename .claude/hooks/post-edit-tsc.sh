#!/usr/bin/env bash
# PostToolUse hook: 编辑 context/apps 源码后跑 tsc --noEmit，反馈类型错误给 Claude 自愈
# 始终 exit 0：只提供反馈，不阻断工具调用

INPUT=$(cat)

FILE_PATH=$(python3 -c "
import json, sys
d = json.load(sys.stdin)
inp = d.get('tool_input', {})
print(inp.get('file_path', inp.get('new_file_path', '')))
" <<< "$INPUT" 2>/dev/null) || FILE_PATH=""

# 锚到子项目根（容器 git 仓库，git rev-parse 会返回容器根）：取 hook 自身位置上两级
SUBPROJECT_ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd) || exit 0
REL_FROM_ROOT="${FILE_PATH#"$SUBPROJECT_ROOT"/}"

# scope 判定走 arch-scopes 单一事实源（pureCore = domain/application/ui-services/shared-kernel）。
# 刻意不含 apps/web：整包 tsc --noEmit 无 timeout 上限（macOS 无 timeout），apps/web 一次 ~4.6s，
# 每次编辑都跑不可接受；apps/web 类型错误由 typecheck CI baseline + rsbuild dev type-check 兜底。
node "$SUBPROJECT_ROOT/scripts/arch-scopes.mjs" --match pureCore "$REL_FROM_ROOT" || exit 0

# owning 包根：从文件所在目录向上找最近的 package.json（止于子项目根），不写死任何包
PKG_ROOT=$(
  cd "$(dirname "$FILE_PATH")" 2>/dev/null || exit 0
  while [ "$PWD" != "$SUBPROJECT_ROOT" ] && [ "$PWD" != "/" ]; do
    [ -f package.json ] && { echo "$PWD"; break; }
    cd ..
  done
)
[ -z "$PKG_ROOT" ] && exit 0
TSC="$SUBPROJECT_ROOT/node_modules/.bin/tsc"

# 确认 tsc 可用
[ ! -x "$TSC" ] && exit 0

# 计算相对于 tsconfig 根目录的路径（tsc 输出用此路径）
REL_PATH=$(python3 -c "
import os, sys
print(os.path.relpath(sys.argv[1], sys.argv[2]))
" "$FILE_PATH" "$PKG_ROOT" 2>/dev/null) || REL_PATH=$(basename "$FILE_PATH")

# 跑 tsc，30s 超时（兼容 macOS：无 timeout 则直接运行）
_run() { if command -v timeout &>/dev/null; then timeout 30 "$@"; else "$@"; fi; }
OUTPUT=$(cd "$PKG_ROOT" && _run "$TSC" --noEmit 2>&1) || true

# 精确过滤：只报被编辑文件自身的错误。优先按包相对路径（tsc 默认输出格式），
# 路径格式偏差（如 tsc 输出绝对路径）时 fallback 到绝对路径——两者都精确到文件，
# 绝不退化成 basename 匹配（否则同名异路径文件 index.ts/types.ts 的既有 baseline 错误会被误报）。
# 被编辑文件自身无错 → 静默退出，不打扰。
ERRORS=$(echo "$OUTPUT" | grep -F "$REL_PATH" | head -8)
if [ -z "$ERRORS" ]; then
  ERRORS=$(echo "$OUTPUT" | grep -F "$FILE_PATH" | grep "error TS" | head -8)
fi
[ -z "$ERRORS" ] && exit 0

echo "TypeScript 类型错误（$(basename "$FILE_PATH")）："
echo ""
echo "$ERRORS"
exit 0
