---
status: accepted
date: 2026-06-05
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# Based-like 懒触发下单门 + Privy 主题跟随

完善登录/签名流程时，我们把 onboarding 的主驱动从「Header popover 上来就推 CTA」改为 **Lazy 下单门**：用户点买/卖时才检查 master 钱包状态、缺啥补啥（未登录→登录、未充值→Deposit、缺授权→单个「Enable Trading」连签 agent+builder fee），未就绪时买/卖按钮 morph 成单颗全宽上下文 CTA；补齐后**不自动重发原单**，仅解锁让用户按当前价重新确认。Header popover 退化为**状态/管理面**。同时把 Privy 登录 modal 从「硬编码深色 + 脆弱 styled-component 哈希选择器」改为**官方 `appearance.theme`（从 useThemeStore 反响 dark/light）+ 官方 `--privy-color-*` CSS 变量映射到本仓 Tailwind token**，随 `data-theme` 自动翻色。

## 背景与依据

- PRD `docs/prd/perpetuals/hyperliquid-builder-migration.md` §D4 UX 约束明确：「Onboarding 是 lazy——用户点下单时检查状态，缺啥补啥；不强制 wizard」；User Stories #3/#4 要求 agent wallet / builder fee 授权在首次下单时触发。
- 大佬要求交互流程对标 **based.one**（litepaper https://litepaper.based.one/ ：zero friction、trade account = spending account 的 CEX-like 低摩擦定位）。
- HL 硬约束：`approveAgent` 要求账户已存在（须先充值），故充值始终是授权前的独立 gate，不进 D4 的 6 状态状态机。见 https://hyperliquid.gitbook.io/hyperliquid-docs/onboarding/how-to-start-trading 。
- Privy 主题能力来自官方文档：[system-theme recipe](https://docs.privy.io/guide/react/recipes/customization/system-theme)（runtime 切 `appearance.theme`）+ [configuring-appearance](https://docs.privy.io/basics/react/advanced/configuring-appearance)（官方 `--privy-color-*` / `--privy-border-radius-*` 变量，挂 `body`）。

## 考虑过的方案

- **Upfront popover wizard**（现状）：登录后 popover 主动推用户走完充值→授权才解锁下单。拒绝——违背 §D4 lazy 约束，与 based.one 低摩擦相悖，且把买/卖按钮置灰当唯一反馈会复现「点了没反应」的历史体验问题。
- **onboarding 完成后自动补发原单**：最顺滑，但登录+充值+两次签名可能耗时数十秒，价格已漂移，自动按旧价/旧滑点发市价单有资金风险，与本仓金融安全纪律冲突。拒绝——改为解锁 + toast 让用户重新确认。
- **Privy 沿用 old 的哈希选择器 CSS（只 token 化 hex）**：能像素级对齐 old，但 `Button-sc-<hash>` 类选择器在 Privy 升级时静默失效。拒绝——优先用官方 `--privy-color-*` 变量 + `appearance.theme`，仅保留少量稳定选择器（`#email-input`/`.login-method-button`/`#privy-modal-content`）补余。

## 后果

- 买/卖按钮承担 onboarding 入口职责：未就绪态需上下文文案与 morph 形态，逻辑与 `walletState` 耦合（不再是单纯 `disabled`）。
- popover 与下单门复用同一套「Enable Trading」连签逻辑，须抽成共享 hook/service，避免两处各写一套。
- 删除 old 拷贝过来的大部分 `privy-overrides.css` 哈希选择器规则——这是**刻意删除**，后续不要因为「样式没了」而把哈希选择器加回来。
- Privy logo 随主题切换（dark/light 各一张），需补一张**浅底可用的 logo 资产**；`appearance.logo` 与 `theme` 一同从 useThemeStore 反响。
- i18n 本轮不接：下单面板 / CTA 维持硬编码中文（沿用现有 `TODO(i18n)` 标记），待 i18n 切片统一处理。
