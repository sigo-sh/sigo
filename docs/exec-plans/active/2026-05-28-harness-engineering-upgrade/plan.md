# Harness Engineering Upgrade 执行计划

> **给代理工作者**：必须调用的子 skill：`subagent-driven-development` 或 `executing-plans` 逐任务实现。所有步骤使用复选框（`- [ ]`）追踪。
>
> **背景**：本计划由 2026-05-28 与用户的 grill-me 会话产出，结论详见 `decisions.md`。参考 Anthropic [harness design](https://www.anthropic.com/engineering/harness-design-long-running-apps) 与 OpenAI [harness engineering](https://openai.com/zh-Hans-CN/index/harness-engineering/)。
>
> ⚠️ **2026-11-16 批注**：文中提到的 `.github/workflows/{eslint,typecheck,test,i18n,e2e,bot,doc-gardening}.yml` 已于 2026-10-29（`f2bf05459`）全部删除；现行 CI 是 `.github/workflows/ci.yml`（ADR-0308），`doc-gardening` 不恢复（ADR-0308 §5）。下面是历史记录，保留原样。

> ⚠️ **2026-08-17 批注（不改下面已勾选的历史步骤）**：步骤 4.1 / 4.2 里关于 `doc-gardening.yml` 的描述已过期。现行 workflow 只剩 **knip + jscpd 两个 job**（facts-deep / facts-drift / facts-coverage-gap 三个已不在），且**不再用 `peter-evans/create-issue-from-file` 开 issue**——失败改为写 job summary + 上传 artifact，权限降为 `contents: read`，`auto:doc-gardening` / `tech-debt` 两个 label 已删除。见 [ADR-0309](../../../adr/0309-issue-tracker-multica-status-driven-agent-workflow.md)「取代」节沿用的「CI 不开票」条款。

**目标**：按 harness engineering 理论补齐 Sigla Web 工程化的 4 个最高 ROI gap：exec-plans 基础设施、evaluator 触发链闭合、architecture boundary lint Stage 1、doc-gardening Pipeline。

**架构**：
1. exec-plans 基础设施（agent readability 基底）
2. Generator-Evaluator 自动触发链（Stop hook → affected e2e）
3. 把 layering.md 的明文不变量编码成 lint（机械化品味）
4. 后台 doc-gardening 调度（facts drift / coverage-gap / knip / jscpd）

**技术栈**：existing tooling（Playwright + ESLint + facts-toolkit + GH Actions）；新增 Bash hooks、Node CLI 脚本、yaml workflow

**预计总投入**：3-4 天

**进度**：见 `progress.md` ｜ **决策**：见 `decisions.md`

---

## 范围

✅ 包含：
- 新建 `docs/exec-plans/` 基础结构（part of 本计划自我验证）
- CONTEXT.md 拆分（glossary 留 + 「本次任务」挪到 completed/）
- `docs/specs/completed/` 归档
- e2e affected map + Stop hook 触发链
- 4 条 boundary lint 规则
- doc-gardening GH Actions yaml
- Stop hook 增强（改 examples/invariants 时跑 --deep）

❌ 不包含（后续可选）：
- Stage 2 evaluator（Playwright MCP 探索式 + rubric）
- agent-readable observability stack
- QUALITY_SCORE.md
- docs/references/ llms.txt 仓内化
- doc-gardening Agent 层（subagent + PR comment bot）

## 前置条件

- [ ] 已在独立 worktree 工作（建议分支名 `feature/harness-engineering-upgrade`）
- [ ] 已阅读：
  - [Anthropic harness design](https://www.anthropic.com/engineering/harness-design-long-running-apps)
  - [OpenAI harness engineering](https://openai.com/zh-Hans-CN/index/harness-engineering/)
  - `docs/architecture/layering.md`（boundary lint 来源）
  - `packages/facts-toolkit/README.md`（doc-gardening 工具集）

---

## 任务 1：exec-plans 基础设施（本计划自身已部分完成）

**文件**：
- 已创建：`docs/exec-plans/README.md`、`tech-debt-tracker.md`、`_template/{plan,progress,decisions,handoff}.md`
- 已创建：`docs/exec-plans/active/2026-05-28-harness-engineering-upgrade/{plan,progress,decisions}.md`

- [x] **步骤 1.1**：建 README / tracker / _template / 本 plan（已完成在本 grill 会话中）
- [x] **步骤 1.2**：修改 `.claude/skills/writing-plans/SKILL.md`，把"计划保存位置"改为 `docs/exec-plans/active/YYYY-MM-DD-<feature-name>/plan.md`，附 `cp -r docs/exec-plans/_template` 起步与生命周期提示
- [x] **步骤 1.3**：CONTEXT.md 拆分
  - 在 `docs/exec-plans/completed/` 下新建 `2026-05-26-perpetuals-v2-trim.md`
  - `CONTEXT.md` 截断到 Example dialogue 之后，末尾加 `> **关联执行计划**: ...` 链接到 completed/
- [x] **步骤 1.4**：specs 归档（保守版）
  - 建 `docs/specs/completed/` + `completed/README.md`（归档准则）
  - 归档 plan 明确点名的 2 份：`pr2-migration-checklist.md`、`isolated-margin-formulas.md`
  - 剩余 4 月份 design docs（10 份）建议后续人工 review 一轮再批量归档（避免误判活跃文档）
- [ ] **步骤 1.5**：提交（按 AGENTS.md「改完不要自动 commit」**等用户 review 后再做**）

```bash
git add docs/exec-plans/ docs/specs/completed/ CONTEXT.md .claude/skills/writing-plans/SKILL.md
git commit -m "chore(harness): introduce exec-plans first-class artifact + archive specs"
```

---

## 任务 2：Evaluator 触发链闭合（Gap A）

**文件**：
- 创建：`scripts/e2e-affected-map.mjs`
- 创建：`scripts/lint-e2e-affected-map.mjs`
- 创建：`apps/web/scripts/run-affected-e2e.mjs`
- 创建：`.claude/hooks/stop-affected-e2e.sh`
- 修改：`apps/web/package.json`（加 `test:e2e:affected`）
- 修改：`.claude/settings.json`（注册新 Stop hook）
- 修改：`.claude/skills/verification-before-completion/SKILL.md`（加高敏感路径硬规则）
- 修改：`.github/workflows/eslint.yml`（加 lint-e2e-affected-map 步骤）

- [x] **步骤 2.1**：实现 `scripts/e2e-affected-map.mjs`（25 条 rule / 15 specs / READONLY + WRITE_CHAIN + WALLET_E2E 三类 project）
  - 导出 `AFFECTED_MAP`（声明式：`{ pattern: glob, specs: string[] }[]`）
  - 导出 `getAffectedSpecs(changedFiles: string[]): { project: string, specs: string[] }`
  - 包含的映射（初始版本）：
    - `apps/web/src/modules/perpetuals/components/order-*/**` → `perp:order` 链全部
    - `apps/web/src/modules/perpetuals/components/orderbook/**` → `chromium-readonly`
    - `apps/web/src/modules/perpetuals/components/tradingview/**` → `chromium-readonly`
    - `apps/web/src/modules/perpetuals/hooks/**` → 关联 spec（按 hook 名映射，如 `useCreateOrder` → `perp:order`）
    - `packages/trade-core/src/domain/calculators/**` → 全部下单链 + readonly（高敏感）
    - `packages/trade-core/src/application/use-cases/**` → 对应 UseCase 的 spec
    - `apps/web/src/modules/unified-asset/**` → `chromium-readonly`（无下单链 spec）
    - 兜底（无匹配）：仅 `chromium-readonly`
- [x] **步骤 2.2**：实现 `scripts/lint-e2e-affected-map.mjs`（5 项校验通过：15 specs / 25 rules）
  - 扫 `apps/web/e2e/specs/*.spec.ts`
  - 校验每个 perpetuals-* spec 都至少在 AFFECTED_MAP 某条 `specs` 里出现
  - 输出未覆盖 spec 列表，非零退出
- [x] **步骤 2.3**：实现 `apps/web/scripts/run-affected-e2e.mjs`（--from / --dry-run / --json / --reporter；exit 0/1/2/3）
  - 输入：`git diff --name-only HEAD`（默认）或 `--from <ref>`
  - 调 getAffectedSpecs → 解析 project + specs
  - 调用 `playwright test --project <project> --grep <spec-pattern>`
  - 默认只跑 chromium-readonly，含写路径 spec 时按依赖链单条加跑
- [x] **步骤 2.4**：`apps/web/package.json` 加 `test:e2e:affected`

- [x] **步骤 2.5**：实现 `.claude/hooks/stop-affected-e2e.sh`（dual-mode：advise 默认仅提示；SIGLA_E2E_HOOK_MODE=run 实际跑；30min cache + 高敏感路径警示 + 失败摘要）
  - 检测 `git diff --name-only HEAD` 是否含 `src/` 或 `e2e/`，否则 exit 0
  - 检测 agent 最终回复是否含 `<!-- skip-e2e: ` 注释，是则 exit 0
  - 计算 cache key (`echo "<files+content-hash>" | sha1sum`)，30min 内同 key skip（cache 存 `/tmp/sigla-e2e-cache-<key>.flag`）
  - 跑 `pnpm test:e2e:affected --reporter=json`
  - 成功 exit 0
  - 失败：抽取首个失败 spec + 第一断言 + console 前 10 行 + trace/screenshot 路径，exit 2 反馈给 Claude
- [x] **步骤 2.6**：`.claude/settings.json` `hooks.Stop` 追加（保留 `stop-facts-check.sh`，并列执行）
- [x] **步骤 2.7**：`verification-before-completion/SKILL.md` 新增「高敏感路径硬规则」段落，列出 trade-core / perpetuals services / 风险类 hooks / 核心 packages，并定义 `<!-- skip-e2e: <reason> -->` 跳过协议
- [x] **步骤 2.8**：`.github/workflows/eslint.yml` 在 baseline check 前加 `Lint e2e affected map coverage` 步骤

- [ ] **步骤 2.9**：本地验证
  - `node scripts/lint-e2e-affected-map.mjs` 退出码 0
  - 改一个 `modules/perpetuals/hooks/useCreateOrder.tsx` 注释，跑 `pnpm test:e2e:affected --dry-run`，确认输出 `perp:order` 链
- [ ] **步骤 2.10**：提交

```bash
git add scripts/e2e-affected-map.mjs scripts/lint-e2e-affected-map.mjs \
        apps/web/scripts/run-affected-e2e.mjs apps/web/package.json \
        .claude/hooks/stop-affected-e2e.sh .claude/settings.json \
        .claude/skills/verification-before-completion/SKILL.md \
        .github/workflows/eslint.yml
git commit -m "feat(harness): close evaluator trigger loop with diff-affected e2e"
```

---

## 任务 3：Architecture boundary lint Stage 1

**文件**：
- 修改：`eslint.config.mjs`
- 修改：`eslint-baseline.json`（自动重生成）
- 修改：`docs/architecture/layering.md`（新增 §十一）

- [x] **步骤 3.1**：在 `eslint.config.mjs` 末尾 block 12 新增 rule **D**（SymbolEntity 垄断）— 与 axios + C 规则合并到同一 paths/patterns 数组

```js
// 在 modules/perpetuals + trade-core 的金融算术 override 块内追加
"no-restricted-imports": ["warn", {
  paths: [
    // ...保留 axios 既有...
    {
      name: "@/utils/funcs",
      importNames: ["toThousandString", "toPrecisionString", "toTickSizeRoundString"],
      message: "金融数值格式化必须走 SymbolEntity.formatPrice/formatSize/formatQuoteValue 等（layering.md §六 1）。",
    },
  ],
}],
```

- [x] **步骤 3.2**：新增 rule **F**（common → modules 禁止）— common override

```js
{
  files: ["apps/web/src/common/**/*.{ts,tsx}"],
  rules: {
    "no-restricted-imports": ["error", {
      patterns: [{
        group: ["@/modules/*"],
        message: "common 是基础设施，禁 import 任何 @/modules/*（CLAUDE.md §非显然的目录边界）。",
      }],
    }],
  },
},
```

- [x] **步骤 3.3**：新增 rule **C**（modules 横向独立性）— 合入 perpetuals block 12 的 patterns（兄弟 module: account/keyManagement/portfolio/unified-asset/walletConnect）

```js
// perpetuals 禁 import 其它 modules
{
  files: ["apps/web/src/modules/perpetuals/**/*.{ts,tsx}"],
  rules: {
    "no-restricted-imports": ["error", {
      patterns: [{
        group: ["@/modules/account/*", "@/modules/unified-asset/*", "@/modules/keyManagement/*"],
        message: "modules 之间禁横向 import，通过 hooks/services/common 协作（CLAUDE.md §非显然的目录边界）。",
      }],
    }],
  },
},
// account / unified-asset / keyManagement 同款 override
```

- [x] **步骤 3.4**：新增 rule **E**（api 不 import 业务）— api override

```js
{
  files: ["apps/web/src/api/**/*.{ts,tsx}"],
  rules: {
    "no-restricted-imports": ["error", {
      patterns: [
        { group: ["@/hooks/*", "@/stores/*", "@/modules/*"],
          message: "api 仅接口定义，禁 import hooks/stores/modules。" },
        { group: ["@/services/!(core)/**"],
          message: "api 仅允许依赖 @/services/core/*（底层 HTTP）。" },
      ],
    }],
  },
},
```

- [x] **步骤 3.5**：F/C/E 验证 — apps/web/src/common + apps/web/src/api 跑 lint 仅 0 error；perpetuals 内 D 触发 ~30 错误（符合预期）
- [x] **步骤 3.6**：`pnpm eslint:baseline:update` 把 `no-restricted-imports` 加入 TRACKED_RULES 并 freeze → 2183 → 2216（+33 D 存量违规）；`pnpm eslint:baseline` check pass
- [x] **步骤 3.7**：`docs/architecture/layering.md` 末尾追加 §十一 机械化护栏（D/F/C/E 表 + 约束工作流 + Stage 2 候选）

```markdown
## 十一、机械化护栏

以下不变量已通过 ESLint 强制（违规即报 error，存量见 `eslint-baseline.json`）：

| 规则 | 实现位置 | 严重度 |
|---|---|---|
| D. SymbolEntity 垄断 | `eslint.config.mjs` 金融块 `no-restricted-imports` | warn + baseline |
| F. common → modules 禁止 | `eslint.config.mjs` common override | error |
| C. modules 横向独立 | `eslint.config.mjs` 各 module override | error |
| E. api 不 import 业务 | `eslint.config.mjs` api override | error |

新增违规通过 `scripts/eslint-baseline.mjs check` 阻断；存量减少时同 commit 跑 `pnpm eslint:baseline:update`。
```

- [ ] **步骤 3.8**：提交

```bash
git add eslint.config.mjs eslint-baseline.json docs/architecture/layering.md
git commit -m "feat(harness): mechanize layering invariants with boundary lint"
```

---

## 任务 4：doc-gardening Pipeline

**文件**：
- 创建：`.github/workflows/doc-gardening.yml`
- 修改：`.claude/hooks/stop-facts-check.sh`（增强 --deep 触发）

- [x] **步骤 4.1**：创建 `.github/workflows/doc-gardening.yml`（5 jobs：facts-deep / facts-drift / facts-coverage-gap / knip / jscpd；cron 0 2 * * * + workflow_dispatch；失败 / 增量开 `[auto:doc-gardening]` issue）
  - cron `0 2 * * *` UTC + `workflow_dispatch`
  - jobs：
    - `facts-deep`: 跑 `pnpm -F @sigla/facts-toolkit run facts check --repo-root . --deep`；失败用 `peter-evans/create-issue-from-file@v5` 开/更新 `[facts-deep-fail]` issue，label `auto:doc-gardening`
    - `facts-drift`: 用 facts-toolkit 暴露的 drift CLI（如未单独暴露，先用 `facts check` 含 anchor 校验的输出）；drift 项汇总到单一 issue（用 issue title 去重 + body 更新）
    - `coverage-gap`: 跑 `facts_coverage_gap` 等价 CLI → 生成 `docs/architecture/facts-coverage-gap.md` → `stefanzweifel/git-auto-commit-action@v5` 自动提交（仅 main 分支）
    - `knip`: `cd apps/web && pnpm knip --reporter json` → 与 `apps/web/.knip-baseline.json` diff（首次跑无 baseline 则生成）；新增项开 issue
    - `jscpd`: `cd apps/web && pnpm jscpd --reporters json --output .jscpd-report.json` → 与 baseline diff；新增重复项开 issue
- [x] **步骤 4.2**：facts-toolkit CLI 扩展
  - `pnpm -F @sigla/facts-toolkit run facts --help` 确认仅 `check / serve` 子命令
  - `packages/facts-toolkit/src/cli.ts` 新增 `drift` 和 `coverage-gap` 子命令（薄壳调 `handleFactsDrift` / `handleFactsCoverageGap`）
  - 验证：`pnpm -F @sigla/facts-toolkit run facts drift` → ✅ 无 drift；`coverage-gap` 列出 trade-core 未覆盖文件
- [x] **步骤 4.3**：增强 `.claude/hooks/stop-facts-check.sh`
  - `git diff HEAD -- 'packages/facts-*/facts/**/*.mdx'` 含 `examples` / `invariants` / `formula` / `expression` / `args` / `expect` 改动 → 自动加 `--deep`
- [ ] **步骤 4.4**：本地 dry-run（**仅当 actor 在 GitHub Actions 环境时**；本地需 `act -j facts-deep`，未跑）
- [ ] **步骤 4.5**：提交（按 AGENTS.md「改完不要自动 commit」**等用户 review 后再做**）

```bash
git add .github/workflows/doc-gardening.yml .claude/hooks/stop-facts-check.sh \
        packages/facts-toolkit/src/cli.ts  # 如有 CLI 扩展
git commit -m "feat(harness): scheduled doc-gardening (facts drift + coverage + knip + jscpd)"
```

---

## 验证（整体）

- [ ] `pnpm typecheck` 全绿（或 baseline 不增）
- [ ] `pnpm lint` 全绿（D 进 baseline，F/C/E 0 违规）
- [ ] `pnpm eslint:baseline check` 全绿
- [ ] `pnpm -F web test` 全绿
- [ ] `pnpm -F @sigla/facts-toolkit run facts check --repo-root . --deep` 全绿
- [ ] ~~`node scripts/lint-e2e-affected-map.mjs` 全绿~~（2026-07-02 affected-e2e 链已随 ADR-0050 退役、脚本已删，见 `.scratch/main-legacy-debt/issues/02`）
- [ ] ~~手动改一个 perpetuals 文件 → Stop hook 触发 → e2e affected 跑通 → 反馈格式符合预期~~（同上，Stop hook 已退役）
- [ ] 触发 `doc-gardening.yml` workflow_dispatch 确认 jobs 不爆

## 完成动作

- [ ] 把新发现的技术债追加到 `docs/exec-plans/tech-debt-tracker.md`（如有）
- [ ] `git mv docs/exec-plans/active/2026-05-28-harness-engineering-upgrade docs/exec-plans/completed/`
- [ ] 在 progress.md 末尾写 "DONE @ <date>"
- [ ] 通知用户哪些后续可选方向值得进一步评估（references / Stage 2 evaluator / observability / QUALITY_SCORE）
