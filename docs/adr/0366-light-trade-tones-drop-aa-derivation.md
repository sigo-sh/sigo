---
status: accepted
date: 2026-11-21
supersedes: []
amends:
  - 0139-trade-color-preference-three-palettes-cool-warm-up-tone-single-hex-source
superseded_by: []
amended_by: []
codified_in:
  - packages/trade-settings/CONTEXT.md
  - packages/design-tokens/CONTEXT.md
  - tooling/design-system/artifact/README.md
---

# 0366. light 档涨跌色不再压暗：文字口径取配色档原值

## Status

Accepted（2026-11-21，大佬在配色 review 中拍板「light 时 `--long` / `--short` 也不要压暗」，其余取舍按 grilling 建议）。局部修订 [0139-trade-color-preference-three-palettes-cool-warm-up-tone-single-hex-source](./0139-trade-color-preference-three-palettes-cool-warm-up-tone-single-hex-source.md) 决策⑦。

## 背景

0139 决策⑦让 light 档文字口径由 `deriveReadableTone` 把配色档原值压到对 `#f2f2f7` 4.5:1。结果：同一个「跌」在浅色屏上出现两种红——大字最新价 `#d62144`，旁边 Sell 按钮 `#f6465d`。用户在行情页 review 时反复问「这里是不是没用 `--short`」，最终拍板：**品牌一致性优先，light 也取原值**。

实测原值对浅色面的对比度（WCAG，子代理按仓库 `contrastRatio` 计算）：

| 原值 | 对 `#f2f2f7` | 对 `#ffffff` | 对 `#f5f5f5` |
| --- | --- | --- | --- |
| `#2ebd85`（classic cool） | 2.155 | 2.404 | 2.205 |
| `#f6465d`（classic warm） | 3.161 | 3.528 | 3.236 |
| `#32D3D6`（brand cool） | 1.647 | 1.838 | 1.686 |
| `#F75B6D`（brand warm） | 2.821 | 3.147 | 2.887 |
| `#3B9EFF`（colorblind cool） | 2.502 | 2.792 | 2.561 |
| `#FFA53B`（colorblind warm） | 1.759 | 1.963 | 1.801 |

全部低于 AA 文字 4.5:1；大字号 3:1 也只有部分档位达标。

## 决定

1. **light 不再派生**：`resolveTextTones` 与 `resolveFillTones` 同值，两档同色；`--long` / `--short` 在 light 等于配色档原值。
2. **保留两槽、不合并**：`--long` / `--short`（文字/图标）与 `--long-fill` / `--short-fill`（实心填充）仍是两个语义槽，消费点按用途引用。当前两槽同值，未来任一口径要重新分叉时消费点无需迁移。
3. **范围**：两壳（web / mobile）× 三档配色（classic / brand / colorblind）× 两冷暖轴，全部取消压暗；dark 档本来取原值，不动；`--long-wash` / `--short-wash` 本来就取填充原值，不动。
4. **web 填充随文字口径变**：web 的 `--long-fill` / `--short-fill` 是 `ref("--long")` / `ref("--short")`，因此 web 浅色档的 Buy/Sell、药丸、图表填充也从压暗值变为原值，与 mobile 完全同源。
5. **对比度豁免扩大**：`on-fill` 白字对原值填充只有 1.84–3.53:1，豁免从「web-dark + mobile」扩到四个 mode；`long` / `short` 两道 AA 声明从 `packages/design-tokens` 移除，由契约测试改为断言「light 文字色 ≡ 原值」。
6. **删除死代码**：`packages/trade-settings/src/color-contrast/deriveReadableTone.ts`、`oklch.ts` 及其单测、包根导出全部删除（唯一调用方就是 light 派生）。首屏镜像 `apps/web/src/boot/themeBootstrap.ts` 的 12 组 light 值同步改为原值。
7. **文档**：涨跌口径的活文档（`packages/trade-settings/CONTEXT.md`、`packages/design-tokens/CONTEXT.md`、设计系统 artifact README）改写为「两口径同值、语义仍分槽」；设计 canvas / `design/` 镜像本轮不动（ADR-0359 已移出 CI）。

## 考虑过的选项

- **保留 AA 派生（现状）**：文字与按钮永远是两种红/绿；用户已明确否决。
- **只让大字号不压暗，正文继续压暗**：同一个 token 随字号变色，消费方无法只靠 token 判断，测试和解释成本都更高。
- **只改 mobile / 只改 classic**：同一 token 两壳或两档不同色，违背 ADR-0184 单源；colorblind 档会在其它屏继续出现双色。
- **web 保留压暗填充、只放开文字**：需要给 web 另立一套 fill 值，重新制造 0139 之前就消灭过的孪生。

## 后果

- **已知代价**：light 档小字号涨跌文字不达 WCAG AA（实测上表），大字号也不保证 3:1；这是显式的「品牌一致 > 可读性」取舍，用户已拍板。
- 浅色档的涨跌文字、盘口价格、PnL、图表价格线在视觉上明显变亮；web 浅色按钮/药丸同步变亮。
- 对比度闸不再为 `long` / `short` 提供 AA 保护；`on-fill` 的豁免成为四档统一现状。未来若要恢复 AA，需要重新引入派生并同时接受「文字与按钮不同色」。
- 设计稿未同步（用户要求先不改）；canvas / `design/` 镜像中的浅色涨跌文字仍是旧值，不得再把它当判官（ADR-0359）。
