---
name: react-doctor
description: 写完 React 代码、修完 bug、提交前，或大佬说「跑 react-doctor / 扫一下 / 体检 / 清理 React 诊断」「/doctor」时使用。机器化执行 coding-standards 里那几条 ESLint 拦不住的 React 硬规则——不手动 memo（React Compiler）、派生别进 state、setState-in-effect、cascading update、React Query 误用、安全（dangerouslySetInnerHTML / 供应链 CVE）。
version: "1.0.0"
---

# React Doctor（本仓库接入版）

react-doctor 扫 React 代码的 state&effects / 性能 / 架构 / 安全 / a11y 问题。本仓库把它定位为
**agent 时刻护栏**：补 ESLint 静态规则够不着、又最容易写错的那段（详见 ADR-0020）。
**CI 有 `react-doctor` job**（ADR-0308 §4 修订 ADR-0020）：增量、离线，新增 error 或 warning 即红（`scripts/ci-react-doctor.mjs`）；不进 husky。本地跑是推前早知道，不再强制。

> 配置在仓库根 `doctor.config.ts`：已排除 `docs/**`+`**/vendor/**`，关掉 `no-barrel-import`
> （顶撞 ADR-0007 barrel 架构）、`query-mutation-missing-invalidation`（本仓库走 WS 推送刷新，
> 非 React Query invalidate，系统性误报）、`no-jsx-element-type`（风格）。改规则前先读「配置/解释规则」节。

## 改完 React 代码后（收尾前自查）

```bash
pnpm react-doctor --scope changed --verbose
```

只报相对基准新引入的问题（含未提交改动）。**分数掉了 / 冒出 error，先修再提交**——推上去 CI 的 react-doctor job 同样会红。
（`pnpm react-doctor` 走 `scripts/react-doctor.mjs`：自动带 `--no-telemetry`，不上报 score API / share URL / Sentry；增量 scope 未传 `--base` 时：工作区有未提交改动 → 基准 = HEAD（只看这次改动）；干净 → HEAD 与 origin/develop 的分叉点（与 `pnpm check` 同口径，= 推上 develop 后 CI 会当作增量的提交）。未跟踪的新文件会被临时纳入扫描、扫完撤回——不用自己 `git add -N`。别直接 `pnpm exec react-doctor`，它会默认对比 main，把 develop 存量全报成新问题。）

> 🔴 **静态扫完、仍疑运行时**（重渲风暴 / memo 没生效 / hydration 抖）→ **当前无工具可转**。运行时 React 自省随 agent-browser 退役归零（[ADR-0133](../../../docs/adr/0133-ego-browser-replaces-agent-browser-single-browser-driver.md) D6），ego-browser 无 react/profiling 面，仓内也无第三方替代。react-doctor 只覆盖**静态**这一半，剩下那一半**目前没有覆盖** —— 收尾报告要如实写明，别让读者以为验过了。补回见 [SIGLA-733](https://linear.app/forsigner/issue/SIGLA-733)。

## 全量体检 / 清理

```bash
pnpm react-doctor --verbose
```

默认 `--scope full` 扫全仓。按严重度修：先 error 后 warning。

## /doctor —— 全量 triage 工作流

大佬输入 `/doctor`、说「跑 react doctor」、或要一次完整 triage/清理（不只是回归检查）时，
拉取官方 playbook 并逐步执行：

```bash
curl --fail --silent --show-error \
  --header 'Cache-Control: no-cache' \
  https://www.react.doctor/prompts/react-doctor-agent.md
```

playbook 是 scan → filter → triage → fix → validate 闭环，直接改工作区（不 commit、不开 PR）。
配套 per-rule 配方在 `https://www.react.doctor/prompts/rules/<plugin>/<rule>.md`（playbook 内按需拉取）。

## 配置 / 解释规则

要理解某规则、不认同某规则、或要开关/调整规则（不是改业务代码）时：

```bash
pnpm exec react-doctor rules explain <rule>     # 看规则为何存在 + 当前严重度 + 配置法
pnpm exec react-doctor rules disable|set|category|ignore-tag …   # 改 doctor.config.ts
```

**关规则前先判断是不是本仓库架构性误报**（WS 写模型、barrel 架构、React Compiler），
是则连同理由写进 `doctor.config.ts` 注释，并对照 ADR-0020 / 相关 ADR。

## 命令速查

| Flag                    | 作用                                       |
| ----------------------- | ------------------------------------------ |
| `--scope changed`       | 只报相对 base 分支新引入的问题             |
| `--scope lines`         | 只报改动行上的问题                         |
| `--verbose`             | 每条规则列出文件 + 行号                     |
| `--score`               | 只输出分数                                 |
| `--category Security`   | 只看某一类                                 |
