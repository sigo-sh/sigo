# implement-spec 模型路由

`/implement-spec` 编排 SIGO 子票时，按本文件给每个 subagent 选模型、建 worktree、收尾。`ticket-pipeline` 给每张子票开独立会话，选模型同样按本文件的「路由表」「Implementer 判据」「升级」；派会话、worktree 与收尾按它自己的 skill。

## 派发前：路由表

读完父票和全部子票后、派第一个 implementer 前，输出一张路由表，然后直接开工：

| 票号     | 标题 | 模型   | 理由（一句） |
| -------- | ---- | ------ | ------------ |
| SIGO-<n> | …    | sonnet | …            |

每张子票都在表里，理由指向下文某条判据。中途改派时补一行「SIGO-<n>：sonnet → opus，信号：…」。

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

integration branch 和每个 implementer 的检出都用 `worktree` skill 建在 `.scratch/worktrees/`，它会复制被忽略的 `.env*`，测试才能真实运行：

```sh
bash .agents/skills/worktree/worktree-manager.sh create <票分支> <integration branch>
```

## Frontier

Multica 的 stage 屏障要等前一 stage 达到 `done`/`cancelled`/`in_review` 才放行，而子票在整轮收尾才推进。运行中由编排者按「已合入 integration branch 的子票」加正文的 `Blocked by:` 行计算 frontier。

## 收尾

`code-review` 修复合入后，编排者按 [验收约定](./acceptance.md) 对 integration branch 做验收，在每张子票记录实测和偏差，再按 [Multica 约定](./multica.md) 推进 `done`，状态命令带 `--no-start`。
