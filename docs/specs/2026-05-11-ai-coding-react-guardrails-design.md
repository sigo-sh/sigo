# AI Coding React 规范自动守卫设计

**日期**：2026-05-11  
**状态**：待实现

## 问题

当前项目的 AI Coding 配置（`coding-standards` skill + CLAUDE.md 指令）依赖 AI 主动调用 skill，属于软约束。团队成员 vibe coding 时存在三种失效：AI 跳过 skill、团队配置不一致、规范覆盖不完整。

## 目标

让 Claude Code 在编辑 `.ts/.tsx` 文件时，机械性规范违反**必然被捕获并立即修复**，无需开发者手动触发任何命令，无需每人独立配置。

## 非目标

- 覆盖语义性判断（组件该不该拆、状态该放哪层）——由 CLAUDE.md + `coding-standards` skill 继续承担
- 替换 Husky pre-commit / lint-staged——两者在不同层触发，互补不重复

## 方案：三层防御

```
Claude Edit/Write/MultiEdit .ts/.tsx
        ↓
PostToolUse hook → eslint <单文件> → 有违规 → stdout 输出报错
        ↓（Claude Code 把 hook stdout 注入当前 response 上下文）
Claude 在当前 response 自修复
        ↓
hook 再触发 → ESLint 通过 → 静默退出 → 循环自然收敛
        ↓
Husky pre-commit / lint-staged（兜底安全网）
```

**hook 输出机制**：Claude Code 将 PostToolUse hook 的 stdout 作为反馈注入 Claude 的上下文，效果等同于用户在对话中贴出报错信息。Claude 看到后在同一 response 内修复，hook 再次触发验证，直到 ESLint 通过后静默退出，循环自然收敛（Claude 连续修复失败时会向用户报告阻塞，不会无限循环）。

| 层 | 工具 | 负责范围 | 触发时机 |
|---|---|---|---|
| 实时反馈 | PostToolUse hook + ESLint | 机械规则（hooks 用法、import 限制、金融算术） | 每次 Edit/Write/MultiEdit |
| 架构判断 | CLAUDE.md + coding-standards skill | 语义规则（useEffect 正确场景、组件拆分、状态层级） | AI 判断时 |
| 最终安全网 | Husky pre-commit / lint-staged | ESLint 兜底 | git commit |

## 实现细节

### 1. Hook 脚本

**新增文件**：`.claude/hooks/post-edit-eslint.sh`

```bash
#!/usr/bin/env bash
# PostToolUse hook：对 Claude 刚编辑的 .ts/.tsx 文件跑 ESLint，把违规反馈给 Claude 自愈
# 始终 exit 0：只提供反馈，不阻断工具调用

INPUT=$(cat)

# 从 tool_input 提取文件路径（Edit 用 file_path，Write 用 new_file_path）
FILE_PATH=$(python3 -c "
import json, sys
d = json.load(sys.stdin)
inp = d.get('tool_input', {})
print(inp.get('file_path', inp.get('new_file_path', '')))
" <<< "$INPUT" 2>/dev/null) || FILE_PATH=""

# 只检查 .ts/.tsx 源文件，跳过测试文件
[[ ! "$FILE_PATH" =~ \.(ts|tsx)$ ]] && exit 0
[[ "$FILE_PATH" =~ \.(test|spec)\.(ts|tsx)$ ]] && exit 0

# 定位 repo 根目录（eslint.config.mjs 在根，flat config 会自动覆盖子包文件）
REPO_ROOT=$(git rev-parse --show-toplevel 2>/dev/null) || REPO_ROOT="."
cd "$REPO_ROOT"

# 跑 ESLint，--cache 避免冷启动过慢，|| true 保证脚本不因 lint 失败而中断
# 不加 --max-warnings 0：只上报 error 级违规，避免存量 warn 产生噪音
OUTPUT=$(pnpm exec eslint "$FILE_PATH" --format compact --cache 2>&1) || true

# 无输出 = 无违规，静默退出
[ -z "$OUTPUT" ] && exit 0
VIOLATIONS=$(echo "$OUTPUT" | grep -iE " error " | head -8)
[ -z "$VIOLATIONS" ] && exit 0

echo "ESLint 在 $(basename "$FILE_PATH") 中发现违规，请修复："
echo ""
echo "$VIOLATIONS"
exit 0
```

**关键设计点**：
- 不使用 `set -euo pipefail`，每条命令独立处理错误，脚本始终以 `exit 0` 结束
- 只扫单个被修改的文件（类似 lint-staged），不是全仓库
- `--cache` flag：ESLint 缓存解析结果，重复扫同一文件时速度接近瞬时
- 最多输出 8 条违规，避免淹没 Claude 上下文
- 跳过 `.test.ts` / `.spec.tsx` 测试文件

**Monorepo 说明**：项目根目录的 `eslint.config.mjs` 使用 flat config，通过 `files` glob 覆盖所有子包。从根目录执行 `pnpm exec eslint <file>` 会自动选中正确配置，无需 `--config` 参数。

### 2. settings.json 更新

**修改**：`.claude/settings.json`，新增 `hooks` 键：

```json
{
  "hooks": {
    "PostToolUse": [
      {
        "matcher": "Edit|Write|MultiEdit",
        "hooks": [{ "type": "command", "command": ".claude/hooks/post-edit-eslint.sh" }]
      }
    ]
  }
}
```

`matcher` 值为正则字符串，`Edit|Write|MultiEdit` 覆盖所有写文件工具变体。

### 3. ESLint 规则增补

**修改**：`eslint.config.mjs`

**① 全局：`react-hooks/exhaustive-deps` warn → error（第 108 行）**

```js
// 改前
"react-hooks/exhaustive-deps": "warn",
// 改后
"react-hooks/exhaustive-deps": "error",
```

升为 error 后：hook 触发时立即捕获漏写依赖；CI pipeline 也因此阻断，形成双重保障。

**② 金融模块：新增 `Math.ceil/floor/round` 禁用（追加到 `FINANCIAL_FLOAT_SELECTORS` 数组，第 22 行起）**

```js
// 4. Math.ceil/floor/round 用于金融取整
{
  selector: "CallExpression[callee.object.name='Math'][callee.property.name=/^(ceil|floor|round)$/]",
  message: "金融取整禁 Math.ceil/floor/round：浮点漂移。改 BigNumber.toFixed(p, ROUND_CEIL/FLOOR/HALF_UP)。"
}
```

适用范围继承 `FINANCIAL_FLOAT_SELECTORS` 所在的 financial override 块（`trade-core`、`trade-libs`、`modules/perpetuals`）。

### 4. 团队分发

`.claude/` 已提交到 git，所有人 `git pull` 后自动获得 hook。需处理可执行权限：

```bash
git add --chmod=+x .claude/hooks/post-edit-eslint.sh
```

无需每位开发者手动配置 Claude Code。

## 规则边界：ESLint 能覆盖 vs 不能覆盖

| 规则类型 | ESLint 能捕获 | 负责方 |
|---|---|---|
| useEffect 漏写依赖项 | ✅ exhaustive-deps | hook |
| useEffect 用于派生状态（应用 useMemo） | ❌ 语义判断 | coding-standards skill |
| 直接 import axios | ✅ no-restricted-imports | hook |
| 组件直接调用 API 函数（未经 hook） | ❌ 架构判断 | CLAUDE.md |
| Number() 后做乘除 | ✅ no-restricted-syntax | hook |
| Math.ceil 用于金融取整 | ✅ no-restricted-syntax（新增） | hook |
| 组件文件超过 500 行 | ✅ max-lines | hook |
| 手动 memo 在 React Compiler 环境 | ❌ 误报率高，跳过 | 人工判断 |

## 验收标准

1. Claude 编辑含 `useEffect` 漏依赖的 `.tsx` 文件后，hook 自动输出 ESLint 报错，Claude 在同 response 修复
2. 金融模块文件中写 `Math.ceil(x)` 后 hook 输出报错
3. 新团队成员 `git pull` 后无需额外配置，hook 立即生效
4. ESLint `react-hooks/exhaustive-deps` 在 CI 中为 error 级别，违规阻断 pipeline
5. `.test.tsx` / `.spec.ts` 文件编辑后 hook 静默（不触发检查）
