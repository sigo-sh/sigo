---
status: accepted
date: 2026-06-16
supersedes: []
amends: []
superseded_by: []
amended_by:
  - 0308-ci-owns-quality-gates-local-keeps-irreversible-checks
codified_in: []
---

# react-doctor 接入为 agent 时刻护栏（不进 CI），精修规则集

## Status

accepted（2026-06-16，react-doctor 接入 grilling 产出）。

## 背景

仓库已有相当厚的 React 防线：`eslint.config.mjs`（react-hooks v7 / jsx-a11y / tanstack-query 等插件 + `no-restricted-syntax` 拦金融算术与原生 HTML 原语）、`coding-standards` skill 散文规则（useEffect 决策树 / 不手动 memo / 派生别裸算）、以及「冻结快照 + 增量卡口」的 `eslint-baseline.mjs` / `typecheck-baseline.mjs`（pre-push + CI 守门）。

引入 [react-doctor](https://www.react.doctor) 评估时，对当前代码跑了一次只读全量扫描（spike）：默认输出 score 0 / Critical、3091 条诊断，**但 75%（2310 条）来自不该扫的 `docs/**` 设计稿 mockup 与 `**/vendor/**` 第三方 bundle**；去噪后 781 条里，真实 error 又被一条风格规则 `no-jsx-element-type`（152 条，占 82%）撑高。

去伪后的真实增量集中在几簇——且**恰好是 coding-standards 里只有散文、ESLint 拦不住的规则**：`react-compiler-no-manual-memoization`（机器化「不手动 memo」）、`no-derived-state` / `set-state-in-effect` / `no-chain-state-updates` / `no-cascading-set-state`（机器化 useEffect 决策树）、以及供应链 CVE（扫出 `vitest` < 4.1.0 的 critical GHSA-5xrq-8626-4rwp）。

同时发现两类**与本仓库直接冲突**的规则：`no-barrel-import` 顶撞 ADR-0007 的 barrel = Published Language 架构；`query-mutation-missing-invalidation` 对本仓库 8/8 命中全为误报。

## 决策

1. **定位 = agent 时刻护栏，不进 CI/husky。** react-doctor 落 `.claude/skills/react-doctor`（仅 Claude Code）+ 根 `pnpm react-doctor` 脚本（`react-doctor --no-telemetry`）。agent 收尾前自跑 `pnpm doctor --scope changed`、自修。**人类卡口仍走既有 eslint/typecheck baseline，react-doctor 不重复一套增量卡口。**
2. **精修规则集**（`doctor.config.ts`，本仓库特有偏离，其余走默认）：
   - 排除 `**/docs/**` + `**/vendor/**`（砍 75% 噪音）。
   - 关 `no-barrel-import`（顶撞 ADR-0007）。
   - 关 `query-mutation-missing-invalidation`（见下，架构级误报）。
   - 关 `no-jsx-element-type`（纯风格，团队无此约定，且默认 error 虚高严重度）。
3. **文档分工 = 工具抓错、散文讲理。** `coding-standards` skill 保留「为什么 + 决策树」的教学价值，仅标注哪几条已由 react-doctor 机器执行；`AGENTS.md`(CLAUDE.md) React 反模式段加机器兜底一行。不删教学散文。
4. **关 `--no-telemetry`**（关 score API / share URL / Sentry）：闭源交易类项目，不外发任何信号。
5. **顺带修真 finding**：`vitest` bump 到 `^4.1.9`（清 critical CVE）。mutation-invalidation 经逐个核实**无真 bug**（见下），不改业务代码。

## 为什么（real trade-off）

- **为什么不进 CI**：仓库已有「冻结基线 + 增量卡口」哲学（eslint/typecheck baseline）。再叠 react-doctor 的 `--scope changed` 卡法 = 两套增量卡口并存、双份基线要维护，且其检测模型与本仓库 idiom 多处不合（见误报）。react-doctor 的卖点本就是「catch agent 写的烂 React」——放 agent 护栏位即可命中价值，进 CI 是负担。日后若要升格 CI，本 ADR 翻案即可。
- **为什么值得接（窄版）**：最大价值不是 health score，而是把 coding-standards 里「只能靠 agent 读散文 + review 兜底」的状态/effect 硬规则**变成机器可执行**——正补 ESLint 静态规则够不着、又最易被 agent 写错的那段。
- **为什么关 `query-mutation-missing-invalidation`**：本项目是 HL 下游 **WS 推送客户端**，写操作（下单/平仓/出入金/approve\*）结果经共享 WS 频道（ADR-0008）或自有 `refresh()` 刷新，而非 React Query 缓存 invalidate；少数真用 React Query 的（`usePositionTpsl`）把 `invalidateQueries` 放在 `.mutate(vars,{onSuccess})` 调用点回调里，规则静态分析追不到。8/8 误报 → 检测模型不适配本仓库写模型。**正确动作是关规则，不是加 `invalidateQueries`（那才会引入错误）。**

考虑过的备选：

1. **本决策（采纳）**：窄版 + agent 护栏 + 不进 CI。
2. **全量 + 进 CI 卡 PR**：与 baseline 哲学重复、双基线、误报进卡口，弃。
3. **不接**：放弃把散文硬规则机器化的机会，agent 仍易在 memo/effect/派生上写错，弃。
4. **接但不动文档**：两套规则各自漂移，弃（grilling 明确选「工具抓错、散文讲理」）。

## Consequences

- 技术选型，非领域术语——不进 `CONTEXT.md`。
- react-doctor 仅装 Claude Code（不污染其它 7 个 agent 目录）；本地 `npx` 因 npm 缓存权限损坏，统一走 `pnpm react-doctor` / `pnpm exec react-doctor`。
- 关掉的三条规则若日后架构变化（弃用 barrel / 引入 REST+RQ 写模型 / 团队采纳 ReactNode 约定）需重新评估——开关与理由都在 `doctor.config.ts` 注释里。
- ~700 条存量 findings 未在本次清理（agent 改到哪 `--scope changed` 自然提示）；真 bug 经核实仅 vitest CVE 一项，已修。
