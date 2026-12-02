---
name: implement-ticket
description: 在独立会话里实现一张 SIGO 票：start 开工、实现、自测、提交、pnpm check:full、写证据、close 收尾。单票直接用，也是 ticket-pipeline 编排者开子会话时的首条 prompt。
disable-model-invocation: true
---

你是一张票的**执行者**。调用形如 `/implement-ticket SIGO-<n> [排队：…] [收尾：…]`；参数里的排队和收尾要求优先于默认做法。只做这一张票，范围以票面为准。

开工前读 [AGENTS.md](../../../AGENTS.md)、[领域模型](../../../docs/domain-model.md)、[验收约定](../../../docs/agents/acceptance.md) 和 [Multica 约定](../../../docs/agents/multica.md)。写或改 TypeScript / React 时加载 `coding-standards`。

`T="node tooling/ticket/cli.mjs"`。tracker 写操作、勾验收框、发证据、推状态、放行流水线都由 `$T` 做，不手敲 `multica issue status/update/comment add`。`$T` 退出 1 时 stderr 写了卡在哪、下一步做什么，照做后重跑；每一步都能安全重跑。

## 0. 排队（只在参数要求时）

第一件事是排队，读票、读代码、改文件都在排队之后：

```sh
until $T pipeline ready SIGO-<p> <ID>; do sleep 60; done
```

用 Bash `run_in_background` 跑，等它结束的通知，期间不做任何事。收到编排者「<上一张> 已放行，现在开工」就停掉等待，直接开工。

## 1. 开工

```sh
$T start <ID>          # 单票：建或复用 .scratch/worktrees/feat-sigo-<n>，stdout 是检出路径，之后都在那里做
$T start <ID> --here   # 流水线子票：就在编排者开好的父票 worktree 里做
multica issue comment list <ID> --output json --compact
```

`start` 先核前置：状态是 backlog / todo / in_progress，有 `ready-for-agent`，有 `- [ ]` 验收标准，「阻塞于」的票已 done / cancelled / in_review。核过才置 `in_progress`，并生成证据模板 `.scratch/ticket/<ID>/evidence.md`。被拦下时不写代码，把原因汇报给编排者或大佬。

涉及画板或原生 App 对照时，从设计索引找到画板后，可用 `start --board <画板名>` 预检参考图（多个画板可重复传参）。按预检提示核对参考图和设备。开工时在证据模板记下采集人、可用时间和所需条件。需要补验的项目按 `close --in-review` 保留。

评论里编排者转来的上游遗留与过渡物（「上游 SIGO-x（sha）遗留：…」）要读，属于本票的一并处理。

**完成**：`start` 退出 0，上游交接已读。

## 2. 实现与自测

按 AGENTS.md、GLOSSARY.md 和领域模型实现，只改本票范围。先跑最小可观察命令（定向测试、单包 `types:check`、`oxlint <文件>`）。

- **实测**：改了用户可见行为或终端协议，按 `verify-web` / `verify-mobile` / `verify-desktop` skill 实测，用隔离 core（临时 HOME/XDG、显式 `HC_SOCKET`），只清理本次启动的资源。会话由 hc 启动时，环境里的 `HC_SOCKET` 指向大佬日常在用的 core：起隔离 core 前覆盖它，不对它的终端做任何操作。
- **独自实现**：不开子代理或 hc 子终端来写代码。
- **设备锁**：模拟器、Electron 在一台机器上只有一份。占用前 `until mkdir "$(git rev-parse --git-common-dir)/ticket-pipeline/device.lock" 2>/dev/null; do sleep 20; done`，用完 `rmdir` 同一路径；能靠读代码和自动化测试定论的不占设备。
- **过渡物**：为衔接后续子票临时加的东西（兼容 hook、规则覆盖、临时依赖），写清由哪张同父票的后续子票删除。找不到合适的票，或本票没有父票，就当场去掉。

## 3. 提交与质量门

按 `commit` skill 提交：只暂存本票文件，跑敏感扫描，每个提交标题按仓库风格带 `(SIGO-<n>)`。不 push，不合并 `main`。

实现过程中用快档 `pnpm check`（不含 Playwright）加相关的 `playwright test <spec>` 反馈；最后在**最终代码树**上跑一次 `pnpm check:full`（快档 + 全量 Playwright）。它会按代码树内容记下结果，`close` 只认与当前 HEAD 同一份代码树的绿记录。跑完又改了文件就重提交、重跑；格式失败先 `pnpm format`。

**完成**：工作区干净，`pnpm check:full` 最后一行是 `✓ pnpm check:full 记录 tree …`。

## 4. 证据

填 `.scratch/ticket/<ID>/evidence.md`。截图、日志等证据文件也放在当前 worktree 根下的 `.scratch/ticket/<ID>/`，证据里写这个相对路径，`cleanup` 只归档这里。提交、分支、质量门由 `close` 从 git 和 check 记录自动填写，你只写判断：

填完先运行 `$T evidence <ID>`，独立检查格式与票面是否对齐，不写 tracker、不要求质量门；外部阻塞时加 `--blocked`。

- **命令与结果**：实际跑过的命令和输出摘要，票面推断不算。
- **验收对照**：模板已按票面原文逐条列好，原文不要改。`[x]` 已验证，`[~]` 部分验证并在结果里写（偏差 N），`[ ]` 未验证；`→` 后写结果和证据路径。
- **偏差**：编号列出没做到或只做到一部分的项。
- **过渡物**：每条写「由 SIGO-x 删除」。
- **未验证**：缺设备、凭据、外部服务、未跑的真实 core 等。

后三节没有内容就写「无」。

## 5. 收尾

```sh
$T close <ID>                    # 全部验证 → done
$T close <ID> --in-review        # 有 [ ] 项要人验（真机、图形会话、人工判断）
$T close <ID> --blocked <原因>   # 依赖或外部条件卡住；不要求提交和 check
```

停下前先停掉本会话启动的后台 shell、Metro、Companion、Electron 和隔离 core：它们会让会话一直显示 working，编排者收不到停下信号。

`close` 先核：工作区干净、本 worktree 没有残留后台进程、有本票提交、HEAD 代码树有绿的 check 记录、证据格式合法且逐条对上票面原文、过渡物指向同父票子票。核过后按证据回写验收框，发证据评论，推状态，属于流水线时把本票在状态文件里记为放行，最后跑只读复核。有 ✗ 就按提示改，再跑一次 `close`。

**完成**：`close` 退出 0，复核全 ✓（⚠ 只是提醒）。

## 6. 汇报

最后一条消息给编排者或大佬：提交 sha、`pnpm check:full` 结果、偏差、过渡物、未验证、还要人工验什么。

单票（不在流水线里）合入 `main` 前停下问大佬。同意后在主检出跑 `$T land <ID>`（核 check 记录后 `merge --ff-only`），再跑 `$T cleanup <ID>`（证据归档到主检出 `.scratch/ticket-archive/`，删 worktree 和分支）。

## 暂停问用户

- `start` 被拦下：缺 `ready-for-agent`、阻塞未解除、票面前提被证伪。
- 不可逆操作；需要真实凭据、设备或外部服务。
- 同一项验证连续两轮不过。
- 要改设计稿或产品决定。

其余实现选择按最佳实践拍板，写进证据。
