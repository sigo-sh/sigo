# Progress Log

按时间倒序记录（最新在上）。每次阶段性进展或会话切换都追加一条。

> ⚠️ **2026-11-16 批注**：文中提到的 `.github/workflows/{eslint,typecheck,test,i18n,e2e,bot,doc-gardening}.yml` 已于 2026-10-29（`f2bf05459`）全部删除；现行 CI 是 `.github/workflows/ci.yml`（ADR-0308），`doc-gardening` 不恢复（ADR-0308 §5）。下面是历史记录，保留原样。

> ⚠️ **2026-08-17 批注（不改下面的历史记录）**：本文件里关于 `doc-gardening.yml` 的描述已过期。现行 workflow 只剩 **knip + jscpd 两个 job**，且**不再自动开 issue**——失败改为写 job summary + 上传 artifact，权限降为 `contents: read`。见 [ADR-0309](../../../adr/0309-issue-tracker-multica-status-driven-agent-workflow.md)「取代」节沿用的「CI 不开票」条款。下面的条目记录的是当时的实现，保留原样。

---

## 2026-05-28（续 4）[任务 4 doc-gardening Pipeline part, agent]

- 完成：任务 4.1 — `.github/workflows/doc-gardening.yml` 创建 5 个 jobs（facts-deep / facts-drift / facts-coverage-gap / knip / jscpd），cron `0 2 * * *` + workflow_dispatch，失败 / 增量自动开 `[auto:doc-gardening]` issue
- 完成：任务 4.2 — `packages/facts-toolkit/src/cli.ts` 新增 `drift` + `coverage-gap` 子命令（薄壳调 server/handlers 内同源函数）；本地 smoke 通过（drift ✅ / coverage-gap 列出 trade-core 23 未覆盖文件）
- 完成：任务 4.3 — `.claude/hooks/stop-facts-check.sh` 增强：检测 fact MDX diff 含 examples / invariants / formula / expression / args / expect 字段改动时自动加 `--deep`
- 跳过：任务 4.4（本地 act dry-run，需安装 `act` 工具，未执行）
- 完成：任务 4 实施步骤（除 4.4 dry-run + 4.5 commit）；按 AGENTS.md「改完不要自动 commit」**保留等用户 review**
- 阻塞：无；CI 实际跑首次时可能需要根据 facts-toolkit 输出格式微调 issue body 解析
- 下一步：用户 review 任务 2-4 改动；确认后批量 commit；可选地推到 PR 让 doc-gardening 实跑一次

## 2026-05-28（续 3）[任务 3 boundary lint part, agent]

- 完成：任务 3.1-3.4 — `eslint.config.mjs` 末尾追加 block 12（D + C 合并：perpetuals override 含 axios + funcs.* + 兄弟 module patterns）+ common override（F）+ api override（E）
- 完成：任务 3.5 — F/E 0 error；D 触发 ~30 个存量违规（toThousandString / toPrecisionString / toTickSizeRoundString）
- 完成：任务 3.6 — `scripts/eslint-baseline.mjs` TRACKED_RULES 追加 `no-restricted-imports`；`pnpm eslint:baseline:update` 把 baseline 从 2183 → 2216（+33）；`pnpm eslint:baseline` check 全绿
- 完成：任务 3.7 — `docs/architecture/layering.md` 追加 §十一 机械化护栏（D/F/C/E 表 + 工作流 + Stage 2 候选）
- 完成：任务 3 全部步骤（除 3.8 commit），按 AGENTS.md 「改完不要自动 commit」**保留等用户 review**
- 阻塞：无
- 下一步：任务 4（doc-gardening Pipeline）— `.github/workflows/doc-gardening.yml` 5 个 jobs + `stop-facts-check.sh` deep 触发增强

## 2026-05-28（续 2）[任务 2 evaluator 触发链 part, agent]

- 完成：任务 2.1 — `scripts/e2e-affected-map.mjs`（25 rule / 15 spec / READONLY+WRITE_CHAIN+WALLET_E2E）
- 完成：任务 2.2 — `scripts/lint-e2e-affected-map.mjs`（5 项校验 pass：spec ↔ SPECS / ALL_KNOWN / rule 引用 / 全 spec 覆盖）
- 完成：任务 2.3 — `apps/web/scripts/run-affected-e2e.mjs`（--from / --dry-run / --json / --reporter，exit 0/1/2/3）
- 完成：任务 2.4 — `apps/web/package.json` 加 `test:e2e:affected`
- 完成：任务 2.5 — `.claude/hooks/stop-affected-e2e.sh`（dual-mode advise/run，30min cache，失败摘要）
- 完成：任务 2.6 — `.claude/settings.json` 追加 Stop hook（保留 stop-facts-check.sh）
- 完成：任务 2.7 — `verification-before-completion/SKILL.md` 新增高敏感路径硬规则
- 完成：任务 2.8 — `.github/workflows/eslint.yml` 加 `Lint e2e affected map coverage` step
- 完成：任务 2.9 — 本地验证 6 种 mock diff（useTpsl 触发 perp:order-options 链 / trade-core calc 触发全链 / 钱包 → wallet-e2e / unified-asset → portfolio 等），均符合预期；中途修复 useTpsl/useQuickOrder 因 regex 锚定 `tpsl` 关键字而漏匹配的 bug
- 完成：任务 2 全部步骤（除 2.10 commit），按 AGENTS.md 「改完不要自动 commit」**保留等用户 review**
- 阻塞：无
- 下一步：任务 3（architecture boundary lint Stage 1）— 修 eslint.config.mjs / 重生 eslint-baseline.json / 加 layering.md §十一

## 2026-05-28（续）[文档迁移 part, agent]

- 完成：任务 1.2 — 修改 `.claude/skills/writing-plans/SKILL.md` 路径为 `docs/exec-plans/active/YYYY-MM-DD-<feature>/plan.md`，附 _template 拷贝与生命周期提示
- 完成：任务 1.3 — `docs/exec-plans/completed/2026-05-26-perpetuals-v2-trim.md` 新建；`CONTEXT.md` 截断为永久 glossary，末尾追加关联执行计划链接
- 完成：任务 1.4 — 新建 `docs/specs/completed/`；归档 `pr2-migration-checklist.md` + `isolated-margin-formulas.md`；补 `completed/README.md`
- 待办：任务 1.5（提交）— 按 AGENTS.md「改完不要自动 commit」**保留未提交**，等用户 review
- 阻塞：无
- 下一步：用户 review 任务 1 改动；确认后可提交任务 1，并决定是否切独立 worktree 推进任务 2-4（涉及代码 / hook / CI）

## 2026-05-28 [grill-me 会话, agent]

- 完成：与用户在 grill-me skill 下完成 4 轮决策（evaluator 切入 / boundary lint 阶段 / doc-gardening 阶段 / exec-plans 方案），结论详见 `decisions.md` D-001 ~ D-004
- 完成：`docs/exec-plans/{README, tech-debt-tracker, _template/*}` 基础结构建立（任务 1 步骤 1.1）
- 完成：本计划 plan.md / progress.md / decisions.md 落库
- 阻塞：无
- 下一步：进入实际实现阶段，建议切独立 worktree（如 `feature/harness-engineering-upgrade`）后从任务 1 步骤 1.2 开始
