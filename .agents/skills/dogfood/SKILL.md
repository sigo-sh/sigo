---
name: dogfood
description: 主动巡检式 agent-QA——让 agent 自主漫游 Sigla、找未知 bug / UX 问题、产出带完整复现证据（截图 / 视频 / repro 步骤）的 report。dogfood 是 agent 自己漫游找**未知**问题，区别于定向自查 `verify`（已知要验什么）。触发：「dogfood」「巡检 Sigla」「bug hunt」「探索性测试」「QA 一轮」。
---

# Dogfood（Sigla 业务层）

浏览器驱动走 **ego-browser**（[ADR-0133](../../../docs/adr/0133-ego-browser-replaces-agent-browser-single-browser-driver.md)）。两层都不在本 skill：

- **工具用法**（task space / Page / snapshot / evaluate / cdp）→ `ego-browser` skill
- **Sigla 浏览器约定**（🔴 `Network.disable` 的时机、禁 `networkidle`、`__hlTap`、截图落点、trust boundary）→ **`sigla-browser` skill，动手前先读**

本 skill 只讲 Sigla 特有的**接法 + 投放时机**——和 `verify` 的瘦身哲学一致（别在这里重抄「怎么漫游 / 怎么录 repro」）。

⚠️ 漫游是**长时**任务，`page.events()` 读即清、缓冲区上限 10000，**每个动作后都要 drain**，否则 console error 会被静默挤掉（实测数字见 `sigla-browser`）。

## ⚠️ 投放时机（先读，避免刷噪声）

Sigla 正在重写：大量 feature 在 `.scratch`/stub 未接线，签名活路径（下单/撤单/入金/网络切换）未过 testnet QA。**现在全量漫游 dogfood 会把「已知未完成项」当 bug 刷出来，信噪比极低。**

- ✅ **该用**：某 context 功能面已稳定、要查回归 / UX 细节 / 边界态时——`Focus on <ctx>`（如 `Focus on perps 下单面板`）**限定 scope** 跑。
- ❌ **先别**：全 app 无差别漫游、或对明知在建（stub/未接线）的 context 跑——结论已知（噪声多），别浪费一轮。

定向自查走 `verify`（我知道要验什么）；dogfood 是漫游找**未知**问题，两者别混。

⚠️ **本 skill 只管 web（`apps/web`）。** 原生 App（`apps/mobile`）的巡检 / 诊断走 `diagnose-mobile`（agent-device 驱动）。

## Sigla 接法（覆盖官方默认）

| 官方默认 | Sigla 改用 |
|---|---|
| 无认证 / 手填登录表单 | **`DEV_AUTO_AUTH=1` + `DEV_WALLET_PK` 自动登录到可交易**——机制 / 前置条件同 `verify`「自动登录」节（单一事实源，别在此复述） |
| Target URL 手给 | 入口 URL 见 `verify` skill「按 context 找验证入口」（**单一事实源**：perps/spot/outcome/account/settings） |
| output 落 `./dogfood-output/` | 证据落 **`.scratch/<feature>/dogfood-<date>/`**；report 逐条在 **Multica** 开票：`--status backlog` + 负责人 = 建票人 + `--project`，建完追加 `needs-triage` 与 `bug` 或 `feat` 标签——命令与 UUID 见 [`issue-tracker.md`](../../../docs/agents/issue-tracker.md)「建票契约」，标签语义见 [`triage-labels.md`](../../../docs/agents/triage-labels.md) |
| — | console error 区分「本次巡检相关」vs「存量噪声」（同 `verify` 收尾报告口径），别把重写期已知 error 全报成新 bug |

## 边界

dogfood 非测试框架，产出是**一次性 repro report**、不进 CI。与可重跑回归（`@playwright/test` e2e）、HL 数据正确性核对（`window.__hlTap` + [`docs/agents/hl-comparison-browser.md`](../../../docs/agents/hl-comparison-browser.md)）的分工，见 `AGENTS.md` 任务路由表（单一事实源）。
