# Triage Labels

Multica 标签与配套状态的唯一事实源。除下表五个分诊标签外，还有性质标签 `feat`（当前唯一性质标签）；没有 `bug` 标签，不要新建标签。2026-11-24 用 `multica label list --output json` 核实。

工程 skill 用五个标准分诊角色。Multica 里的标签名与角色同名；每个角色还有一个配套状态，标签和状态一起改。

| Label in mattpocock/skills | Label in our tracker | 配套状态（Multica key）               | Meaning                             |
| -------------------------- | -------------------- | ------------------------------------- | ----------------------------------- |
| `needs-triage`             | `needs-triage`       | `backlog`                             | 需要维护者评估                      |
| `needs-info`               | `needs-info`         | `blocked`                             | 等待报告者补充信息                  |
| `ready-for-agent`          | `ready-for-agent`    | `todo`                                | 已完整说明，agent 可独立开工        |
| `ready-for-human`          | `ready-for-human`    | `blocked`，人工验收阶段用 `in_review` | 需要人工实现、决策或验收            |
| `wontfix`                  | `wontfix`            | `cancelled`                           | 不予处理；重复票用 `--duplicate-of` |

skill 说「打上 AFK-ready 标签」时，用上表对应的标签字符串。标签命令要 UUID，按 [Multica 约定](./multica.md) 现取。
