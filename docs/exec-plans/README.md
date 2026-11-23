# Exec Plans

执行计划是一等工件（first-class artifact）——长任务的 system of record。

参考：
- OpenAI [harness engineering](https://openai.com/zh-Hans-CN/index/harness-engineering/) §"我们将代码仓库设为记录系统"
- Anthropic [harness design](https://www.anthropic.com/engineering/harness-design-long-running-apps) §"decomposing the build into tractable chunks"

## 目录布局

```
docs/exec-plans/
├── README.md                    本文件
├── tech-debt-tracker.md         已知技术债清单（持续维护）
├── _template/                   新任务起点（cp -r 出来用）
│   ├── plan.md
│   ├── progress.md
│   ├── decisions.md
│   └── handoff.md
├── active/                      进行中的任务
│   └── YYYY-MM-DD-<feature>/
│       ├── plan.md              主计划（checkbox 任务清单）
│       ├── progress.md          进度日志（按时间倒序）
│       ├── decisions.md         决策日志（ADR-lite）
│       └── handoff.md           跨 session 交接（可选，需要时建）
└── completed/                   已完成归档
    └── YYYY-MM-DD-<feature>/
```

## 生命周期

1. **起草**：`cp -r _template active/YYYY-MM-DD-<feature>/` → 填 plan.md
2. **执行**：每完成一步勾掉 checkbox；重大决策落 decisions.md；阶段性进度落 progress.md
3. **跨 session 交接**：context > 70% 或换 agent → 写 handoff.md（next steps / 状态 / 验证命令）
4. **完成**：所有 checkbox 勾完 + 验证通过 → `git mv active/<task> completed/<task>`，同时把新发现的技术债加进 tech-debt-tracker.md

## 与其它目录的关系

| 目录 | 内容 | 区别 |
|---|---|---|
| `docs/exec-plans/active/` | 进行中的执行计划 | 有进度、有 checkbox、有 owner |
| `docs/exec-plans/completed/` | 已完成归档 | 不再改 |
| `docs/specs/` | 设计文档（一次性设计决策） | 决策快照，不追踪进度 |
| `docs/prd/` | 产品需求文档（原始 PRD） | 业务输入 |
| `docs/architecture/adr/` | 架构决策记录 | 影响多任务的长期决策 |
| `docs/reviews/` | 评审产物 | review 报告 |

## 给 agent 的提示

- 写计划前先确认任务是否复杂到需要 exec-plan（< 3 步骤 / < 1 小时的不需要）
- 起点：`cp -r docs/exec-plans/_template docs/exec-plans/active/YYYY-MM-DD-<feature>/`
- 跨 session 时优先 repo 内的 handoff.md（personal `handoff` skill 写到 OS temp 是 fallback）
- 完成后**必须**归档到 `completed/`，并把所有新发现的技术债加进 `tech-debt-tracker.md`
