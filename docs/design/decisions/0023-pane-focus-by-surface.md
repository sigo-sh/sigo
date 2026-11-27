---
id: 0023
title: 焦点靠表面和阴影，不靠描边；非焦点内容不降不透明度
group: 窗格卡片（2026-11-27 定）
date: 2026-11-27
---

# 0023 焦点靠表面和阴影，不靠描边；非焦点内容不降不透明度

## 背景

Sigo 定位为 ADE，每个窗格是一个 agent 会话对象（2026-11-27 定）。所以 Desktop / Web 的窗格从 1px 细线网格改成卡片。画板是 [MainCards](../MainCards.dc.html)（深色，焦点在等你处理的卡片上）和 [MainCardsLight](../MainCardsLight.dc.html)（浅色，焦点在 zsh 卡片上）。原来的细线网格画板 Main 已删除。

## 决定

**焦点靠表面和阴影，不靠描边**：焦点卡片用更亮的 `card` 表面加 `lift` 阴影，浮在其他卡片上方；非焦点卡片用 `card-dim` 表面加 `rest`（只有一圈中性细线，没有投影）。不用靛蓝描边，也不给标题栏加底色，靛蓝只留给交互控件。非焦点卡片**内容不降低不透明度**，这样同时看多个 agent 时也看得清。

深色下投影看不太出来，越接近黑色、同样的明度差也越难分辨，所以深色的明度阶梯步长要比浅色大：`ground #0A0A0C` → `card-dim #16161B` → `card #1D1D23`（画板 `elevation` 属性的 medium 档；subtle、strong 两档留作对比），`lift` 另加一条顶部内高光。深色 `fg3` 提到 `#8B8B95`，保证在 `card` 上仍有 4.5:1 的对比度。键盘在窗格间切换时，再额外显示一次短暂的 `:focus-visible` 焦点环。

## 理由

多个 agent 并看时非焦点内容必须可读；靛蓝只留给交互控件。深色下阶梯步长要更大，是因为投影在深色里看不出来。

## 被替代的旧决定

替代原来的「靛蓝内描边 + 非焦点窗格内容降到 60% 不透明度」。大佬 2026-11-27 改：描边高亮多余。

## 对应检查规则

oxlint 规则 `sigo/no-dim-unfocused-pane`（SIGO-147），实现在 `tooling/design-decision-rules.mjs`，在 `.oxlintrc.json` 设为 `error`，随 `pnpm check` 的 lint 运行；坏输入与豁免的单测在 `tooling/tests/design-decision-rules.test.mjs`。检查「非焦点卡片内容不降不透明度」：按焦点条件（`focused`、`isFocused` 等）施加 `opacity-*` 类或 `opacity` 样式，以及 `data-[focused=…]:opacity-*` 这类焦点变体报错；`disabled:`、hover、`focus-visible:` 交互态不在范围。范围是 web / mobile / desktop 渲染层源码（含组件库 `ui/`），除测试和生成产物。
