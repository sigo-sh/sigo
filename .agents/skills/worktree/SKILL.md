---
name: worktree
description: 在用户需要创建 / 列出 / 删除 git worktree 隔离工作区时使用——create 自动建分支（默认从主仓当前分支切，仅远端存在则建跟踪分支）、拷贝被忽略的 .env 文件、自动把会话切进新 worktree 并后台装依赖；另含 list / remove（默认保留分支）/ prune。触发词：建 worktree、开隔离工作区、并行开发分支、清理 worktree。
---

# git worktree 管理

通过 `worktree-manager.sh` 管理 worktree 的完整生命周期。worktree 统一落盘到**主仓库根的 `.worktrees/<拍平名>`**（分支名的 `/` 拍平为目录名的 `-`，如 `feat/login` → `.worktrees/feat-login`，分支名本身保留 `feat/login`）。

脚本只负责确定性步骤；**所有命令从仓库根目录执行**：

```bash
bash ./.claude/skills/worktree/worktree-manager.sh <create|list|remove|prune> [args]
```

## 子命令

### create —— 新建隔离工作区

```bash
bash ./.claude/skills/worktree/worktree-manager.sh create <branch> [from-branch] [--no-fetch]
```

行为：
1. 默认先 `git fetch origin`（`--no-fetch` 跳过）
2. 分支解析三叉：
   - 本地已有该分支 → 直接挂载
   - 仅 `origin/<branch>` 存在 → `--track` 建跟踪分支（拉同事分支到隔离环境）
   - 都没有 → 从 `from-branch`**新建分支；`from-branch` 缺省 = 主仓当前分支**（本仓日常从 `develop` 起票，不再默认 `origin/main`；detached HEAD 时退回当前 commit）。要从别处切就显式传，如 `create fix/x origin/main`
3. 自动发现并拷贝主树里**被忽略的 `.env*` 与 `.dev.vars` 文件**（排除 `.env.example` 和嵌套的其它 worktree），按相对路径复制进新 worktree。worktree 拿到的是创建那一刻的快照，之后主仓再改 `.env.local`（如 `DEV_AUTO_AUTH`）不会同步过去
4. **不自动安装依赖**，仅在结尾打印路径与 `pnpm install` 提示
5. 输出契约：**stdout 只有最后一行绝对路径**，其余日志全走 stderr（WorktreeCreate hook 靠它取路径，改脚本别破坏）

约束：禁止从一个 worktree 内部再建 worktree（脚本会报错）。

分支命名遵循团队规范：`feat/`、`fix/`、`refactor/`。

> ⚠️ husky hook 在 worktree 里照样触发（hooksPath 经 common git dir 共享）：本项目 `pre-commit` 跑防泄密 + `lint-staged`、`pre-push` 跑防泄密（`*.har`）+ Node 版本（ADR-0308，质量门在 CI）。因此**新建 worktree 后、首次 commit / push 前必须先 `pnpm install`**，否则 hook 会因缺依赖（托管 Node / prettier / eslint）直接失败。

### create 之后：默认停，别乱冲

> **worktree create 是搭地基，不是发令枪。** 建完一个 worktree ≠ 授权你开干。最常见的翻车是：建完就一头扎进 spike / 深研功能 / 动手实现——这正是本规则要治的病。

create 成功后，按以下铁律执行：

1. **默认停**——只做「搭地基」四件事，然后**把球递回大佬、等指令**：
   - **自动**用 `EnterWorktree({ path: "<abs-path>" })` 把会话切进新 worktree（不必等大佬再说一句「进去」）；
   - 汇报新 worktree 的**绝对路径**；
   - **自动**在 background 起一次依赖安装：进去后 cwd 已是 worktree，直接 `pnpm install`（用后台任务跑，monorepo 全量装慢，趁早并行）。「进 worktree + 装依赖」是允许的**天花板动作**——除此之外不要做任何「实质推进」；
   - 收尾**一句疑问递球**，例如「这个功能要先 grill / 开个 PRD issue 再动手，还是你已有方案直接说？」。**疑问句结尾、零动作**——把「问」和「做」彻底分开，绝不借「问」之名偷偷开始 spike / 读代码深研。
   - **绝对不要**：起手就 spike HL 字段语义 / calculator、深入研究功能怎么实现、开始写实现代码、漫游 codebase 找落点。

2. **判据 = 同句里有没有「祈使指令」，而非有没有提到功能：**
   - **陈述意图 → 仍然停**：「建个 worktree，**我想**实现止盈止损」「…**准备**做 X」「…**接下来要**搞 Y」——这些是在说**为什么要这个 worktree**（目的/动机），不是叫你现在动手。一律按第 1 条停下递球。
   - **祈使指令 → 豁免，可继续**：「建好 worktree，**然后把** X **实现了**」「…**帮我接通** Y」——明确要你立刻动手才放行。

3. **即便豁免、可以继续，也别拿 spike 当起手式**（重申 CLAUDE.md 既有铁律，不另立新规）：第一步是**定位 + 按流程**——大功能先 grill / 写 PRD，小改先读相关 context 的 `CONTEXT.md` 定位落点；**spike 是「文档没写明的边界才去实测」的兜底手段，不是第一反应**。后台 `pnpm install` 同样照起。

> 脚本（`worktree-manager.sh`）**始终不碰依赖、也不切会话目录**；自动 `EnterWorktree` + 后台 `pnpm install` 都是 **Claude 的动作**，不是脚本的。
>
> **「进去」不等于「开干」**——切进 worktree 只是把 cwd 挪过去，第 1 条的停车规则原样生效：进去 + 装依赖 + 递球，然后等指令。

⚠️ **进入后主仓路径变只读**：会话被隔离在 worktree 里，改主检出（`<主仓根>/**`）的文件会被工具拒绝（`Edit the worktree copy of this file instead`）。要改主仓上的东西（如本 skill 自己），先 `ExitWorktree({ action: "keep" })` 回主仓改，改完再 `EnterWorktree({ path })` 切回来。

⚠️ **`EnterWorktree` 只能从主检出切进去**：带 `path` 的进入要求会话当前在启动目录（主仓）。这与脚本「禁止从 worktree 内部再建 worktree」正好配套——create 本来就只会在主仓跑，所以 create 完立刻 enter 恒可行。

### list —— 列出现有 worktree

```bash
bash ./.claude/skills/worktree/worktree-manager.sh list
```

透传 `git worktree list`（路径 + commit + 分支）。

### remove —— 删除 worktree

```bash
bash ./.claude/skills/worktree/worktree-manager.sh remove <name> [--force] [--with-branch]
```

- `<name>` 用 list 中显示的目录名（如 `feat-login`），也接受分支名（自动拍平）
- 默认**只删目录、保留分支**；有未提交改动则中止
- 目录先改名挪进 `.worktrees/.trash/` 再后台删，命令本身亚秒返回；后台删被打断留下的残骸由 `prune` 清
- `--force`：强删，丢弃未提交改动
- `--with-branch`：删目录后再 `git branch -d`（未合并会提示用 `-D`）

### prune —— 清理陈旧记录

```bash
bash ./.claude/skills/worktree/worktree-manager.sh prune
```

清理「目录已被手动删除但 git 仍记录」的 `prunable` 条目。

## 内置 worktree 也走本脚本（hook 接管）

`.claude/settings.json` 配了三道 hook，保证**所有** worktree 都经本脚本：

| hook | 接管什么 | 行为 |
|---|---|---|
| `WorktreeCreate` → `.claude/hooks/worktree-create.sh` | `claude --worktree`、Agent `isolation: "worktree"`、后台会话 | `create claude/<name> --no-fetch`，基线 = 主检出当前分支（内置默认是 `origin/HEAD` = `main`，不是 develop）；落 `.worktrees/claude-<name>` |
| `WorktreeRemove` → `.claude/hooks/worktree-remove.sh` | Claude 清理无改动的 worktree | `remove <绝对路径> --with-branch`（`git branch -d`，只删已合并分支） |
| `PreToolUse(Bash)` → `.claude/hooks/pre-bash-worktree-guard.sh` | Bash 里手敲 `git worktree add` | 拦下，指回本脚本 |

- hook 建的 worktree **不装依赖**（hook 同步阻塞子 agent 启动）：子 agent 首次 commit / push 前自己 `pnpm install`。
- **子 agent 要在集成分支上干活**（`implement-spec` 等编排）：hook 只认主检出当前分支，不知道集成分支。子 agent 开工先 `git merge --ff-only <集成分支>`（worktree 刚从 develop 切出，是集成分支的祖先，快进即到位；`git reset --hard` 会被权限拦），再 `pnpm install --frozen-lockfile --prefer-offline`。报告完成前跑 `pnpm check --only gates`（秒级闸，含架构审计），别把红闸留给 CI。
- 子 agent 结束时有改动，Claude 保留 worktree、不调 `WorktreeRemove`：编排者收尾时用 `remove` 手动清。
- 文档：https://code.claude.com/docs/en/hooks.md#worktreecreate

## 给 Claude 的执行提示

- **`cd` 不跨 Bash 命令持久化**，但 `EnterWorktree` 会真切会话 cwd。所以：切进去**之后**命令直接跑（`pnpm install` / `pnpm test`）；**还没切进去**时对该 worktree 的操作一律用绝对路径（`pnpm -C <abs-path> install` / `(cd <abs-path> && pnpm ...)`）。
- create 后的行为铁律见上「**create 之后：默认停，别乱冲**」：自动进 worktree、自动后台起 `pnpm install`、一句疑问递球——别拿 spike / 深研 / 实现当起手式。
- 删 worktree 默认保守，**不要**主动加 `--force` / `--with-branch`，除非用户明确要求丢弃改动或删分支。
