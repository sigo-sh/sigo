# implement-spec 模型路由

`/implement-spec` 编排 SIGO 子票时，按本文件给每个 subagent 选模型、建 worktree、收尾。`ticket-pipeline` 给每张子票开独立会话，选模型同样按本文件的「路由表」「Implementer 判据」「升级」；派会话、worktree 与收尾按它自己的 skill。

## 派发前：路由表

读完父票和全部子票后、派第一个 implementer 前，输出一张路由表，然后直接开工：

| 票号     | 标题 | 模型   | 理由（一句） |
| -------- | ---- | ------ | ------------ |
| SIGO-<n> | …    | sonnet | …            |

每张子票都在表里，理由指向下文某条判据。中途改派时补一行「SIGO-<n>：sonnet → opus，信号：…」。

同一批并行的票会共同新建或改动的骨架（包内 `vitest.config.ts`、根 `projects` 登记、`CompanionHost`、测试夹具），在路由表下列一行「共享骨架：<文件> 由 SIGO-<n> 建」。派发给其他票的 prompt 里写明这一点：先等它合入再用，或者只追加、不重建。

一张票加了会影响共享夹具的全局行为（首次引导、限流、默认开关），implementer 在笔记顶部写一行「影响夹具：<文件>」。编排者合入这类票后，先在 integration branch 跑受影响的 spec，再合下一张。

修本票范围外的共性问题（间歇失败、夹具缺陷）前，implementer 先在共享笔记目录的 `shared-fixes.md` 登记「问题 → 由 SIGO-<n> 修」；已登记的问题照登记的票合入后的结果用，不另修。编排者派专门修复前也先查这份。

## Implementer 判据

模型经 Agent 工具的 `model` 参数指定，subagent 类型用 `general-purpose`（`fork` 忽略 `model`）。

**opus**，命中任一条：

- 跨 context，或改 `/contract` 线上结构
- 终端协议、PTY 尺寸、接管、中文输入
- 状态归属、并发、重连
- 账号、relay、E2E 加密
- 新建界面：新增状态、交互、组件或 token，或要判断与画板的偏差
- 一张票同时改 web、desktop、mobile 中的多端
- 验收标准需要设计判断才能落定

**sonnet**，全部满足：

- 改动落在一个包内，有现成模式可照搬
- 验收标准可直接核对
- 典型：还原画板（只用已有组件和 token，状态不变）、补测试、文案、配置、机械重构

判据冲突或拿不准时选 **opus**：误派 sonnet 的返工和 review 循环比 opus 贵。

## 升级

sonnet implementer 出现任一信号即停下报告，编排者改派 opus：

- 同一测试连续两次修不绿
- 实现中发现需要新状态、新 token、跨包改动或偏差判断

opus 在同一 worktree 和分支上续做，prompt 给出票号、已有提交和 sonnet 的报告，不从零重来。

## 其他角色

| 角色                     | 选择                        |
| ------------------------ | --------------------------- |
| 探索                     | `Explore` subagent          |
| merger，fast-forward     | sonnet                      |
| merger，有冲突           | opus                        |
| `code-review` 后统一修复 | opus                        |
| `code-review` 本身       | 不指定，沿用 skill 默认设置 |

## Worktree

integration branch 和每个 implementer 的检出都用 `worktree` skill 建，它会复制被忽略的 `.env*`，测试才能真实运行。integration branch 也要有自己的检出，收尾时 `close` 在那里跑：

```sh
bash .agents/skills/worktree/worktree-manager.sh create <票分支> <integration branch>
```

## Frontier

编排者随进度实时推进票的状态，让 Multica 看板反映真实进度。父票用 `multica issue status <ID> <状态> --no-start`；子票的状态由「收尾」里的 `tooling/ticket` 命令顺带推进：

| 时机                                | 父票          | 子票                                           |
| ----------------------------------- | ------------- | ---------------------------------------------- |
| 路由表输出、派第一个 implementer 前 | `in_progress` | —                                              |
| 派出该票的 implementer              | —             | `in_progress`（implementer 跑 `start --here`） |
| 合入 integration branch             | —             | `in_review`（`close --in-review`）             |
| 收尾验收完成                        | 见「收尾」    | 见「收尾」                                     |

派依赖某票的 implementer 前，先把那张前置票 `close --in-review`：`start --here` 按 stage 屏障校验，前置票还在 `in_progress` 会被拒。

Multica 的 stage 屏障认 `done`/`cancelled`/`in_review`，子票合入即转 `in_review`，看板上的 frontier 就与编排者一致。编排者仍以「已合入 integration branch 的子票」加正文的 `Blocked by:` 行计算 frontier。

## 质量门分工

日常快档 `pnpm check` 不含 Playwright、不排队；`pnpm check:full` 在所有 worktree 间排队：同一时刻只跑一份（锁在 `<git common dir>/sigo-check/run.lock`），后来者打印「排队」并等待。并行 implementer 的 check 会串行完成，不再因负载互相拖超时。最终结论以编排者在 integration branch 上跑的那一次完整 `pnpm check:full` 为准。

编排者在 integration 检出跑 `close` 时用前台命令；`Monitor` 等待循环、后台 shell 的工作目录落在该检出里会被 `close` 判为残留进程。

## 收尾

证据和状态一律经 `tooling/ticket` 写，不手敲 `multica` 写命令。`close` 在 integration branch 的检出上也能用：它取 `main..HEAD` 里标题带票号的提交，读该检出的 `.scratch/ticket/<ID>/evidence.md`，要求 HEAD 代码树有绿的 `pnpm check:full` 记录。

1. 派 implementer 时，prompt 让它在自己的 worktree 跑 `node tooling/ticket/cli.mjs start <ID> --here`：票转 `in_progress`，生成证据模板。implementer 交付前按模板逐条填实测和偏差。
2. 合入 integration branch 后，编排者把 `<implementer worktree>/.scratch/ticket/<ID>/` 拷到 integration 检出的同一路径（`.scratch/` 被 gitignore，不随 merge 走），再在 integration 检出跑 `close <ID> --in-review`：勾验收框、发证据评论、转 `in_review`。
3. `code-review` 修复合入后，按 [验收约定](./acceptance.md) 对 integration branch 做验收，把实测补进各票证据，重跑 `pnpm check:full`，再对每张票跑 `close <ID>` 推进 `done`；仍要人验的保持 `--in-review`。
4. 删 implementer worktree 前，把它 `.scratch/` 下的其他证据（截图、日志）移到主检出的 `.scratch/<任务名>/`，`remove` 会连目录一起删。
