#!/usr/bin/env bash
# PostToolUse hook：改了「纯逻辑核」却没有对应 sibling 测试时，提醒 Claude 补测试。
# 始终 exit 0：只 advise，不阻断（测试该不该补由当次任务判断，硬阻断会误伤重构/改名）。
#
# 设计依据：可测试性靠架构（三层 React-free + 纯 Calculator）已基本赢，缺的是「真的写测试」
# 的强制力。pureCore（domain/application/ui-services/shared-kernel）是「给输入断输出」就能测的
# 纯逻辑，最该有测试、也最好测——在 Claude 改完它的精确时刻提醒，比任何文档都管用。

INPUT=$(cat)

FILE_PATH=$(python3 -c "
import json, sys
d = json.load(sys.stdin)
inp = d.get('tool_input', {})
print(inp.get('file_path', inp.get('new_file_path', '')))
" <<< "$INPUT" 2>/dev/null) || FILE_PATH=""

[ -z "$FILE_PATH" ] && exit 0

# 锚到子项目根（容器 git 仓库，git rev-parse 会返回容器根）：取 hook 自身位置上两级
SUBPROJECT_ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd) || exit 0
REL_PATH="${FILE_PATH#"$SUBPROJECT_ROOT"/}"

# 编辑的就是测试文件本身 → 不提醒
[[ "$REL_PATH" =~ \.(test|spec)\.(ts|tsx)$ ]] && exit 0

# scope 判定走 arch-scopes 单一事实源（pureCore），hook 内不写死路径
node "$SUBPROJECT_ROOT/scripts/arch-scopes.mjs" --match pureCore "$REL_PATH" || exit 0

# sibling 测试存在性：覆盖仓库现存两种组织方式——同目录 *.test.ts(x) 与 __tests__/*.test.ts(x)
DIR=$(dirname "$FILE_PATH")
BASE=$(basename "$FILE_PATH")
STEM="${BASE%.*}"
for cand in \
  "$DIR/$STEM.test.ts" "$DIR/$STEM.test.tsx" \
  "$DIR/__tests__/$STEM.test.ts" "$DIR/__tests__/$STEM.test.tsx"; do
  [ -f "$cand" ] && exit 0
done

cat <<EOF
🧪 纯逻辑核改动缺测试：$REL_PATH

这是 domain/application/ui-services/shared-kernel 层的纯逻辑（给输入断输出即可测，最该有测试）。
未发现 sibling 测试（$STEM.test.ts 或 __tests__/$STEM.test.ts）。

- 若本次改动引入/修改了可测的纯逻辑（公式、状态转换、构造、归一化）→ 补一个 sibling 测试。
- 若只是类型/常量/barrel/纯透传 → 忽略本提醒。
测试写法与「为可测试性而设计」见 coding-standards skill references/testing.md。
EOF
exit 0
