# [功能名称] 执行计划

> **给代理工作者**：必须调用的子 skill：`subagent-driven-development`（推荐）或 `executing-plans` 来逐任务实现。所有步骤使用复选框（`- [ ]`）追踪。

**目标**：[一句话描述要构建什么]

**架构**：[2-3 句话描述方案]

**技术栈**：[关键技术/库]

**进度**：见 `progress.md` ｜ **决策**：见 `decisions.md` ｜ **跨 session 交接**：见 `handoff.md`（按需建）

---

## 范围

- ✅ 包含：
- ❌ 不包含：

## 前置条件

- [ ] 已在独立 worktree 工作（非 main/master）
- [ ] 已阅读相关 fact / spec / ADR：

## 任务

### 任务 1：[组件名称]

**文件**：
- 创建：`exact/path/to/file.ts`
- 修改：`exact/path/to/existing.ts:123-145`
- 测试：`tests/exact/path/to/file.test.ts`

- [ ] **步骤 1.1**：[动作]
- [ ] **步骤 1.2**：[动作]
- [ ] **步骤 1.3**：提交

```bash
git commit -m "feat: <task-1 description>"
```

### 任务 2：[…]

…

---

## 验证

- [ ] `pnpm typecheck` 全绿（或 baseline 不增）
- [ ] `pnpm lint` 全绿（或 baseline 不增）
- [ ] `pnpm -F web test` 全绿
- [ ] `pnpm -C apps/web e2e`（如涉及 web UI，确定性层，ADR-0050）
- [ ] `pnpm -F @sigla/facts-toolkit run facts check --repo-root .`（如涉及 trade-core）

## 完成动作

- [ ] 把新发现的技术债追加到 `docs/exec-plans/tech-debt-tracker.md`
- [ ] `git mv docs/exec-plans/active/<task> docs/exec-plans/completed/<task>`
- [ ] 在 progress.md 末尾写 "DONE @ <date>"
