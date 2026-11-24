---
name: implement-ticket
description: 在独立会话里实现一张 HERD 子票：读票、实现、自测、提交、写证据、勾验收、推状态。由 ticket-pipeline 编排者开会话时作为首条 prompt 调用。
disable-model-invocation: true
---

你是一张子票的**执行者**。调用形如 `/implement-ticket HERD-<n> parent=HERD-<p> [排队：…] [收尾：…]`；参数里的排队和收尾要求优先于默认做法。只做这一张票，范围以票面为准。

开工前读 [AGENTS.md](../../../AGENTS.md)、[领域模型](../../../docs/domain-model.md)、[验收约定](../../../docs/agents/acceptance.md) 和 [Multica 约定](../../../docs/agents/multica.md)。写或改 TypeScript / React 时加载 `coding-standards`。

`S=.agents/skills/ticket-pipeline/scripts`，`E=.scratch/ticket-pipeline/<PARENT>`（已 gitignore；`multica … --*-file` 只接受当前目录内的相对路径）。

## 0. 排队

参数里有排队要求时，第一件事是排队，读票、读代码、改文件都在排队之后：

```sh
until node $S/state.mjs ready <PARENT> <ID>; do sleep 60; done
```

用 Bash `run_in_background` 跑，等它结束的通知；期间不做任何事。编排者也可能直接发消息叫你开工，收到「<上一张> 已放行，现在开工」就停掉等待并开工。

**完成**：`state.mjs ready` 退出 0，或收到编排者放行。

## 1. 读票与前置

```sh
multica issue get <ID> --output json
multica issue comment list <ID> --output json --compact
```

确认：

- 状态是 `todo` / `backlog`（`in_progress` 只用于续跑）。
- 标签含 `ready-for-agent`。
- 票面「阻塞于」已满足。
- 验收标准是可观察的 `- [ ]`。
- 评论里编排者转来的上游遗留与过渡物（「上游 HERD-x（sha）遗留：…」）已读，属于本票的一并处理。

任一不满足 → 不写代码，在票上留评论说明，停下汇报给编排者。范围由票面决定；票面没写的改动不替它补。

**完成**：前置逐条成立，上游交接已读。

## 2. 开工

```sh
multica issue status <ID> in_progress --no-start
```

`--no-start` 防止状态变更再触发一个 agent；本会话就是执行者。

## 3. 实现与自测

按 AGENTS.md、GLOSSARY.md 和领域模型实现，只改本票范围。先跑最小可观察命令（定向测试、单包 `types:check`、`oxlint <文件>`），再跑质量门。

- **`pnpm check` 是唯一的门**：本仓库没有 CI 兜底，每张票都在**最终提交的那份代码树**上跑一次 `pnpm check`。跑完又改了文件就重跑；格式失败先 `pnpm format`。
- **实测**：改了用户可见行为或终端协议，按 `web` / `mobile` / `desktop` skill 实测，用隔离 core，只清理本次启动的资源。
- **设备锁**：模拟器、Electron 在一台机器上只有一份。占用前 `until mkdir "$(git rev-parse --git-common-dir)/ticket-pipeline/device.lock" 2>/dev/null; do sleep 20; done`，用完 `rmdir` 同一路径；能靠读代码和自动化测试定论的不占设备。
- **过渡物**：为衔接后续子票临时加的东西（兼容 hook、规则覆盖、临时依赖）记下来，写清由哪张同父票后续子票删除；找不到合适的票就当场去掉。

**完成**：最终代码树上 `pnpm check` 绿，需要的实测有证据。

## 4. 提交

按 `commit` skill 提交：只暂存本票文件，跑敏感扫描，标题按仓库风格带 `(HERD-<n>)`，例如 `<type>: <结果> (HERD-<n>)`。可以分几次提交，每个提交标题都带票号。不 push，不合并 `main`。

```sh
git show --stat --oneline HEAD
git status --short   # 必须为空
```

**完成**：本票提交都在分支上，工作区干净。

## 5. 证据

写 `$E/<ID>-evidence.md` 并发到票上：

```md
## 验收证据 HERD-<n>

- 提交：<sha>（`<commit title>`）
- 分支：<branch>
- 质量门：`pnpm check` → 通过 / 失败（耗时，用例数）
- 命令与结果：
  - `<命令>` → <实际输出摘要>
- 验收对照：
  - `<AC 原文>` → <结果和证据路径>
- 偏差：
  1. <没做到或只做到一部分的项；没有写「无」>
- 过渡物：
  - <临时内容>，由 HERD-<x> 删除；没有写「无」
- 未验证：
  - <缺设备、凭据、外部服务、未跑的真实 core 等；没有写「无」>
```

```sh
multica issue comment add <ID> --content-file "$E/<ID>-evidence.md"
```

证据只写实际跑过的命令和输出，票面推断不算证据。

## 6. 勾验收标准

取最新正文再改，只勾已验证的项：

```sh
multica issue get <ID> --output json | jq -r '.description' > "$E/<ID>-description.md"
```

- 全部验证 → `- [ ]` 改 `- [x]`。
- 部分验证 → `- [x] <原文>（部分：见偏差 N）`，证据「偏差」写同编号。
- 完全没验证 → 保持 `- [ ]`，第 7 步推 `in_review` 或 `blocked`。

```sh
multica issue update <ID> --description-file "$E/<ID>-description.md" --no-start
```

## 7. 推进状态

```sh
multica issue status <ID> done --no-start        # 全部验证，有证据与提交
multica issue status <ID> in_review --no-start   # 需要人验（真机、图形会话、人工判断）
multica issue status <ID> blocked --no-start     # 依赖或外部条件卡住
```

## 8. 自检并汇报

```sh
node $S/audit.mjs <PARENT> <ID>
```

有 ✗ 就按「补发」修，直到全部 ✓（⚠ 只是提醒）。然后停下，最后一条消息给编排者：提交 sha、`pnpm check` 结果、偏差、过渡物、未验证、还要人工验什么。

**完成**：audit 全 ✓，汇报已发出。

## 暂停问用户

- 前置不满足、缺 `ready-for-agent`、票面前提被证伪。
- 不可逆操作；需要真实凭据、设备或外部服务。
- 同一项验证连续两轮不过。
- 要改设计稿或产品决定。

其余实现选择按最佳实践拍板，写进证据。
