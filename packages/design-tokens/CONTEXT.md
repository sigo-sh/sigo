# design-tokens

设计 token 的**唯一取值定义**（ADR-0184）。React-free、零运行时依赖、TS 源。不是 bounded context，没有领域不变量——两壳 + 工具链复用的横向包（ADR-0102 判据）。

壳**不直接 import 本包**：`tooling/design-system` 的生成器读它，产出入库的壳内产物（`pnpm tokens:generate`）：

| 产物 | 消费方 |
| --- | --- |
| `packages/uikit/src/styles/theme.css` | web（`apps/web` global.css 与 uikit storybook 经 `@import` 引入；手写的非 token CSS 在同目录 `base.css`） |
| `apps/mobile/src/platform/theme/palette.generated.ts` | mobile（`palette.ts` 读它，叠上运行期涨跌解析后供 `themeVars.ts` / `useThemeColors()`） |
| `apps/mobile/src/platform/theme/fontSize.generated.js` | mobile（`tailwind.config.js` 的 `theme.fontSize` 原样 require（整体覆写，不走 extend）；CommonJS 因为 tailwind 配置由 Node 直接加载） |
| `apps/mobile/src/platform/theme/borderRadius.generated.js` | mobile（`tailwind.config.js` 的 `theme.borderRadius` 原样 require，整体覆写；CommonJS 同上） |
| `apps/mobile/src/platform/theme/shape.generated.ts` | mobile（`ui/foundation/radius.ts` 的 `RAD` 与 `buttonSize.ts` 的三档按钮高，ADR-0203；`iosMetrics` = iOS 27 实测尺寸 `IOS_METRICS`，`src/ui` 同读，ADR-0228 决策 5） |
| `apps/mobile/src/platform/theme/motion.generated.ts` | mobile（`ui/foundation/motionTokens.ts` 按组件语义映射时长 / 缓动档，ADR-0246） |
| `packages/uikit/src/motion/tokens.generated.ts` | web（`@sigla/uikit/motion` 导出 `motionDuration` / `motionEasing` / `motionSpring`；`theme.css` 另有 `--duration-*` / `--ease-*`，ADR-0246） |
| `tooling/design-canvas/src/kit-metrics.generated.json` | Mobile kit 生成器 `gen_kit.py`（`IOS_METRICS` + 按钮三档高；canvas 上同值以 `--ios-*` / `--control-mobile-*` 提供） |
| Sigla Design System artifact 的 `project/tokens.json` | 设计系统 artifact（`pnpm --filter @sigla/design-system build`，不入库，见 `tooling/design-system/README.md`） |

`pnpm tokens:check`（CI gates job）：产物 ≠ 从源重新生成的结果即红。

## 三层

- **primitives**：dark 面阶梯（hue 285 偏紫近黑）（web 四级不透明面 / mobile 一条）、mobile light 面（Apple semantic background 原值）、两壳半透明控件填充（web 前景洗百分比 / mobile Apple 填充灰）、状态色、分类 ramp，以及拼 oklch / color-mix 的小工具。只给 semantic 用。
- **semantic**：`COLOR_TOKENS`，token 名 = web 的 shadcn 名；每个 token 四个 mode（`web-dark` / `web-light` / `mobile-dark` / `mobile-light`）必须写齐，类型 `Record<Mode, TokenValue>` 强制。
- **rules**：圆角（mobile 三类：fixed 具名档 `RADIUS` · capsule `capsuleRadius` · concentric `concentricRadius`，ADR-0203 决策 5；web 四档 `WEB_RADIUS` + 同心菜单行 + 旧浮层档别名，`webRadiusDeclarations()`，ADR-0223 决策 4）、控件高度刻度（mobile = iOS `controlSize` small / regular / large）、字号阶梯（两壳各一条 px 角色梯，同名角色语义一致不共值：web `WEB_TYPE_RAMP`（多一档 `body-lg`，产物换算 rem，ADR-0223 决策 1）、mobile `MOBILE_TYPE_RAMP`（ADR-0186））、web 布局 token `WEB_LAYOUT`（ADR-0223 决策 5）、z 刻度、按 mode 的阴影。动效 token 单独在 `src/motion.ts`（时长 / 缓动 / 弹簧，DTCG 形态，`motion.test.ts` 断言不过冲，ADR-0246）。

## 语言

| 词 | 含义 |
| --- | --- |
| **Mode** | platform × scheme。0118 的「mobile 亮一档」「light 档镜像」= 同名 token 在不同 mode 取不同值。 |
| **Absent** | 某壳**没有**这个槽（web 专属 shadcn / sidebar / 浮层槽之于 mobile；分享卡之于 mobile；TradingView chrome 的 light 档）。必须显式 `absent("理由")`，不能漏写 key——漏写是 tsc 错误。生成器不为 absent 产出声明。 |
| **FromTradeSettings** | 涨跌类槽（`long` / `short` / `*-fill`（mobile 档；web 档 ref `--long` / `--short`） / `*-wash` / `outcome-*`）。hex 归 `@sigla/trade-settings`（ADR-0139 决策 6；ADR-0366 起文字与填充两档同值），本包只声明取哪个口径；生成器取默认档 classic + cool 作兜底值。 |
| **作用域（scope）** | mobile 面类 token 的 `grouped` / `elevated` 覆写（ADR-0195）：base = plain 屏，grouped 屏换底色与卡片面，sheet 子树（elevated）dark 抬一档；优先级 elevated > grouped。生成器产出覆写表（App）与 `data-surface` / `data-level` 作用域块（canvas）。 |
| **runtime** | token 上的标记：运行期由 trade-settings 按配色偏好重写，产物里的值只是首屏兜底。 |
| **承载面 / contrastWaiver** | 见「对比度闸」。 |
| **两壳同名** | token 名即两壳的名字（ADR-0184 决策 2，SIGLA-1577）：web CSS 变量 `--<name>`、mobile className `bg-<name>` / `text-<name>`、mobile imperative 键 = 它的 camelCase（`muted-foreground` → `colors.mutedForeground`），生成器机械投影，无映射表。mobile 起源的扩展槽（`chip` / `text-3` …）web 两档也必须有值，取 web 梯子上的对应位置。 |
| **别名（web）** | shadcn 契约名 `secondary` / `muted` / `input-well` / `accent` / `overlay-row` / `nav-active` 在 web 两档是指向 `fill*` 的 `ref()`（ADR-0223 决策 2），usage 标 Deprecated；模式与模板迁完后删。旧类名 `text-2xs`（`WEB_TYPE_LEGACY`）与 `rounded-overlay` / `rounded-overlay-panel` 同理。 |

## 对比度闸（ADR-0184 决策 4）

全仓唯一一份颜色对比度断言：`@sigla/trade-settings` 的 `src/contrast.test.ts`（涨跌 hex 的拥有者；本包被 uikit 依赖，不能反向依赖 trade-settings，否则 turbo 成环，SIG-53），求值器经本包 `./testing` 门开给它。文字类 token 在 `semantic.ts` 里带 `contrast: [...]`：

- `on`：承载面（token 名，或 `{ tint, alpha, over }` 合成面，如 `bg-success/15` 叠 card）。某壳没有的面在该 mode 自动跳过，但每条声明至少要在一个 mode 下量到。
- `role`：`text` 4.5 · `large-text` / `icon` / `control-edge` / `disabled` 3；`min` 再加严（主文字 7）。`platform` 限定只在某壳量。
- `runtime` 槽（涨跌）在 trade-settings 里遍历三档 × 冷暖；`outcome-*` 恒取默认档。
- `contrastWaiver: { reason, min, modes? }`：有意或存量的不达标 pair，必须写理由与仍守的下限。waiver 覆盖的 pair 若已达标，闸红（过期要删）。

面阶梯的序关系（mobile：越高越亮、plain / grouped / elevated 作用域、K 线网格沉在 `fill-2` 之下；web：四级面越高越亮、别名指向 fill、`card-hover` ≈ `fill-3` 叠 card；两壳填充半透明且强弱有序）在 `src/ladder.test.ts`。web 字号 / 圆角 / 布局取值钉 ADR 表：`src/typeRamp.test.ts`、`src/webShape.test.ts`。求值器 `src/color.ts` 认 hex / rgba / oklch / `color-mix(in oklch, …)` / `var(--x)`，合成口径同浏览器。

## 用途说明（usage）

每个 token 都带英文 `usage`，原样进 artifact 的 tokens.json——用途随定义维护，不在 artifact 手改。颜色写在 `ColorToken.usage`、字号写在 `TypeStep.usage`；数值刻度（`RADIUS` / `WEB_RADIUS` / `WEB_LAYOUT` / `Z_INDEX` / `ELEVATION` / `CONTROL_HEIGHTS` / `SPACING_USAGE`）用并排的 `*_USAGE` 表，`satisfies` 强制每档都写。usage 只写用途：某 mode 缺值、运行期重解析、对比度豁免由生成器按元数据补注，别手写对比度数字（会过期）。

## 改值

改 `src/semantic.ts` / `src/rules.ts` → `pnpm tokens:generate` → 提交源 + 产物。
