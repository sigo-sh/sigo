---
status: accepted
date: 2026-11-19
supersedes: []
amends:
  - 0303-mobile-one-app-per-hl-network
superseded_by: []
amended_by: []
codified_in:
  - CONTEXT.md
  - packages/brand/CONTEXT.md
  - apps/mobile/appIdentity.ts
---

# 0342. 品牌标改为 Twin Candles（双烛「你睡，它盯」），只用黑白，3D 只做 App 图标

## Status

Accepted（2026-11-19 大佬在 logo 重设计会话里逐项拍板：方案 C「标准居中」、影线 0.2、3D 强度 70%、彩色版否决；落地在分支 `feat/brand-twin-candles`）。

## 背景

改名 Sigla（[0304-brand-rename-to-sigla](./0304-brand-rename-to-sigla.md)）后沿用的 Depth Bars 标（三条斜切胶囊、海港青三色阶）表达的是「盘口深度」，和产品定位 Personal Trading Agent（[0232-product-positioning-personal-trading-agent-chat-first](./0232-product-positioning-personal-trading-agent-chat-first.md)）对不上：标里没有「agent」，也没有「它替你做事」。

另有两处现状问题：

- web 锁版 `logo.svg` 的字标路径改名时没换掉，web 侧栏、落地页、加载动画、启动占位、OG 图、mobile 图标、desktop 图标、ops favicon 各存一份 logo 坐标，各改各的。
- 设计系统规则「logo 的三色阶只属于 logo」把品牌色绑在标上。

## 决定

1. **品牌标 = Twin Candles（双烛）**：两根 K 线蜡烛叠放。大的是用户，平顶半闭眼在休息；小的是用户的 agent，睁眼看向右边的行情。概念叫「你睡，它盯」。
2. **只用黑白**：标本身不带任何品牌色。挖空版随 `currentColor`，图标格版只用近黑 `#0b0b0c` 与米白 `#f3f3ef`。分享卡品牌位 `--share-card-brand` 也应改为米白（见「后果」）。界面里的海港青 `--info` 与本决定无关，照旧。
3. **构成规则**：笔画单位 U = 影线宽 5；主稿分隔缝 U/2；影线长 = 0.2 × 实体高，两根下影线末端落在同一条基线；圆角 = 0.36 × 实体宽；光学居中右移 1.5、上移 1。按尺寸分三档（L ≥48px / M 24–32px / S 16px），小档只做减法（去高光、加宽缝、S 档眼睛重画）。
4. **3D 只做 App 图标**：iOS / Android / desktop 图标用光泽搪胶 3D（强度 70%），其余所有出口（favicon、侧栏、落地页、OG 图、开屏、加载动画）用平面。
5. **单一源头 `packages/brand`**：几何、图层、SVG 出口与资产生成脚本只住这里；各端产物由脚本生成入库，web 组件与启动占位直接读它的图层数据，不再各写坐标。
6. **加载动画**：Depth Bars 水波换成「大的呼吸、小的眨眼」，只动 `scale`，不动透明度（启动占位的 FCP 约束不变）。启动占位先换；`@sigla/uikit` 的 `LogoLoading` 见「后果」。
7. **testnet App 不加角标**（修订 [0303-mobile-one-app-per-hl-network](./0303-mobile-one-app-per-hl-network.md) §1「主图标 + TESTNET 角标」）：Sigla 与 Sigla Testnet 共用同一套图标，靠 App 名区分；大佬判断自己点进去就能分清网络，角标不值得破坏图标。desktop 本来就只有一个图标，两端一致。

## 考虑过的选项

- **保留 Depth Bars，只修字标**：成本最低，但标与定位不符的问题还在。
- **单根蜡烛角色 / 圆形 / ∞ 眼 / 钥匙孔等十余个方向**：重设计会话里逐一画过，大佬否决；单根蜡烛缺少「你和你的 agent」的关系。
- **彩色版（紫 / 琥珀只给 agent 上色）**：画过，大佬判定不好看，否决。
- **全部用 3D**：3D 在 32px 以下会糊，favicon 与界面内标识用不了。
- **继续在各 app 里存 SVG 副本**：正是改名后锁版里仍残留旧品牌字形的原因。

## 后果

- 换标只需改 `packages/brand/src` 后重跑 `gen:assets` 与 mobile 的 `gen-icons.mjs`。
- 3D 图标目前是 SVG 光照滤镜经 Playwright 光栅化的，成品级质感（次表面、真实反射）要等设计师在 3D 软件里渲染后替换 `packages/brand/assets/png/icon-3d-*.png`。
- 设计系统 README（`design/` 只读镜像）里的 Logos 组与「logo 三色阶」规则要在 Design canvas 上同步改，再 `design-pull`；canvas 当前账号无访问权限，暂未改。
- uikit 部分暂缓：`LogoLoading` 仍是 Depth Bars，`SiglaMark` 暂住 `apps/web/src/platform/shell/`。改 uikit 会让设计系统组件包与 canvas 上的版本不一致（设计稿镜像闸红），要把组件包发到 canvas 再 `design-pull`。能进 canvas 时把 `SiglaMark` 挪进 uikit，并把 `LogoLoading` 换成同一动作。
- `--share-card-brand` 改米白暂缓：token 改动必须同时发到 canvas 的 `tokens.css` 再 pull 回镜像，否则 `tokens:check` 闸红（ADR-0184 Addendum）。能进 canvas 时与上一条一起做：改 `packages/design-tokens/src/semantic.ts` 与 mobile `fixedColors.ts` 的 `shareCard.brand`。
- Privy 登录页 logo 若在 Privy 后台配置，需人工换成新的 `logo-512.png`。
- mobile 与 desktop 图标要等下一次出包才生效。
