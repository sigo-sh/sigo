# Berth 通用组件迁移清单（SIGO-13）

源仓库：`/Users/leen/repos/github/berth`
源提交：`818b2e903ff94726182b143463e26e44b62ee5e1`（2026-11-23）
盘点日期：2026-11-24（SIGO-22 最终核对）
本清单由 SIGO-14 建立，子票逐项实现；SIGO-22 已按源文件重新核对并给出最终结果。核对脚本：

```sh
BERTH_SOURCE=/Users/leen/repos/github/berth pnpm audit:design
# 或 pnpm audit:design --source /Users/leen/repos/github/berth
```

脚本遍历源仓库 web `packages/uikit/src/{ui,patterns,chart,motion,hooks,lib}`、
`packages/widgets/src` 与 mobile `apps/mobile/src/ui/{foundation,primitives,patterns,infra,trading}`
的生产文件，逐项要求 Sigo 有实现与公开导出，或在脚本的排除表中登记理由。
源提交、计数和本轮发现见文末「SIGO-22 完整性审计」。审计只核对存在性与导出，
不证明行为或视觉一致；行为证据和平台缺口分别见「已迁入控件的公开行为证据」与
各轮验证记录。

## 结果图例

| 结果             | 含义                                            |
| ---------------- | ----------------------------------------------- |
| `已迁入`         | 已进入 Sigo，且现有界面实际使用                 |
| `已迁入（接口）` | 已进入 Sigo，通过公开接口测试；暂无产品界面消费 |
| `排除`           | 不迁入，原因见「排除项与理由」或该行说明        |

历史子票的验证记录保留在文末；结果列不再保留「待某票」占位。成熟度取自源仓库状态：`stable` = 正常维护；`legacy` = 源注释明确为旧版式；`experimental` = 平台新能力或实验接口；`app-specific` = 与 Berth 应用装配绑定。源仓库没有标 `@deprecated` 的通用组件。

## 迁移落点

- 设计基础：`packages/design-tokens`（React-free）。
- web 组件：`apps/web/src/ui`（Web 客户端壳），公开入口 `apps/web/src/ui/index.ts`。
- mobile 组件：`apps/mobile/src/ui`（Mobile 客户端壳），公开入口 `apps/mobile/src/ui/index.ts`。

`packages/` 在 Sigo 禁止 React；因此 web / mobile 组件库各自留在客户端壳内，跨端只共享 React-free 的 token 与类型契约。

## web 组件

来源：`berth/packages/uikit/src`。下表按源文件逐项列出生产组件；`*.card.tsx` 是 Storybook / Gallery 展示卡，不是组件，统一排除。

| 组件                   | 层  | 成熟度       | 归属     | 依赖 / 平台差异                       | 结果                                                                                                                            |
| ---------------------- | --- | ------------ | -------- | ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| accordion              | ui  | stable       | 通用     | Radix                                 | 已迁入                                                                                                                          |
| alert                  | ui  | stable       | 通用     | CVA                                   | 已迁入                                                                                                                          |
| alert-dialog           | ui  | stable       | 通用     | Radix                                 | 已迁入                                                                                                                          |
| aspect-ratio           | ui  | stable       | 通用     | Radix                                 | 已迁入（接口）                                                                                                                  |
| asset-avatar           | ui  | stable       | 业务     | 资产符号与涨跌配色                    | 排除                                                                                                                            |
| auto-height            | ui  | stable       | 通用     | React 测量                            | 已迁入（接口）                                                                                                                  |
| avatar                 | ui  | stable       | 通用     | Radix                                 | 已迁入（接口）                                                                                                                  |
| badge                  | ui  | stable       | 通用     | CVA                                   | 已迁入                                                                                                                          |
| breadcrumb             | ui  | stable       | 通用     | Radix Slot                            | 已迁入                                                                                                                          |
| button                 | ui  | stable       | 通用     | CVA、token 词表                       | 已迁入；SIGO-86 加 web 专用 `accent` 变体；决策 0055 默认胶囊形（`radius="control"` 留小方角）                                  |
| button-group           | ui  | stable       | 通用     | CVA、Slot                             | 已迁入                                                                                                                          |
| buy-sell-button        | ui  | stable       | 业务     | 涨跌色与交易动作                      | 排除                                                                                                                            |
| calendar               | ui  | stable       | 通用     | react-day-picker                      | 已迁入                                                                                                                          |
| card                   | ui  | stable       | 通用     | Radix Slot（`asChild`）               | 已迁入                                                                                                                          |
| carousel               | ui  | stable       | 通用     | embla-carousel                        | 已迁入（接口）                                                                                                                  |
| chart                  | ui  | stable       | 通用     | recharts 容器                         | 已移除（SIGO-91）：图表件无壳层消费者                                                                                           |
| checkbox               | ui  | stable       | 通用     | Radix                                 | 已迁入                                                                                                                          |
| collapsible            | ui  | stable       | 通用     | Radix                                 | 已迁入                                                                                                                          |
| command                | ui  | stable       | 通用     | cmdk、Dialog                          | 已迁入                                                                                                                          |
| context-menu           | ui  | stable       | 通用     | Radix                                 | 已迁入                                                                                                                          |
| date-picker            | ui  | stable       | 通用     | Calendar + Radix Popover（内置）      | 已迁入；含完整 Popover 公开 API                                                                                                 |
| dialog                 | ui  | stable       | 通用     | Radix                                 | 已迁入                                                                                                                          |
| direction              | ui  | app-specific | 应用装配 | Radix DirectionProvider               | 已迁入（接口）；通用 `DirectionProvider` / `useDirection`，暂无 RTL 消费面                                                      |
| drawer                 | ui  | stable       | 通用     | vaul                                  | 已迁入                                                                                                                          |
| dropdown-menu          | ui  | stable       | 通用     | Radix                                 | 已迁入                                                                                                                          |
| empty                  | ui  | stable       | 通用     | 纯展示                                | 已迁入（接口）                                                                                                                  |
| field                  | ui  | stable       | 通用     | 表单组合件                            | 已迁入                                                                                                                          |
| flat                   | ui  | legacy       | 通用     | 旧版扁平静排封装                      | 已迁入；除买卖按钮外的全部封装，见 `flat.test.tsx`                                                                              |
| form                   | ui  | stable       | 通用     | react-hook-form                       | 已迁入                                                                                                                          |
| hold-button            | ui  | stable       | 业务耦合 | 依赖 `@sigla/trade-settings` 长按确认 | 排除；通用长按交互已在 mobile 重写                                                                                              |
| hover-card             | ui  | stable       | 通用     | Radix                                 | 已迁入                                                                                                                          |
| icon                   | ui  | stable       | 通用     | lucide                                | 已迁入（接口）                                                                                                                  |
| input                  | ui  | stable       | 通用     | CVA、输入井 token                     | 已迁入                                                                                                                          |
| input-group            | ui  | stable       | 通用     | 输入组合件                            | 已迁入                                                                                                                          |
| input-otp              | ui  | stable       | 通用     | input-otp                             | 已迁入                                                                                                                          |
| item                   | ui  | stable       | 通用     | 纯展示                                | 已迁入（接口）                                                                                                                  |
| kbd                    | ui  | stable       | 通用     | 纯展示                                | 已迁入                                                                                                                          |
| label                  | ui  | stable       | 通用     | Radix                                 | 已迁入                                                                                                                          |
| locale-provider        | ui  | app-specific | 应用装配 | i18n 文案注入                         | 排除                                                                                                                            |
| logo-loading           | ui  | app-specific | 品牌     | Sigla Depth Bars 动画                 | 排除；Sigo 需要自己的品牌加载件                                                                                                 |
| menubar                | ui  | stable       | 通用     | Radix                                 | 已迁入                                                                                                                          |
| native-select          | ui  | stable       | 通用     | 原生 select 封装                      | 已迁入；替换工作台的原生选择器                                                                                                  |
| navigation-menu        | ui  | stable       | 通用     | Radix                                 | 已迁入                                                                                                                          |
| number-field           | ui  | stable       | 通用     | 数字输入、步进                        | 已迁入；labelTooltip 暂用 title                                                                                                 |
| pagination             | ui  | stable       | 通用     | 导航组合件                            | 已迁入                                                                                                                          |
| pane-card              | ui  | stable       | 通用     | 卡片表面、`elevation-*` 槽            | 已迁入（SIGO-86）；SIGO-140 按卡片方案重做并改名                                                                                |
| popover                | ui  | stable       | 通用     | Radix                                 | 已迁入                                                                                                                          |
| portal-container       | ui  | stable       | 通用     | 浮层挂载点                            | 已迁入                                                                                                                          |
| progress               | ui  | stable       | 通用     | Radix                                 | 已迁入（接口，修正 aria-valuenow）                                                                                              |
| radio-group            | ui  | stable       | 通用     | Radix                                 | 已迁入                                                                                                                          |
| resizable              | ui  | stable       | 通用     | react-resizable-panels                | 已迁入（接口）                                                                                                                  |
| scroll-area            | ui  | stable       | 通用     | Radix                                 | 已迁入（接口）                                                                                                                  |
| segmented-toggle-group | ui  | stable       | 通用     | 分段选择                              | 已迁入；决策 0055 改浅底胶囊 + 白滑块                                                                                           |
| select                 | ui  | stable       | 通用     | Radix                                 | 已迁入；移动端 sheet 变体未在 Sigo web 迁入                                                                                     |
| separator              | ui  | stable       | 通用     | Radix                                 | 已迁入                                                                                                                          |
| sheet                  | ui  | stable       | 通用     | Radix Dialog                          | 已迁入                                                                                                                          |
| side-badge             | ui  | business     | 业务     | BUY / SELL / LONG / SHORT             | 排除                                                                                                                            |
| sidebar                | ui  | stable       | 通用     | 导航组合件                            | 已迁入；SIGO-86 改用 `fill-selected` / `fill-hover` 槽；决策 0055 加 floating 浮起面板、`size="two-line"` 与 `SidebarMenuLines` |
| space-tile             | ui  | stable       | 通用     | `tile-1..4` 槽                        | 已迁入（SIGO-86）；工作台侧栏 Spaces                                                                                            |
| split-sidebar          | ui  | stable       | 通用     | Radix Collapsible                     | 已迁入（SIGO-86）；工作台侧栏 Inbox / Spaces                                                                                    |
| status-badge           | ui  | stable       | 通用     | `status-*` 槽                         | 已迁入（SIGO-86）；侧栏 Inbox 状态图形与分组名                                                                                  |
| skeleton               | ui  | stable       | 通用     | 纯展示                                | 已迁入                                                                                                                          |
| slider                 | ui  | stable       | 通用     | Radix                                 | 已迁入                                                                                                                          |
| sonner                 | ui  | stable       | 通用     | sonner                                | 已迁入                                                                                                                          |
| spinner                | ui  | stable       | 通用     | lucide `Loader2Icon`                  | 已迁入                                                                                                                          |
| submit-toast           | ui  | stable       | 通用     | sonner 生命周期原语                   | 已迁入                                                                                                                          |
| switch                 | ui  | stable       | 通用     | Radix                                 | 已迁入                                                                                                                          |
| tabs                   | ui  | stable       | 通用     | Radix                                 | 已迁入                                                                                                                          |
| textarea               | ui  | stable       | 通用     | 输入井 token                          | 已迁入                                                                                                                          |
| toggle                 | ui  | stable       | 通用     | Radix                                 | 已迁入                                                                                                                          |
| toggle-group           | ui  | stable       | 通用     | Radix                                 | 已迁入                                                                                                                          |
| tooltip                | ui  | stable       | 通用     | Radix                                 | 已迁入                                                                                                                          |
| unread-title           | ui  | stable       | 通用     | 纯展示                                | 已迁入（SIGO-86）；侧栏 Inbox 标题                                                                                              |

### web patterns

| 组件        | 层       | 成熟度 | 归属   | 依赖                   | 结果                                 |
| ----------- | -------- | ------ | ------ | ---------------------- | ------------------------------------ |
| data-table  | patterns | stable | 通用   | TanStack Virtual、排序 | 已迁入                               |
| empty-state | patterns | stable | 通用   | 纯展示                 | 已迁入                               |
| filter-bar  | patterns | stable | 通用   | 表单控件               | 已迁入（接口）                       |
| list-row    | patterns | stable | 通用   | 纯展示                 | 已迁入                               |
| page-header | patterns | stable | 通用   | 纯展示                 | 已迁入                               |
| panel       | patterns | stable | 通用   | Card                   | 已迁入                               |
| settings    | patterns | stable | 通用   | 表单控件               | 已迁入（接口）；SIGO-86 加主题单选卡 |
| stat-tile   | patterns | stable | 通用   | 纯展示                 | 移除（SIGO-91）：无壳层消费者        |
| templates   | patterns | stable | 展示卡 | Storybook 组合示例     | 排除（非组件）                       |

### web chart / motion / hooks / lib

| 项                               | 层     | 成熟度 | 归属 | 依赖                     | 结果                                              |
| -------------------------------- | ------ | ------ | ---- | ------------------------ | ------------------------------------------------- |
| area-chart                       | chart  | stable | 通用 | recharts                 | 移除（SIGO-91）：无壳层消费者                     |
| bar-chart                        | chart  | stable | 通用 | recharts                 | 移除（SIGO-91）：无壳层消费者                     |
| composed-chart                   | chart  | stable | 通用 | recharts                 | 移除（SIGO-91）：无壳层消费者                     |
| line-chart                       | chart  | stable | 通用 | recharts                 | 移除（SIGO-91）：无壳层消费者                     |
| ring-chart                       | chart  | stable | 通用 | 纯 SVG                   | 移除（SIGO-91）：无壳层消费者                     |
| trend-chart                      | chart  | stable | 通用 | 纯 SVG                   | 移除（SIGO-91）：无壳层消费者                     |
| chart theme                      | chart  | stable | 通用 | token                    | 移除（SIGO-91）：无壳层消费者                     |
| motion                           | motion | stable | 通用 | `motion` 包、token       | 已迁入（接口，独立入口）                          |
| use-close-dialog-on-route-change | hooks  | stable | 通用 | router                   | 已迁入                                            |
| use-draggable                    | hooks  | stable | 通用 | pointer                  | 已迁入（接口）                                    |
| use-is-compact-viewport          | hooks  | stable | 通用 | matchMedia               | 已迁入（接口）                                    |
| use-media-query                  | hooks  | stable | 通用 | matchMedia               | 已迁入（接口）                                    |
| use-mobile                       | hooks  | stable | 通用 | matchMedia               | 已迁入（接口）                                    |
| use-resizable-height             | hooks  | stable | 通用 | pointer                  | 已迁入（接口）                                    |
| use-resizable-width              | hooks  | stable | 通用 | pointer                  | 已迁入（接口）                                    |
| csv                              | lib    | stable | 通用 | 浏览器 Blob（无 kernel） | 已迁入（接口）                                    |
| field-shell                      | lib    | stable | 通用 | CVA、输入井 token        | 已迁入；`fieldShellVariants` 等从公开入口导出     |
| number-input                     | lib    | stable | 通用 | 纯函数                   | 已迁入；清洗 / 插入闸 / diff 纯函数从公开入口导出 |
| overlay-shell                    | lib    | stable | 通用 | 浮层                     | 已迁入                                            |
| toast-layer                      | lib    | stable | 通用 | sonner                   | 已迁入                                            |
| utils（`cn`）                    | lib    | stable | 通用 | clsx、tailwind-merge     | 已迁入；`cn` 从公开入口导出                       |

### web widgets

来源：`berth/packages/widgets/src`。审计逐文件列出，聊天与交易组件按应用 / 业务边界排除。

| 组件                                                    | 成熟度 | 归属     | 依赖                                       | 结果                                                 |
| ------------------------------------------------------- | ------ | -------- | ------------------------------------------ | ---------------------------------------------------- |
| ratio-slider                                            | stable | 通用     | 适配 uikit `Slider` / token                | 已迁入（接口）；`RatioSlider` 只回传 0–100           |
| chat（Bubble / ChatSurface / MessageRow / Composer 等） | stable | 应用装配 | Berth `@sigla/chat-kernel` AST、web 会话壳 | 排除；Sigo web 无聊天消费面，mobile 等价通用件已迁入 |
| buy-sell-toggle                                         | stable | 交易业务 | 买卖方向与涨跌色                           | 排除                                                 |
| order-book                                              | stable | 交易业务 | 盘口 / 成交深度                            | 排除                                                 |
| tradingview                                             | stable | 交易业务 | TradingView 集成                           | 排除                                                 |
| MarketStatCell                                          | stable | 交易业务 | 行情统计单元格                             | 排除                                                 |

### web 未迁移样式与资源

| 项                         | 说明                      | 结果                                   |
| -------------------------- | ------------------------- | -------------------------------------- |
| `styles/theme.css`         | token 生成产物            | 已由 `packages/design-tokens` 重新生成 |
| `styles/base.css`          | autofill 与品牌 keyframes | autofill 已迁入；品牌 keyframes 排除   |
| Storybook / Gallery 展示卡 | `*.card.tsx`、`stories/`  | 排除（开发展示，不是产品组件）         |

## mobile 组件

来源：`berth/apps/mobile/src/ui`。Berth 的单一公开入口是 `ui/index.ts`；下表按入口和层列出，未在入口导出的实现细节随组件一起迁移。

### foundation

| 项                  | 成熟度       | 归属     | 依赖 / 平台差异              | 结果                                                                  |
| ------------------- | ------------ | -------- | ---------------------------- | --------------------------------------------------------------------- |
| hitTarget           | stable       | 通用     | 命中区，iOS/Android 共用     | 已迁入                                                                |
| radius              | stable       | 通用     | 圆角，iOS/Android 共用       | 已迁入                                                                |
| motionTokens        | stable       | 通用     | 动效 token，iOS/Android 共用 | 已迁入                                                                |
| buttonSize          | stable       | 通用     | 按钮三档高，iOS/Android 共用 | 已迁入（`BUTTON_SIZE_HEIGHT`）                                        |
| toneClass           | stable       | 通用     | 文字 tone，iOS/Android 共用  | 已迁入（去掉涨跌词）                                                  |
| surfaceFade（内部） | stable       | 通用     | RN experimental gradient     | 已迁入（接口）                                                        |
| fixedColors         | stable       | 业务色板 | 奖牌 / 网络 / 币种 / 预测    | 排除；Sigo 无对应业务                                                 |
| liquidGlass         | experimental | 平台适配 | iOS 26+ Liquid Glass         | 已迁入（接口）；Android / 旧 iOS 退化实色                             |
| iconName            | experimental | 平台适配 | SF Symbols 映射              | 已迁入（`ICON_SF_SYMBOLS` 与 `IconName` 均公开；Android 用 Ionicons） |
| gallery-kit         | stable       | 开发工具 | 组件 Gallery                 | 排除（开发工具，不进产品）                                            |
| gallery             | stable       | 开发工具 | Gallery 页面                 | 排除（开发工具，不进产品）                                            |
| testing             | stable       | 开发工具 | 测试替身                     | 排除（开发工具，不进产品）                                            |

### primitives

| 组件                                                                                                                  | 成熟度       | 归属     | 依赖 / 平台差异                                    | 结果                                                                                     |
| --------------------------------------------------------------------------------------------------------------------- | ------------ | -------- | -------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| Button                                                                                                                | stable       | 通用     | NativeWind                                         | 已迁入                                                                                   |
| Card                                                                                                                  | stable       | 通用     | NativeWind                                         | 已迁入                                                                                   |
| Icon                                                                                                                  | stable       | 通用     | iOS SF Symbols / Android Ionicons                  | 已迁入                                                                                   |
| Spinner                                                                                                               | stable       | 通用     | RN ActivityIndicator                               | 已迁入                                                                                   |
| Tag                                                                                                                   | stable       | 通用     | 纯展示                                             | 已迁入                                                                                   |
| Divider                                                                                                               | stable       | 通用     | 纯展示                                             | 已迁入                                                                                   |
| Skeleton                                                                                                              | stable       | 通用     | Reanimated 4                                       | 已迁入                                                                                   |
| SkeletonBlocks                                                                                                        | stable       | 通用     | Reanimated 4                                       | 已迁入                                                                                   |
| skeletonSlotKeys                                                                                                      | stable       | 通用     | 骨架槽位 key 纯函数                                | 已迁入                                                                                   |
| Input                                                                                                                 | stable       | 通用     | 输入法 / 键盘                                      | 已迁入                                                                                   |
| Checkbox                                                                                                              | stable       | 通用     | 纯视觉                                             | 已迁入（接口）                                                                           |
| Chip                                                                                                                  | stable       | 通用     | 纯展示                                             | 已迁入（接口）                                                                           |
| DropButton                                                                                                            | stable       | 通用     | 下拉触发                                           | 已迁入（接口）                                                                           |
| FieldError                                                                                                            | stable       | 通用     | 错误文案                                           | 已迁入                                                                                   |
| PercentSlider                                                                                                         | stable       | 通用     | 手势                                               | 移除（SIGO-91）：无壳层消费者                                                            |
| Segmented                                                                                                             | stable       | 通用     | iOS 原生分段 / Android JS 退化                     | 已迁入（接口；两端同一 JS 自绘件）                                                       |
| TimePicker                                                                                                            | stable       | 通用     | iOS / Android 原生日期控件                         | 已迁入（接口；datetimepicker 9.2.1）                                                     |
| Toggle                                                                                                                | stable       | 通用     | iOS SwiftUI / Android JS                           | 已迁入（接口；两端同一 JS 自绘件）                                                       |
| LineTabs                                                                                                              | stable       | 通用     | 横向手势 / Reanimated                              | 已迁入（接口）                                                                           |
| PillTabs                                                                                                              | stable       | 通用     | 横向滚动                                           | 已迁入（接口）                                                                           |
| useLineTabsIndicator                                                                                                  | stable       | 通用     | 横向手势 / Reanimated                              | 已迁入（接口）                                                                           |
| IconButton                                                                                                            | stable       | 通用     | Pressable                                          | 已迁入（接口）                                                                           |
| GlassIconButton                                                                                                       | experimental | 通用     | iOS 26+ Liquid Glass；Android 实底圆退化           | 已迁入（接口）                                                                           |
| HeaderCapsuleButton                                                                                                   | experimental | 通用     | iOS 26+ Liquid Glass；Android 无底 Pressable       | 已迁入（接口）                                                                           |
| GlassBackdrop                                                                                                         | experimental | 通用     | iOS 26+ Liquid Glass；Android `surface-float` 实色 | 已迁入（接口）                                                                           |
| Inset                                                                                                                 | stable       | 通用     | 布局                                               | 已迁入                                                                                   |
| Row                                                                                                                   | stable       | 通用     | 纯展示                                             | 已迁入                                                                                   |
| SectionTitle                                                                                                          | stable       | 通用     | 纯展示                                             | 已迁入                                                                                   |
| GridCell                                                                                                              | stable       | 通用     | 纯展示                                             | 已迁入（接口）                                                                           |
| Stat                                                                                                                  | stable       | 通用展示 | 只认 props                                         | 移除（SIGO-91）：无壳层消费者                                                            |
| IconHero                                                                                                              | stable       | 通用     | 纯展示                                             | 已迁入（接口）                                                                           |
| KeyedFadeIn                                                                                                           | stable       | 通用     | Reanimated entering                                | 已迁入（接口）                                                                           |
| AreaCurve                                                                                                             | stable       | 通用     | SVG / 手势                                         | 移除（SIGO-91）：无壳层消费者                                                            |
| Sparkline                                                                                                             | stable       | 通用     | SVG / 手势                                         | 移除（SIGO-91）：无壳层消费者                                                            |
| ChartScrubLayer                                                                                                       | stable       | 通用     | 手势图层                                           | 移除（SIGO-91）：无壳层消费者                                                            |
| useChartScrubGesture                                                                                                  | stable       | 通用     | 手势图层                                           | 移除（SIGO-91）：无壳层消费者                                                            |
| ScrubCrosshair                                                                                                        | stable       | 通用     | 图表读数                                           | 移除（SIGO-91）：无壳层消费者                                                            |
| ScrubDot                                                                                                              | stable       | 通用     | 图表读数                                           | 移除（SIGO-91）：无壳层消费者                                                            |
| ScrubReadout                                                                                                          | stable       | 通用     | 图表读数                                           | 移除（SIGO-91）：无壳层消费者                                                            |
| ScrubTimestamp                                                                                                        | stable       | 通用     | 图表读数                                           | 移除（SIGO-91）：无壳层消费者                                                            |
| chartScrubMath（NO_HIT / hitTestPlotX / nearestPointIndexByX / scrubValueAt / stackReadoutY / stackReadoutYByAnchor） | stable       | 通用     | 图表命中纯函数                                     | 移除（SIGO-91）：无壳层消费者                                                            |
| CardButton                                                                                                            | stable       | 通用     | Pressable                                          | 已迁入（接口）                                                                           |
| CopyableAddress                                                                                                       | stable       | 通用     | 剪贴板；本地 EIP-55                                | 移除（SIGO-91）：无壳层消费者                                                            |
| Blockie                                                                                                               | stable       | 通用     | 地址可视化                                         | 移除（SIGO-91）：无壳层消费者                                                            |
| QrCard                                                                                                                | stable       | 通用     | react-native-qrcode-styled                         | 已迁入（接口）                                                                           |
| ListEmpty（原 MarketListEmpty）                                                                                       | stable       | 通用     | 空态                                               | 已迁入（改名去行情语义）                                                                 |
| SortControl                                                                                                           | stable       | 通用     | 列表排序                                           | 已迁入（接口）                                                                           |
| SortHeader                                                                                                            | stable       | 通用     | 列表排序                                           | 已迁入（接口）                                                                           |
| SortDirection                                                                                                         | stable       | 通用     | 列表排序类型                                       | 已迁入（接口）                                                                           |
| NavIcons / TradeIcon                                                                                                  | app-specific | 应用导航 | Berth 交易导航图标                                 | 排除；Sigo 用自己的导航图标                                                              |
| chart 原生依赖                                                                                                        | n/a          | 通用     | react-native-svg                                   | 随图表件移除（SIGO-91）；`react-native-svg` 仍是 `react-native-qrcode-styled` 的原生依赖 |

### patterns

| 组件                                | 成熟度       | 归属                           | 依赖 / 平台差异                                                        | 结果                                                 |
| ----------------------------------- | ------------ | ------------------------------ | ---------------------------------------------------------------------- | ---------------------------------------------------- |
| Field                               | stable       | 通用                           | 输入法、键盘避让                                                       | 已迁入                                               |
| SearchField                         | stable       | 通用                           | 输入法、键盘避让                                                       | 已迁入（接口）                                       |
| TextareaField                       | stable       | 通用                           | 输入法、键盘避让                                                       | 已迁入（接口）                                       |
| HoldButton                          | stable       | 通用交互                       | 长按确认；本地计时，去 Berth trade-settings                            | 已迁入（接口）                                       |
| ActionMenu                          | stable       | 通用                           | iOS SwiftUI Menu / Android ChoiceSheet 退化                            | 已迁入（接口）                                       |
| Menu                                | stable       | 通用                           | iOS SwiftUI Menu / Android ChoiceSheet 退化                            | 已迁入（接口；设置行菜单）                           |
| ContextMenu                         | stable       | 通用                           | iOS SwiftUI ContextMenu / Android 长按 ChoiceSheet                     | 已迁入（接口）                                       |
| ChoiceSheet                         | stable       | 通用                           | 单选 / 动作列表 sheet                                                  | 已迁入（接口；Menu / ActionMenu / ContextMenu 复用） |
| InfoSheet                           | stable       | 通用                           | TrueSheet                                                              | 已迁入（接口）                                       |
| SheetHeader                         | stable       | 通用                           | TrueSheet header 槽                                                    | 已迁入（接口）                                       |
| BackButton / Header                 | experimental | 通用                           | iOS 原生导航；Sigo 无导航栈，两端 in-page JS                           | 已迁入（Header 用于应用页头）                        |
| BottomActionBar                     | stable       | 通用                           | 安全区                                                                 | 已迁入（接口）                                       |
| Callout                             | stable       | 通用                           | 纯展示                                                                 | 已迁入（接入 / 终端错误提示）                        |
| StatePanel                          | stable       | 通用                           | 状态                                                                   | 已迁入（接口）                                       |
| ErrorCard                           | stable       | 通用                           | 状态                                                                   | 已迁入（接口）                                       |
| DegradedNotice                      | stable       | 通用                           | 状态                                                                   | 已迁入（接口）                                       |
| RetryRow                            | stable       | 通用                           | 状态                                                                   | 已迁入（待处理事项重试）                             |
| LoadingPanel                        | stable       | 通用                           | 状态                                                                   | 已迁入（待处理事项加载）                             |
| EmptyState                          | stable       | 通用                           | 状态                                                                   | 已迁入（待处理事项空态）                             |
| SkeletonList                        | stable       | 通用                           | 状态                                                                   | 已迁入（待处理事项骨架）                             |
| LoadMoreButton                      | stable       | 通用                           | 列表                                                                   | 已迁入（接口）                                       |
| SettingsGroup                       | stable       | 通用                           | 布局                                                                   | 已迁入（接口）                                       |
| SettingsRow                         | stable       | 通用                           | 布局 / Menu                                                            | 已迁入（接口）                                       |
| SwipeTabs                           | stable       | 通用                           | pager-view                                                             | 已迁入（接口）                                       |
| Bubble                              | stable       | 通用但暂无消费面               | Sigo 无会话界面                                                        | 已迁入（接口）                                       |
| CardSlot / ChatCardRegistryProvider | stable       | 通用但暂无消费面               | 壳按 kind 注册卡片渲染器；缺省不画                                     | 已迁入（接口）                                       |
| ChatSurface                         | stable       | 通用但暂无消费面               | Sigo 无会话界面                                                        | 已迁入（接口）                                       |
| ChatComposer                        | stable       | 已消费（终端输入栏，SIGO-206） | 手机终端输入栏已消费（SIGO-206），ChatThread 尚未上线；无 Liquid Glass | 已迁入（IOSTerminal 输入栏）                         |
| DateDivider                         | stable       | 通用但暂无消费面               | Sigo 无会话界面；本地日期文案                                          | 已迁入（接口）                                       |
| TriggerPicker                       | stable       | 通用但暂无消费面               | Sigo 无会话界面                                                        | 已迁入（接口）                                       |
| MessageActions                      | stable       | 通用但暂无消费面               | Sigo 无会话界面；不依赖 SheetHeader / Input                            | 已迁入（接口）                                       |
| MessageRow                          | stable       | 通用但暂无消费面               | Sigo 无会话界面；本地中文状态文案                                      | 已迁入（接口）                                       |
| ReactionBar                         | stable       | 通用但暂无消费面               | Sigo 无会话界面                                                        | 已迁入（接口）                                       |
| ReplyPreview / ReplyQuote           | stable       | 通用但暂无消费面               | Sigo 无会话界面                                                        | 已迁入（接口）                                       |
| RichText                            | stable       | 通用但暂无消费面               | Sigo 无会话界面；本地 RichText 类型                                    | 已迁入（接口）                                       |

### infra

| 组件                                                                                                              | 成熟度       | 归属     | 依赖 / 平台差异                       | 结果                                                |
| ----------------------------------------------------------------------------------------------------------------- | ------------ | -------- | ------------------------------------- | --------------------------------------------------- |
| Screen                                                                                                            | stable       | 通用     | 屏型；Sigo 无 ThemeScope              | 已迁入（待处理事项屏）                              |
| ContentScrollAnchor                                                                                               | stable       | 通用     | iOS 原生导航；Sigo 两端直通           | 已迁入（接口）                                      |
| DrawerEdgeHost                                                                                                    | stable       | 通用     | iOS 原生手势；Sigo 两端直通           | 已迁入（接口，原生识别器待接抽屉）                  |
| Sheet                                                                                                             | stable       | 通用     | TrueSheet；iOS / Android 原生差异     | 已迁入（接口；Android 实底退化）                    |
| useSheet                                                                                                          | stable       | 通用     | TrueSheet                             | 已迁入（接口）                                      |
| useSheetWith                                                                                                      | stable       | 通用     | TrueSheet                             | 已迁入（接口）                                      |
| useSheetBodyAlive                                                                                                 | stable       | 通用     | TrueSheet                             | 已迁入（接口）                                      |
| SheetScrollView                                                                                                   | stable       | 通用     | TrueSheet                             | 已迁入（接口）                                      |
| SheetFlashList                                                                                                    | stable       | 通用     | TrueSheet + `@shopify/flash-list`     | 已迁入（接口；直接使用 FlashList，与 Berth 同实现） |
| sheetPresence（dismissAllSheets / isSheetOpen / subscribeSheetIdle / useIsSheetOpen / useIsSheetOccludingScreen） | stable       | 通用     | 自建外部 store（无 zustand）          | 已迁入（接口）                                      |
| sheetBodyListMaxHeight                                                                                            | stable       | 通用     | TrueSheet                             | 已迁入（接口）                                      |
| FormScrollView                                                                                                    | stable       | 通用     | 键盘避让；RN 原生 inset / 窗口 resize | 已迁入                                              |
| KEYBOARD_BOTTOM_OFFSET                                                                                            | stable       | 通用     | 键盘呼吸位常量                        | 已迁入                                              |
| FlashList                                                                                                         | stable       | 通用     | @shopify/flash-list                   | 已迁入（接口）                                      |
| SwipePager                                                                                                        | stable       | 通用     | pager-view / Reanimated               | 已迁入（接口）                                      |
| SwipeActions                                                                                                      | stable       | 通用     | RNGH ReanimatedSwipeable              | 已接入 Inbox（侧栏前景底色与双向滑动）              |
| PullRefreshControl                                                                                                | stable       | 通用     | 刷新控件                              | 已迁入（接口）                                      |
| confirm-destructive（useConfirmDestructive）                                                                      | stable       | 通用     | 系统 ActionSheet / Alert              | 已迁入（打开其他链接确认）                          |
| useCopy                                                                                                           | stable       | 通用     | expo-clipboard                        | 已迁入                                              |
| useLongPressCopyAddress                                                                                           | business     | 地址业务 | 账户地址复制                          | 排除；通用长按复制可另提取                          |
| swift-ui-host                                                                                                     | experimental | 平台适配 | @expo/ui，iOS 17+                     | 已迁入（玻璃 / iOS 菜单内部；Android 走 JS 退化）   |
| Screen headerOverlap（`PUSH_HEADER_BASE_OPTIONS` / `useHeaderOverlap`）                                           | stable       | 应用导航 | expo-router 原生导航头                | 排除；Sigo 没有原生导航栈 / 原生头遮挡              |
| 原生 sheet / 列表 / 选择测试替身（`nativeSheetFake`、`pullRefreshTestUtils` 等）                                  | stable       | 开发工具 | 组件测试夹具                          | 排除（开发工具，不进产品）                          |

### trading

| 组件          | 成熟度 | 归属     | 平台差异             | 结果                             |
| ------------- | ------ | -------- | -------------------- | -------------------------------- |
| ArrowPair     | stable | 交易业务 | 涨跌方向             | 排除                             |
| CandlePreview | stable | 交易业务 | 涨跌配色预览         | 排除                             |
| ChangeBadge   | stable | 交易业务 | 行情涨跌幅           | 排除                             |
| ChatAssetCard | stable | 交易业务 | 持仓 / 挂单 / 行情卡 | 排除                             |
| Coin          | stable | 资产业务 | 币种图标             | 排除；通用资产头像可按需另建     |
| SideToggle    | stable | 交易业务 | 买卖方向             | 排除                             |
| SignedText    | stable | 交易业务 | 盈亏 / 涨跌符号色    | 排除；通用带符号数值不在迁移范围 |
| Stat          | stable | 通用展示 | 标签 + 数值          | 移除（SIGO-91）：无壳层消费者    |

### mobile 线 D 新增（SIGO-87）

Sigo 自有件，不来自 Berth；按 `docs/design/` 画板实现，色值只走 `packages/design-tokens` 的槽。

HERD-56 把相对导入改成写真实后缀后，Metro 命中精确文件，`.ios.tsx` / `.android.tsx` 一直没进包（iOS bundle 里没有任何 `.ios.tsx`）。SIGO-87 在 `apps/mobile/metro.config.js` 里先试同名平台文件再回落，GlassBackdrop、Icon（SF Symbols）、Menu 等 iOS 原生件从此真正生效。

首页底部导航按设计决策 0018 对齐 Sigla：新增 `expo-router ~58.0.33`、`react-native-screens ~4.30.1`，`@expo/ui` 对齐路由依赖到 `~58.0.30`。原生材质和选中态由 NativeTabs 提供。`expo-modules-autolinking 58.1.0` 的补丁将完整扫描的超时从 5 秒放宽到 30 秒，解决本机两次实测构建超时，保留模块完整性校验。

| 组件                                  | 层         | 依赖 / 平台差异                                                                                                             | 结果                                   |
| ------------------------------------- | ---------- | --------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| Button `accent` 变体                  | primitives | `accent` / `fg-on-accent`；主 CTA 默认变体                                                                                  | 已迁入                                 |
| StatusDot / StatusLabel / statusColor | primitives | `status-*` 四槽；取值同 web（attention / active / done / idle）                                                             | 已迁入（Inbox 行、待处理请求页）       |
| UnreadTitle / unreadLabel             | primitives | 未读 700 + `fg`（两端画板一致）；已读 500 + `fg-muted`                                                                      | 已迁入（Inbox 行）                     |
| SpaceTile / spaceTileTone             | primitives | `tile-1…4`；iOS 36pt 圆角 10，Android 40dp 圆                                                                               | 已迁入（接口）；页面消费归 stage 3     |
| KeyCap                                | primitives | `fill-key` / `fill-key-active`，等宽字体                                                                                    | 已迁入（IOSTerminal 按键栏，SIGO-206） |
| TerminalKeyBar                        | patterns   | 3 页按键、方向控制、独立回车；玻璃胶囊 + `fill-key` 键面；按住重复与修饰锁                                                  | 已迁入（IOSTerminal 输入栏，SIGO-206） |
| HomeTabBar / useHomeTabBottomInset    | patterns   | NativeTabs 原生页面容器；iOS 系统玻璃与 SF Symbols，Android 系统 Material 3；`fg` 中性选中色，底部留白按系统安全区计算      | 已对齐 Sigla（设计决策 0018）          |
| TopAppBar（`.android.tsx`）           | patterns   | M3 small top app bar 64dp（`top-app-bar-height`），标题 `title-lg` 400                                                      | 已迁入（Android Inbox）                |
| ListItem / useListItemInsets          | patterns   | iOS 分隔线行（前导下移 12、hairline `line`）；Android M3 三行 list item 72dp（`list-item-height`）                          | 已迁入（列表骨架；Inbox 已不再消费）   |
| ListSectionHeader                     | patterns   | iOS 组名 600 + 计数 `fg-subtle`；Android「组名 · N」500 `fill-primary`                                                      | 已迁入（Inbox 组名）                   |
| ActionCard                            | patterns   | `surface-card-plain` 底 + `fill-primary` 动作胶囊；iOS 圆角 20 带 `fill-primary-dim` 图标方块，Android 圆角 16 无方块       | 已迁入（Inbox 接力卡片）               |
| SummaryCard                           | patterns   | 摘要卡：iOS 圆角 20 / Android 16，`surface-card` 底，等你处理时 `status-attention-ring` 细环；footer 槽放卡内动作（回复键） | 已迁入（Inbox 行，SIGO-204）           |
| FilterHeader（`.ios` / `.android`）   | patterns   | 带筛选的页头，一份筛选项：iOS 玻璃胶囊下拉 + 大标题；Android TopAppBar + 筛选 chip                                          | 已迁入（Inbox 顶部，SIGO-84 review）   |

## 排除项与理由

| 项                                                                                                                                                                                          | 理由                                                                                                                                                                                                                                                        |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Berth 交易业务组件（buy-sell-button、side-badge、asset-avatar、hold-button、mobile trading 的 ArrowPair / CandlePreview / ChangeBadge / ChatAssetCard / Coin / SideToggle / SignedText 等） | 携带 Berth 涨跌、资产、下单业务规则与命名，父票明确排除；`Stat` 曾提取通用部分到 `primitives/stat`（SIGO-91 已移除），`flat` 的买卖按钮同样排除                                                                                                             |
| SignedText / ChangeBadge / Coin（与 asset-avatar）                                                                                                                                          | 当时只保留 `Stat` 的可复用展示部分（SIGO-91 已移除）：它只认 label / value / tone，不判断正负。`SignedText` 把涨跌方向与符号配色绑进文本，`ChangeBadge` 绑定行情涨跌幅，`Coin` 绑定资产身份与品牌图标；强行抽通用件等于把交易语义塞进原语，故不另建通用组件 |
| Berth 品牌资源（logo-loading、`sigla-wave` keyframes、share-card 色板）                                                                                                                     | Sigo 不能把 Berth 品牌标当自有品牌                                                                                                                                                                                                                          |
| locale-provider / i18n 文案装配                                                                                                                                                             | 与 Berth 应用装配和文案目录绑定；Sigo 目前没有同构 i18n 层。通用 `direction` provider 已单独迁入（接口）                                                                                                                                                    |
| web widgets chat                                                                                                                                                                            | 依赖 Berth `@sigla/chat-kernel` AST 与 web 会话壳；Sigo web 无聊天消费面，mobile 的通用聊天结构件已迁移                                                                                                                                                     |
| web widgets 交易件（buy-sell-toggle / order-book / tradingview / MarketStatCell）                                                                                                           | 买卖方向、盘口、行情图表与统计，均为 Berth 交易业务                                                                                                                                                                                                         |
| nav-icons / TradeIcon / fixedColors                                                                                                                                                         | Berth 导航与业务色板专属                                                                                                                                                                                                                                    |
| Screen `headerOverlap` / `PUSH_HEADER_BASE_OPTIONS`                                                                                                                                         | 绑定 expo-router 原生导航头；Sigo 两端都是 in-page JS 页头                                                                                                                                                                                                  |
| Storybook / Gallery / `*.card.tsx` / `stories/` / gallery-kit / testing / 各 `*TestFake`、`*TestUtils`                                                                                      | 开发展示与测试工具，不是产品组件                                                                                                                                                                                                                            |
| use-long-press-copy-address                                                                                                                                                                 | 账户地址业务；通用 `useCopy` 已迁入                                                                                                                                                                                                                         |
| 交易终端画布（ghostty-web / expo-libghostty）                                                                                                                                               | 父票明确保留 Sigo 终端专用实现，不替换                                                                                                                                                                                                                      |

## 依赖版本与偏差

| 依赖                                             | Berth                                                           | Sigo（本票后）                       | 偏差与处理                                                                                                                                          |
| ------------------------------------------------ | --------------------------------------------------------------- | ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| React（web）                                     | ^19.2.6                                                         | ^19.2.0（锁到 19.3.x）               | 主版本一致；小版本随 pnpm 解析，暂不强行对齐                                                                                                        |
| Tailwind CSS                                     | ^4.2.1                                                          | ^4.2.1                               | 一致                                                                                                                                                |
| Radix UI                                         | ^1.0.0（统一包）                                                | ^1.0.0                               | 一致                                                                                                                                                |
| class-variance-authority / clsx / tailwind-merge | ^0.7.0 / ^2.1.1 / ^3.0.0                                        | 同左                                 | 一致                                                                                                                                                |
| lucide-react                                     | ^0.294.0                                                        | ^1.78.0                              | Berth 版本 peer 不支持 React 19；Sigo 用支持 19 的版本，图标 API 不变                                                                               |
| cmdk                                             | ^1.0.0                                                          | ^1.1.1                               | 小版本新于 Berth 声明范围；命令面板 API 未变                                                                                                        |
| sonner                                           | ^2.0.0                                                          | ^2.0.8                               | 小版本新于 Berth 声明范围；`containerAriaLabel` 已自带，移除旧的 ref 覆盖                                                                           |
| vaul                                             | ^1.0.0                                                          | ^1.1.2                               | 小版本新于 Berth 声明范围；Drawer 公开 API 未变                                                                                                     |
| tw-animate-css                                   | ^1.4.0                                                          | ^1.4.0                               | 提供浮层 `animate-in` / `accordion-*` 工具类；已在 `apps/web/src/styles.css` 引入                                                                   |
| date-fns                                         | ^4.1.0                                                          | ^4.1.0（解析到 4.4.0）               | 声明范围一致；小版本随 pnpm 解析                                                                                                                    |
| input-otp                                        | ^1.4.0                                                          | ^1.4.0（解析到 1.5.0）               | 声明范围一致；小版本随 pnpm 解析                                                                                                                    |
| react-day-picker                                 | ^9.14.0                                                         | ^9.14.0                              | 一致；其类型对 React 19.2 与 19.3 的 ref 声明有重复，Calendar 只在 Root ref 处做了显式收窄                                                          |
| react-hook-form                                  | ^7.63.0（dev/peer）                                             | ^7.63.0（运行时依赖，解析到 7.92.0） | Sigo 的 Form 是产品组件，需作为运行时依赖声明                                                                                                       |
| Vite                                             | ^8.0.0                                                          | ^7.3.1                               | 大版本差；Sigo 现有插件链在 7 上验证，升级另开任务                                                                                                  |
| @tanstack/react-virtual                          | ^3.13.12                                                        | ^3.14.28                             | 同主版本，pnpm 解析到 3.14.x；DataTable 接口未变                                                                                                    |
| embla-carousel-react                             | ^8.6.0                                                          | ^8.6.0                               | 一致                                                                                                                                                |
| motion                                           | ^12.40.0                                                        | ^12.43.0                             | 同主版本；只经 `apps/web/src/ui/motion` 入口取 `m` / token                                                                                          |
| react-resizable-panels                           | ^4.7.1                                                          | ^4.24.1                              | 同主版本；沿用 v4 的 `Group` / `Panel` / `Separator` API                                                                                            |
| recharts                                         | ^3.8.1                                                          | ^3.11.1                              | 已移除（SIGO-91）：图表件删除后不再依赖                                                                                                             |
| Expo                                             | ~58.0.19                                                        | ~58.0.26（实际 58.0.26）             | SIGO-15 升级；`expo install --fix` 选择 SDK 58 最新补丁                                                                                             |
| React Native                                     | 0.88.0                                                          | 0.88.1（实际）                       | 同 minor；SDK 58 要求 0.88.1 补丁，按 `expo install --check` 对齐                                                                                   |
| React（mobile）                                  | 19.3.0                                                          | 19.3.0                               | 一致                                                                                                                                                |
| NativeWind / Tailwind                            | 4.2.5 / 3.4.17                                                  | 4.2.5 / 3.4.19（css-interop 0.2.5）  | NativeWind 与 css-interop 成对锁定，避免 JSX runtime 与样式 registry 分裂；Tailwind 取 3.4 线最新补丁                                               |
| Reanimated / worklets                            | 4.7.1 / 0.13.0                                                  | 4.7.1 / 0.13.0                       | 一致                                                                                                                                                |
| @expo/ui / expo-symbols / expo-font              | 58.0.24 / 58.0.4 / 58.0.10                                      | 58.0.29 / 58.0.5 / 58.0.12           | 同 SDK 58 线；@expo/ui 自 SIGO-20 起用于 iOS 原生菜单与 Liquid Glass，Android / 旧 iOS 走 JS 退化                                                   |
| gesture-handler / safe-area-context / svg        | 3.3.0 / 5.10.1 / 15.16.0                                        | 3.3.0 / 5.11.1 / 15.16.0             | safe-area-context 取 SDK 58 推荐补丁                                                                                                                |
| Hanken Grotesk / JetBrains Mono                  | 0.4.3 / 0.4.1                                                   | 0.4.3 / 0.4.1                        | 一致；按 400–800 / 400–700 子集加载                                                                                                                 |
| expo-libghostty                                  | 未使用                                                          | 0.8.1（沿用并重打 patch）            | SDK 58 / RN 0.88.1 下重新做原生构建验证                                                                                                             |
| TrueSheet / FlashList                            | 4.0.1 / 2.3.2                                                   | 4.0.1 / 2.3.2                        | 一致；`SheetFlashList` 在 SIGO-22 改为直接使用 FlashList                                                                                            |
| @react-native-community/datetimepicker           | 9.2.1                                                           | 9.2.1                                | SIGO-19 引入；与 Berth 声明一致，且在 SDK 58 `bundledNativeModules` 内，autolinking + config plugin，无自写配置                                     |
| react-native-pager-view                          | 9.0.7                                                           | 9.0.7                                | 一致；`SwipeTabs` / `SwipePager` 复用                                                                                                               |
| react-native-keyboard-controller                 | 1.22.7                                                          | 未安装                               | SIGO-19 的 `FormScrollView` 不引入：iOS 用 RN 原生 `automaticallyAdjustKeyboardInsets`，Android 沿用窗口 `adjustResize` 与壳层 KeyboardAvoidingView |
| react-native-qrcode-styled                       | 0.4.0（Berth 另有 exports patch）                               | 0.4.0                                | 版本一致；Sigo 暂未打 patch，Expo Metro 走包默认解析，原生构建验证见 SIGO-21 记录                                                                   |
| expo-clipboard                                   | ~58.0.4                                                         | ~58.0.4                              | 一致；useCopy 依赖（CopyableAddress 已在 SIGO-91 移除）                                                                                             |
| @noble/hashes                                    | 未直接声明（shared-kernel 提供 checksum）                       | 2.4.0                                | Sigo 用 keccak_256 本地实现 EIP-55，不引入 Berth shared-kernel                                                                                      |
| 字体（web）                                      | Inter Variable（`@fontsource-variable/inter` 子集，源码内自带） | `@fontsource-variable/inter` ^5.3.0  | 与 Berth web 同字体、同 OFL 来源                                                                                                                    |

## mobile 首批组件实测（SIGO-15）

### 落点与主题

- `apps/mobile/src/ui` 建立 foundation + primitives；唯一公开入口 `apps/mobile/src/ui/index.ts`。
- `apps/mobile/src/platform/theme` 是从 `packages/design-tokens` 生成的 mobile 适配层：
  - `pnpm tokens:generate` 同时生成 `palette.generated.ts` / `colors.generated.js` / `borderRadius.generated.js` / `fontSize.generated.js` / `typeRamp.generated.ts` / `shape.generated.ts` / `motion.generated.ts`；
  - `ThemeProvider` 用 RN `useColorScheme()` 解析 dark / light，默认回落 Sigo 深色工作台；`vars()` 打在根 View，`useThemeColors()` 供 imperative 侧；
  - 不引入 Berth 的 `@sigla/trade-settings`、配色偏好、交易涨跌 / 预测结果槽或屏型 / 层级维度。
- NativeWind v4 + Tailwind v3：`babel.config.js` 的 `jsxImportSource: "nativewind"`、`metro.config.js` 的 `withNativeWind(input: "./global.css")`、`index.js` 先 import `global.css`；颜色只经 `var(--color-*)`，无 hex 抄写。

### 组件与偏差

| 组件                      | 公开 API                                                                                                       | 与 Berth 的差异                                                                                                                                   |
| ------------------------- | -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Button                    | `variant` / `size` / `leftIcon` / `rightIcon` / `full` / `disabled` / `loading` / `sub` / `accessibilityLabel` | 变体只保留 Sigo 的 primary / secondary / outline / ghost / link / destructive；无 buy / sell / outcomeYes / outcomeNo                             |
| Card                      | `pad` / `radius` / `selected` / `onPress` / `disabled` / `loading`                                             | 保留 iOS grouped 圆角；无屏型 / elevated 参数                                                                                                     |
| Icon                      | `name` / `size` / `color` / `accessible` / `accessibilityLabel`                                                | 沿用 Berth 图标映射表；iOS SF Symbols、Android Ionicons                                                                                           |
| Spinner                   | `tone` / `accessibilityLabel`                                                                                  | `accent` / `neutral` 两档取主题色                                                                                                                 |
| Tag                       | `tone`                                                                                                         | 通用状态色 accent / success / warning / destructive / neutral；success / warning 落 `status-done` / `status-attention`（SIGO-91）；去掉 up / down |
| Divider                   | `orientation` / `className`                                                                                    | 同源；`bg-line-hair`                                                                                                                              |
| Skeleton / SkeletonBlocks | `className` / `animated` / `matchText`                                                                         | 去掉 Berth 的 `useScreenDemand` 壳级失焦闸；只跟随系统「减弱动态效果」                                                                            |
| skeletonSlotKeys          | `(prefix, count)`                                                                                              | 一致                                                                                                                                              |
| foundation                | hitTarget / radius / motionTokens / toneClass                                                                  | toneClass 词表改为通用状态色；其余同源                                                                                                            |

### 现有界面接线

- 账号与电脑：欢迎与登录、「我的电脑」和电脑终端目录用 `Card`、`Button`、`Callout`；本机邀请码配对页已随 SIGO-47 删除。
- 待处理事项：条目改为 `Card` + `Tag` + `Button`；读取中显示 `Spinner` 和 `SkeletonBlocks` 三行骨架。
- 终端观察：状态改 `Tag` / 连接中 `Spinner`；工具条、重连、接管、发送、返回全部使用 `Button`；回复区用 `Card` + `Divider`；终端画布、core 生命周期、输入字节与 a11y 文案未改。
- 主题切换沿用 OS appearance；没有新增设置入口或持久化偏好。

## 玻璃/平台差异的验证口径

- iOS 专有实现（`@expo/ui` SwiftUI 控件、Liquid Glass、系统 Sheet、系统导航）在 SIGO-20 补齐 Android 退化方案后再逐项记录两端证据。
- SIGO-14 只验证 web；SIGO-15 起 mobile 逐项实测，结果见下。表中的平台支持列仍是源仓库事实，不等于已实测。

## 已迁入控件的公开行为证据

| 控件                                                                         | 现有消费点                                        | 证据                                                                                             |
| ---------------------------------------------------------------------------- | ------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Button                                                                       | 登录、重连、退出、刷新、接管、新建空间/标签、分屏 | `pairing.spec.ts`、`observe.spec.ts`、`desktop.spec.ts` 点击/禁用路径                            |
| Input                                                                        | 云账号密钥、布局名                                | `getByLabel` 填充路径；浏览器截图                                                                |
| Label                                                                        | 布局名、回复草稿                                  | 上述测试的 `getByLabel` / `getByRole("textbox", …)`                                              |
| Textarea                                                                     | 回复草稿                                          | `observe.spec.ts` 中文候选、断线保草稿                                                           |
| Alert                                                                        | 接入被拒、环境不可用、终端不可用                  | `pairing.spec.ts`、`observe.spec.ts` 的 `getByRole("alert")`                                     |
| Card                                                                         | 远程接入、设备、终端目录、不可用态                | 截图与目录/设备测试                                                                              |
| Badge                                                                        | Running / Finished / This browser / Online        | `pairing.spec.ts`、`observe.spec.ts` 的设备与目录断言                                            |
| Spinner                                                                      | Button loading                                    | 接管与查找环境时的 `aria-busy` + 可见文案；截图                                                  |
| `cn`                                                                         | 所有控件                                          | 由上述交互测试覆盖                                                                               |
| Separator                                                                    | 终端地址与 core 元信息之间                        | `observe.spec.ts` 终端页加载；`primitives.test.tsx` 角色与方向                                   |
| Kbd                                                                          | 接管后的键盘提示                                  | `desktop.spec.ts` 的 `Shift+Escape` 流程；`primitives.test.tsx`                                  |
| ButtonGroup                                                                  | 工作台窗格操作组                                  | `desktop.spec.ts`、`observe.spec.ts` 的窗格按钮路径；`primitives.test.tsx`                       |
| Alert（可关闭）                                                              | 终端操作错误反馈                                  | `feedback.test.tsx` 关闭回调与命名按钮                                                           |
| Dialog / AlertDialog / Sheet / Drawer / Popover / Tooltip / HoverCard        | 暂无产品消费点                                    | `overlay.test.tsx`：打开、Escape / 遮罩关闭、焦点归还、路由关闭                                  |
| DropdownMenu / ContextMenu / Menubar / Command                               | 暂无产品消费点                                    | `menu.test.tsx`：点选、方向键、Escape、checkbox/radio、过滤与空态                                |
| Tabs / NavigationMenu / Accordion / Collapsible / Breadcrumb / Pagination    | 暂无产品消费点                                    | `navigation.test.tsx`：页签键盘切换、链接语义、翻页回调与键盘激活                                |
| Sidebar                                                                      | 暂无产品消费点                                    | `sidebar.test.tsx`：触发器与 Cmd/Ctrl+B、骨架占位                                                |
| Sonner / submitToast / keepOpenOnToastInteraction                            | 暂无产品消费点                                    | `feedback.test.tsx`：toast 文案、关闭按钮、tone 落地、弹窗外部点击拦截                           |
| modal-stack-store                                                            | Dialog 层级                                       | `modal-stack-store.test.ts`：登记顺序、延迟注销、重复注销                                        |
| PortalContainer                                                              | 所有浮层默认挂载点                                | `portal-container.test.tsx`：指定容器挂载、scope 标识                                            |
| Calendar / DatePicker / DateRangePicker                                      | 暂无现有页面消费点                                | `calendar.test.tsx`、`date-picker.test.tsx`：角色网格、选择/清空、禁用、确认范围                 |
| Checkbox / RadioGroup / Toggle / ToggleGroup / SegmentedToggleGroup / Switch | 暂无现有页面消费点                                | 对应 `*.test.tsx`：label 关联、点击/键盘、选中态、禁用                                           |
| Field / Form                                                                 | 暂无现有页面消费点                                | `field.test.tsx`、`form.test.tsx`：label/描述/错误关联、重复错误去重、react-hook-form 校验与提交 |
| InputGroup / InputOTP / Select / Slider / NumberField                        | 暂无现有页面消费点                                | 对应 `*.test.tsx`：组合件角色、输入值、键盘选择、数值键盘调整、否决/错误接线                     |
| NativeSelect                                                                 | 布局 core、终端选择、字体大小                     | `observe.spec.ts` 的 `combobox`/`selectOption` 与 `getByLabel` 路径；`native-select.test.tsx`    |
| Input（扩展字段）                                                            | 云账号密钥、布局名                                | 原填充路径 + `input.test.tsx` 的 label/hint/error/禁用路径                                       |
| 数字输入纯规则                                                               | NumberField                                       | `lib/number-input.test.ts`：清洗、插入块闸、diff                                                 |

未用于现有界面的能力（`AlertTitle`、`Button` 图标槽、`Badge` 其余变体、`Input` 的 `leftIcon`/`suffix` 组合）仍只有静态样式 API 证据；SIGO-16 已补齐表单与输入组件的公开接口测试，SIGO-17 已补齐浮层、菜单、反馈与导航的公开行为。

## API / 视觉偏差

| 项                                                                 | Berth                                                | Sigo                                                       | 理由                                                                                          |
| ------------------------------------------------------------------ | ---------------------------------------------------- | ---------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| Button `link`                                                      | `text-fill-primary`                                  | `text-accent`                                              | 链接色走品牌强调色 `accent`（SIGO-91 删除 `info` 别名）                                       |
| Button `asChild`                                                   | 支持                                                 | 暂不提供                                                   | asChild 分支会丢 disabled/loading；未使用前不迁入错误行为                                     |
| Badge 状态色                                                       | 由调用点决定                                         | 目录与设备用 green / default                               | 用统一状态色，避免各页手写                                                                    |
| Alert 可关闭                                                       | `onDismiss` + `dismissLabel`                         | `onDismiss` + `dismissLabel`                               | 已补齐；终端操作错误告警使用并可清除，见 `terminal-observer.tsx`                              |
| Skeleton / Separator                                               | 通用                                                 | 均已迁入                                                   | Skeleton 用于首屏加载占位（SIGO-18），Separator 用于终端元信息分隔（SIGO-17）                 |
| Item 分隔线                                                        | 复用 `ui/separator`                                  | 内联 Radix Separator 原语                                  | Separator 归 SIGO-17，避免提前占用该票文件；外观与将来组件一致                                |
| Dialog 拖拽                                                        | 桌面端可拖动标题栏                                   | 未迁入                                                     | `useDraggable` 已单独迁入并测试；Sigo 弹窗用 translate 居中，接线需重排定位，暂不改变现有交互 |
| Tooltip API                                                        | Provider + 快捷包装（title/content、移动端点击开关） | Provider / Root / Trigger / Content / Title / Description  | 不用 Berth 快捷包装，去掉移动端点击开关；Radix 公开 API 更小、可测试                          |
| Tabs 变体                                                          | default / line / big / secondary / third / trade     | default / line / big / secondary / third                   | 不迁 Berth 交易专用 `trade`（含横向溢出箭头）与 `font-playfair` 品牌字体；big 变体用 Inter    |
| Sidebar 依赖                                                       | Skeleton、`use-mobile`、Tooltip 快捷包装             | 内联骨架占位、私有视口判断、Radix Tooltip                  | 保持独立实现，不改为 SIGO-18 的 `Skeleton` / `use-mobile`；公开组件与 `useSidebar` 保持一致   |
| AlertDialog 按钮                                                   | `Button asChild` 包 Radix Action/Cancel              | `buttonVariants` 直接给 Radix Action/Cancel                | Sigo Button 无 asChild，直接套样式保留 Radix 关闭语义                                         |
| Pagination 页码                                                    | 无 href 的 `<a>`（不可聚焦）                         | 无 href 时 `role="link"` + `tabIndex=0` + Enter/Space 激活 | 无障碍改进；有 href 时保持原生链接语义                                                        |
| 主题                                                               | light 基准 + dark                                    | app 固定 `.dark`                                           | 保持现有深色工作台；light token 已生成并人工截图验证，用户切换 UI 未做                        |
| `NumberField.labelTooltip`                                         | Tooltip 浮层                                         | 浏览器原生 `title`                                         | Tooltip 属 SIGO-17；先保留同名 props 和虚线提示，不引入跨票依赖                               |
| `Select` 移动端 sheet                                              | `useIsMobile` + 底部弹出                             | 固定桌面 popover                                           | Sigo web 是浏览器工作台；响应式移动壳走 `apps/mobile`，避免提前复制 SIGO-18 的媒体查询 hook   |
| `DatePicker` 移动端覆盖层                                          | `useIsMobile` + 底部覆盖层                           | 固定 popover                                               | 同上；公开 props 不变，后续响应式票可补                                                       |
| `Input` business variants                                          | `inside` / `order`                                   | 保留同名视觉变体                                           | 只有底色/边框差异，不含交易规则；保留以兼容 Berth 公开 API                                    |
| `FieldSeparator`                                                   | 复用 Separator 组件                                  | 内联 `role=separator` 线段                                 | Separator 属 SIGO-17；先保持 Field 组合件可用                                                 |
| mobile `Header`                                                    | expo-router `Stack.Screen` 原生导航栏                | 两端 in-page JS 页头                                       | Sigo 没有导航栈 / expo-router；保留同名 props，系统返回键由宿主屏负责                         |
| mobile `Screen`                                                    | ThemeScope 屏型作用域                                | 根 View 直接铺 background / card                           | 没有 ThemeScope；`grouped` 用 `bg-surface-card`，`underHeader` 保留字段暂不消费               |
| mobile `ContentScrollAnchor` / `DrawerEdgeHost`                    | 自家原生模块                                         | 两端直通渲染                                               | 仓库没有对应 native module；接入原生抽屉 / 导航时只替换实现                                   |
| mobile `GlassIconButton`                                           | `symbol: SFSymbol`                                   | `name: IconName`                                           | 单一图标映射源；Android 退化件不需要 SF Symbol，iOS 内部再映射                                |
| mobile `Callout` / `ChoiceSheet` / `StatePanel` / `ErrorCard` tone | `short`                                              | `destructive`                                              | 去掉交易涨跌词汇，沿用 Sigo 通用状态色                                                        |
| mobile `SheetFlashList`                                            | `@shopify/flash-list`                                | 同左                                                       | SIGO-22 已把中间层从 `FlatList` 换成 FlashList；props / scrollable 登记不变                   |
| mobile `sheetPresence`                                             | zustand                                              | 自建外部 store + `useSyncExternalStore`                    | 只有一个观察信号，不为它增加依赖                                                              |
| mobile `Menu` / `ActionMenu` / `ContextMenu`                       | `Platform.OS` 运行时分支                             | Metro 平台后缀（`.ios.tsx`）+ Android JS 退化              | 测试默认解析 JS 退化实现，iOS 原生菜单需设备实测                                              |

## 验证记录（SIGO-19）

### 落点与改造

- `apps/mobile/src/ui/primitives`：`Input`（含数字键盘「完成」条）、`Checkbox`、`Chip`、`DropButton`、`FieldError`、`Segmented`、`TimePicker`、`Toggle`。
- `apps/mobile/src/ui/patterns`：`Field`、`SearchField`、`TextareaField`、`HoldButton`。
- `PercentSlider`（含 `percentSliderMath` / `usePercentSliderInteraction`）当时一并迁入，SIGO-91 因无壳层消费者移除。
- `apps/mobile/src/ui/infra`：`FormScrollView` 与 `KEYBOARD_BOTTOM_OFFSET`。
- 唯一公开入口仍是 `apps/mobile/src/ui/index.ts`；纯函数同比导出，供调用点与测试复用。

### 现有界面接线

- 配对：邀请码改用 `Field`（浮动 label + 遮显眼睛 + 清除接线），错误改用 `FieldError`；配对表单外包 `FormScrollView`。（SIGO-47 已删除该页，`Field` 仍由组件测试覆盖。）
- 打开终端：终端链接改用 `Field`（`mono={false}`、URL 键盘、提交即打开）；无效链接错误改用 `FieldError`；解密失败提示同样走 `FieldError`。
- 终端回复：草稿改用 `Input`（多行、`submitBehavior="newline"`、`editable` 跟随发送态），无障碍名「回复草稿」、占位文案与发送语义未变；操作错误改用 `FieldError`，未确认送达仍保留 warning 色提醒。
- 待处理事项：内容容器使用 `Screen` + RN `ScrollView`（不是 `FormScrollView`），读取 / 打开失败改用 `FieldError`；加载行、骨架、按钮禁用与刷新行为不变。`FormScrollView` 用于配对 / 打开终端等表单页。
- 终端画布、core 生命周期、输入字节与 PTY 尺寸逻辑未改。

### 偏差与未验证

- 去 `@sigla/trade-settings`：`HoldButton` 自带本地计时（默认 900ms，`duration` 可覆盖），满时长提交一次，松手 / 滑走 / 禁用取消。
- 去 Lingui / haptics / `useThemeElevation`：文案为简体中文常量；不触发触觉；进度层按按钮变体映射前景遮盖色，不引入 elevation token。
- `Segmented` / `Toggle` 在 iOS 与 Android 共用同一 JS 自绘件：Berth 的 iOS 分支依赖 `@expo/ui` 与 `SwiftUIHost`，归 SIGO-20；两端 API、读屏状态与 `testID` 锚点对齐，视觉沿用 Berth Android 退化件。
- `TimePicker` 采用 `@react-native-community/datetimepicker@9.2.1`：iOS compact 系统控件、Android 系统时间对话框；时分格式跟随设备 locale。
- `FormScrollView` 不依赖 keyboard-controller：iOS 打开原生键盘 inset，Android 依赖 `adjustResize` + 壳层 `KeyboardAvoidingView`；`bottomOffset` 保留公开契约但不消费。
- 仅有配对 / 终端回复 / 待处理事项三处产品消费点；其余组件按公开接口测试覆盖，未做逐组件真机视觉像素验收。

### 公开行为证据

- `Input`：`Input.test.tsx`（placeholder 色、可访问名、props 透传、中文「完成」条）。
- `Checkbox` / `Chip` / `DropButton` / `FieldError`：各自 `*.test.tsx`（选中态、按钮 / checkbox 语义、纯视觉形态、alert 播报）。
- `Segmented`：`Segmented.test.tsx`（radio / tab 语义、选中态、`testID` 锚点、点按回调）。
- `TimePicker`：`TimePicker.test.tsx`（iOS compact 属性与回调、Android 胶囊与系统对话框、minuteInterval）。
- `Toggle`：`Toggle.test.tsx`（switch 语义、开合态锚点、点按取反、禁用）。
- `Field`：`Field.test.tsx`（四档度量、浮动 label 两态、读屏名、清除 / 遮显、键盘透传）。
- `SearchField` / `TextareaField`：各自 `*.test.tsx`（搜索清除、role=search、字数计、grouped）。
- `HoldButton`：`HoldButton.test.tsx`（满时长一次提交、松手取消、进度层裁切、loading）。
- `FormScrollView`：`FormScrollView.test.tsx`（iOS inset、两端键盘默认值、`bottomOffset` 不透传）。

### 验证环境

| 项                                       | 值                                                                                                                                        |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm --filter @sigo/mobile test`        | 通过：16 个文件 / 82 项                                                                                                                   |
| `pnpm --filter @sigo/mobile types:check` | 通过                                                                                                                                      |
| `pnpm lint` / `pnpm types:check`         | 通过                                                                                                                                      |
| `pnpm check`                             | 通过：design-tokens 12、mobile-ui 13 + mobile 82、web 61 文件 / 201 项、Playwright 9 passed / 2 skipped（桌面与真实 core 用例按环境跳过） |
| iOS 构建                                 | 通过：Xcode 26.5，iPhone 17e 构建并安装；bundle id 被并行的 SIGO-20 安装覆盖后，用同一构建产物在 iPhone Air（iOS 26.5）验收               |
| iOS 行为                                 | 通过：`Field` 浮动 label + URL 键盘 + `FieldError`、配对、只读、接管、回复草稿与发送；探针追加 `herd19-ios\r`，PTY `[52,36]`              |
| Android 构建                             | 通过：`edgex_api36_arm64`（API 36），Gradle `assembleDebug` 成功（14m 4s，496 tasks）                                                     |
| 未验证                                   | Android 未安装 / 启动（另一 mobile 票占用环境）；中文输入法候选；真机与旋转；无屏幕消费点的组件仅公开接口测试                             |

> 以下验证记录保留当时实际运行的工具：`pnpm lint` 在 SIGO-57 之前是 ESLint，之后是 oxlint（见 ADR-0005）。

## 验证记录（SIGO-16）

| 检查                           | 结果                                                                                                  |
| ------------------------------ | ----------------------------------------------------------------------------------------------------- |
| `pnpm --filter @sigo/web test` | 通过：20 个测试文件、65 项测试                                                                        |
| `pnpm lint`                    | 通过：ESLint + 包边界                                                                                 |
| `pnpm types:check`             | 通过：根与全部 workspace                                                                              |
| `pnpm check`                   | 见 `.scratch/sigo-16/evidence.md` 的最终记录                                                          |
| 浏览器界面                     | 工作台的原生 select 改为 `NativeSelect`；终端字体大小与新建 pane 终端选择保留原生 `selectOption` 行为 |
| 未验证                         | 组件未在真实浏览器逐项目检；日期/滑块/开关等暂无页面消费点，只验证公开接口                            |

## 验证记录（SIGO-14）

| 检查                | 结果                                                                               |
| ------------------- | ---------------------------------------------------------------------------------- |
| `pnpm tokens:check` | 通过：`theme.css` 与 token 源同步                                                  |
| `pnpm test:tokens`  | 通过：11 项 token / 对比度 / 动效 / 生成物测试                                     |
| `pnpm lint`         | 通过：ESLint + 包边界                                                              |
| `pnpm types:check`  | 通过：根与全部 workspace                                                           |
| `pnpm test`         | 通过：9 passed、2 skipped（桌面与真实 core 用例按环境跳过）                        |
| 浏览器界面          | 配对、设备列表、终端目录、工作台、回复草稿改用迁入控件；证据见 `.scratch/sigo-14/` |
| iOS / Android       | 本票未改动 mobile；SIGO-15 起验证                                                  |

## 验证记录（SIGO-15）

| 检查                                     | 结果                                                                                                                                                         |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `pnpm --filter @sigo/mobile types:check` | 通过                                                                                                                                                         |
| `pnpm lint`                              | 通过：ESLint + 包边界                                                                                                                                        |
| `pnpm types:check`                       | 通过：根与全部 workspace                                                                                                                                     |
| `pnpm test:mobile-ui`                    | 通过：13 项 pure token / 命中区 / 圆角 / tone / 槽位测试                                                                                                     |
| `pnpm check`                             | 通过（合并 SIGO-13 集成分支后）：design-tokens 12、mobile-ui 13、web 61 文件 / 201 项、Playwright 9 passed / 2 skipped（桌面与真实 core 加密推送按环境跳过） |
| iOS 构建                                 | 通过：Xcode 26.5，iPhone 17 Pro（iOS 26.5），`expo run:ios --port 8082` 构建并安装                                                                           |
| iOS 行为                                 | 通过：配对 Card/Button/Tag/Divider、只读、接管、回复草稿、发送；探针收到 `herd15-ios\r`，PTY `[50,34]`                                                       |
| Android 构建                             | 通过：`edgex_api36_arm64`（API 36），Gradle `assembleDebug` 成功；因 8082 被 iOS Metro 占用，沿用已生成 APK 手工安装                                         |
| Android 行为                             | 通过：配对、只读、接管、回复；探针追加 `herd15-android\r`，PTY `[49,39]`                                                                                     |
| expo-libghostty                          | 0.8.1 + 现有 patch 在 SDK 58 / RN 0.88.1 下两端原生编译通过，终端只读画面、选区 / 键盘路径可用                                                               |
| 通知                                     | `expo-notifications` 原生模块与登记入口可运行；本机无 `eas.json` / FCM / APNs 配置，登记走到「无法登记提醒」提示，端到端投递未验证                           |
| 未验证                                   | 真机安装与签名、APNs/FCM 实际投递、真实中文输入法候选、旋转与多设备切换、发布包 / TestFlight                                                                 |

## 验证记录（SIGO-18）

| 检查                           | 结果                                                                                                                                                                                            |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm --filter @sigo/web test` | 通过：34 个测试文件、91 项（含新增组件公开接口、hooks、CSV 下载）                                                                                                                               |
| `pnpm lint`                    | 通过：ESLint + 包边界                                                                                                                                                                           |
| `pnpm types:check`             | 通过：根与全部 workspace                                                                                                                                                                        |
| `pnpm check`                   | 通过：token 检查与 11 项 token 测试、web 91 项、Playwright 9 passed / 2 skipped（桌面与真实 core 用例按环境跳过）                                                                               |
| 浏览器界面                     | 设备列表改用 `ListRow` / `Panel` / `PageHeader`，终端目录改用 `DataTable` / `Panel` / `EmptyState`，首屏加载改用 `Skeleton`；`observe.spec.ts` 的撤销设备、目录链接、窄屏与共享布局用例全部通过 |
| 图表 / 动效 / 其余组件         | 无现有产品界面消费，按公开接口测试渲染、空态、token 与交互；不声称视觉像素验收                                                                                                                  |

### SIGO-18 偏差与未验证项

- `flat` 在 SIGO-18 只迁入 `FlatButton` / `FlatBadge`；SIGO-22 已补齐其余通用封装（买卖按钮仍排除）。
- `ItemSeparator` 直接使用 Radix Separator 原语，未 import `ui/separator`（该文件归 SIGO-17）；外观与将来组件一致。
- `motion` 不进入 `ui/index.ts` 主入口，消费方从 `apps/web/src/ui/motion/index.ts` 取，避免首屏 bundle 拉入 `motion`。
- 图表布局与像素未做截图验收：jsdom 无布局，只验证外框、空数据、主题变量、环形 / 趋势 SVG 路径。图表件与 recharts 已在 SIGO-91 移除。
- 未新增 Playwright：本轮没有新增用户操作流，只改了现有展示结构，现有 spec 已覆盖设备撤销与目录链接回归。

## 验证记录（SIGO-17）

| 检查                           | 结果                                                                                                                                                 |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm --filter @sigo/web test` | 通过：本票新增 10 个测试文件、49 项公开行为测试；合并 `feat/sigo-13-component-library` 后全量 28 文件、112 项通过                                    |
| `pnpm lint`                    | 通过：ESLint + 包边界                                                                                                                                |
| `pnpm types:check`             | 通过：根与全部 workspace                                                                                                                             |
| `pnpm check`                   | 通过：构建、token、Web 单测与 Playwright 协议夹具（首次并行运行布局冲突用例出现夹具 EPIPE 抖动，单测重跑与随后全量均通过）                           |
| 浏览器界面                     | 终端接管键盘提示改用 Kbd、终端元信息改用 Separator、窗格操作改用 ButtonGroup、布局错误改用 Alert、终端操作错误可关闭；既有配对、查看、接管流程仍通过 |
| 真实 core                      | 未额外运行 `SIGO_TEST_HC`；本票验证为协议夹具 + 组件公开 API                                                                                         |
| iOS / Android                  | 本票未改动 mobile；SIGO-15 起验证                                                                                                                    |
| 未迁移                         | Dialog 拖拽与 `use-draggable` / 通用 `use-mobile` 留 SIGO-18；Tabs `trade` 变体未迁入                                                                |

## 验证记录（SIGO-20）

| 检查                                     | 结果                                                                                                                                                                                                                                                                                     |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm --filter @sigo/mobile test`        | 通过：8 个测试文件、33 项公开行为测试（tabs / menus / choice sheet / header / 状态族 / empty / sheet 状态机 / 在场信号 / 破坏性确认 / 平台退化 / 设置行 / 列表骨架 / 释义与顶栏）                                                                                                        |
| `pnpm --filter @sigo/mobile types:check` | 通过                                                                                                                                                                                                                                                                                     |
| `pnpm lint`                              | 通过：ESLint + 包边界                                                                                                                                                                                                                                                                    |
| `pnpm types:check`                       | 通过：根与全部 workspace                                                                                                                                                                                                                                                                 |
| `pnpm check`                             | 通过：lint + 全 workspace types + token 12 项 + mobile-ui 13 项 + mobile 33 项 + web 201 项 + Playwright 9 passed / 2 skipped（桌面与真实 core 加密推送按环境跳过）                                                                                                                      |
| iOS 构建                                 | 通过：Xcode 26.5，iPhone 17e（iOS 26.5），`expo run:ios --port 8085`；`Build Succeeded`、安装并启动                                                                                                                                                                                      |
| iOS 界面                                 | 通过：应用页头用 `Header`，打开终端卡片与非法链接 `Callout` 正常渲染；截图 `.scratch/sigo-20/ios-launch.png`                                                                                                                                                                             |
| Android 构建                             | 通过：`edgex_api36_arm64`（API 36），`expo run:android --port 8085` → `assembleDebug` + 安装启动；`topResumedActivity=sh.sigo.app/.MainActivity`                                                                                                                                         |
| Android 界面                             | 通过：同一页头与非法链接 `Callout` 正常渲染，logcat 无 JS error / FATAL；截图 `.scratch/sigo-20/android-launch.png`                                                                                                                                                                      |
| 未验证                                   | iOS / Android 上的原生 sheet 手势、SwiftUI Menu / ContextMenu 弹层、Liquid Glass 外观与按压反馈未做视觉实测（现有产品界面没有 sheet / 菜单入口，公开行为由测试替身与组件测试覆盖）；`ContentScrollAnchor` / `DrawerEdgeHost` 原生手势未接；真实中文输入法与终端接管回归沿用 SIGO-15 记录 |

### SIGO-20 偏差与未验证项

- `Menu` / `ActionMenu` / `ContextMenu` 的 iOS 原生实现走 `.ios.tsx`，Android 与测试走 ChoiceSheet 退化实现；原生菜单弹层未在设备上点开。
- `Header` 是 in-page JS 实现，不接 expo-router / native-stack；系统返回键与透明玻璃导航栏未迁入。
- `SheetFlashList` 在 SIGO-20 暂用 RN `FlatList`；SIGO-22 已改为直接使用 FlashList。
- `sheetPresence` 用自建外部 store，行为与 Berth 的 zustand 版对齐；没有为它新增依赖。
- Liquid Glass 只在 iOS 26+ 走 `@expo/ui`；Android / 旧 iOS 使用 `surface-float` / `fill-strong` 实底，不会渲染空白。

## API / 视觉偏差（SIGO-21）

| 项                                   | Berth                                                  | Sigo                                                         | 理由                                                        |
| ------------------------------------ | ------------------------------------------------------ | ------------------------------------------------------------ | ----------------------------------------------------------- |
| `Row` / `GridCell` / `IconHero` tone | `long` / `short` / 警告等                              | `success` / `destructive` / `warning` / `accent` / `neutral` | 去掉交易涨跌词汇，保留通用状态语义；调用方决定正负含义      |
| `CardButton` / `SwipeActions` tone   | `short`                                                | `destructive`                                                | 同上                                                        |
| `SwipeActions` 前景色                | `text-on-fill`                                         | `text-fg-on-primary`                                         | Sigo palette 没有 Berth 的 onFill token                     |
| `ListEmpty`                          | `MarketListEmpty`（行情命名）                          | `ListEmpty`                                                  | 组件本身不含行情规则，改名后供任意列表使用                  |
| `useCopy`                            | 失败走 `notify` toast                                  | 返回 `error`，由消费方呈现                                   | Sigo 移动端尚无反馈层（SIGO-20）；不伪造 toast              |
| `DateDivider`                        | `@sigla/chat-kernel` 的 `chatTimeMarkLabel`            | 本地 `dateDividerLabel`（zh-CN，今天 / 昨天 / 日期）         | 不依赖 chat-kernel；日期规则可单测                          |
| `RichText`                           | 认 chat-kernel AST，含 cashtag                         | 本地结构类型，去掉 cashtag                                   | 保留安全 Markdown-ish 块渲染，不带资产 / 行情业务           |
| `MessageActions`                     | 内置 `SheetHeader` + `Input`                           | 本地菜单头 + 裸 `TextInput`                                  | 保留独立实现，避免菜单件反向依赖 Sheet / 输入组件           |
| `MessageRow`                         | lingui 文案 + `@sigla/chat-kernel` 的 `hasMenuActions` | 中文常量 + 本地 `chatActions.hasMenuActions`                 | 去业务包与 i18n 依赖；操作词表与 Berth 对齐                 |
| `CardSlot`                           | 同源                                                   | 同源（本地 `ChatCardRegistry` 类型）                         | 无业务依赖，按 kind 注册                                    |
| `ChatComposer`                       | iOS 26+ Liquid Glass；浮起阴影                         | 恒为 `bg-surface-float`，无玻璃                              | 玻璃只在导航 / 控件层使用，聊天输入栏不上玻璃；Android 同形 |
| `ChatComposer` 附件移除文案          | `Remove ${fileName}`                                   | `移除 ${fileName}`                                           | 中文界面；读屏名仍描述动作                                  |
| `PullRefreshControl`                 | 触发刷新时 Light haptic                                | 无触觉                                                       | Sigo 尚未建立平台触觉白名单                                 |
| `QrCard`                             | 0.4.0 + exports patch                                  | 0.4.0，暂未打 patch                                          | 当前 Expo Metro 能解析包入口；原生构建若失败再补 patch      |

## 验证记录（SIGO-21）

| 检查                                     | 结果                                                                                                                                                                                                |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm --filter @sigo/mobile test`        | 通过：14 个测试文件、78 项（展示原语、图表几何 / scrub、地址与 QR、聊天组合件、列表 / pager / 剪贴板公开接口）                                                                                      |
| `pnpm --filter @sigo/mobile types:check` | 通过                                                                                                                                                                                                |
| `pnpm lint`                              | 通过：ESLint + 2 项包边界                                                                                                                                                                           |
| `pnpm types:check` / `pnpm check`        | 通过：根 + 15 workspace；token 检查、mobile 14 文件 / 78 项、web 61 文件 / 201 项、Playwright 9 passed / 2 skipped（桌面与真实 core 加密推送按环境跳过）                                            |
| 现有界面接线                             | 待处理事项：`Inset` + `Row`（环境地址 / 终端地址）+ `ListEmpty` + `SectionTitle` + `useCopy`；终端视口上方：`Inset` + `Row`（终端 / core）+ 复制终端链接；配对 / 只读 / 接管文案与 ghostty 画布未改 |
| 未接入                                   | 无会话界面，聊天组合件只验证公开行为；`FlashList` / `SwipePager` / `PullRefreshControl` / 图表暂无产品消费点，只验证公开接口                                                                        |
| iOS / Android                            | iOS 原生构建通过（iPhone 17 Pro / iOS 26.5，`--port 8086`，见 `.scratch/sigo-21/ios-build.log` 与截图）；Android 通过 `expo export --platform all` JS bundle，原生上机未覆盖，归 SIGO-22            |

### SIGO-21 排除项

- 交易业务件继续排除：`ArrowPair`、`CandlePreview`、`ChangeBadge`、`ChatAssetCard`、`Coin`、`SideToggle`、`SignedText`、`NavIcons` / `TradeIcon`；`Stat` 当时只提取标签 + 数值的通用部分，SIGO-91 已移除。
- `useLongPressCopyAddress` 仍排除（账户地址业务）；通用 `useCopy` 已迁入。
- Berth 的 `MessageRow` / `CardSlot` 未纳入 SIGO-21 清单；SIGO-22 完整性核对后已迁入，见聊天公开行为证据。

### SIGO-21 合并说明（与 SIGO-20 合并后）

- 待处理事项空态沿用 SIGO-20 的 `EmptyState`（图标 + 标题 + 说明），SIGO-21 的 `ListEmpty` 保留为通用列表内空态；其余接线（`Inset` + `Row` 环境 / 终端地址、`SectionTitle`、`useCopy` 复制）保留。
- 终端视口工具栏按 SIGO-21 改为 `Inset` + `Row`（终端 / core + 复制链接）；SIGO-20 的 `Callout` 错误 / 未确认提示保留。

## SIGO-22 完整性审计

### 范围与计数

源提交 `818b2e903ff94726182b143463e26e44b62ee5e1`。审计脚本按生产文件逐项比对，
排除 `*.test.*`、`*.gallery.*`、`*.card.tsx`、stories、index、测试替身和 gallery-kit。

| 范围                                                                  | 源项 | 已迁入                                        | 排除                | 缺口 |
| --------------------------------------------------------------------- | ---- | --------------------------------------------- | ------------------- | ---- |
| web `ui` / `patterns` / `chart` / `motion` / `hooks` / `lib`          | 98   | 92                                            | 6                   | 0    |
| web `widgets`（`packages/widgets/src`）                               | 51   | 1（ratio-slider）                             | 50（chat 与交易件） | 0    |
| mobile `foundation` / `primitives` / `patterns` / `infra` / `trading` | 141  | 126                                           | 15                  | 0    |
| mobile 公开导出（源 `ui/index.ts`）                                   | 211  | 194（含改名 `MarketListEmpty` → `ListEmpty`） | 17                  | 0    |

每行都按「已迁入 + 排除 + 缺口 = 源项」核对；mobile 公开导出的 211 = 194 + 17。
排除项逐条带理由，见审计脚本 `tooling/design-system/audit.mjs` 与本文「排除项与理由」。

### 本轮发现并修复的缺口

| 缺口                                                                                  | 类别     | 处理                                                                                                                                         |
| ------------------------------------------------------------------------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| mobile `patterns/chat/CardSlot.tsx` 未迁入                                            | 遗漏组件 | 补 `CardSlot` / `ChatCardRegistryProvider` / `ChatCardRegistry` / `ChatCardRenderer`                                                         |
| mobile `patterns/chat/MessageRow.tsx` 未迁入                                          | 遗漏组件 | 补 `MessageRow` + 本地 `chatActions.hasMenuActions`（去 chat-kernel / lingui）；补 `ChatMessageView` / `ChatContent` / `ChatAuthor` 结构类型 |
| mobile `SheetFlashList` 仍用 RN `FlatList`                                            | 实现偏差 | 改为直接使用 `infra/flash-list` 的 `FlashList`，props / scrollable 登记不变                                                                  |
| web `flat` 只迁入 Button / Badge                                                      | 遗漏封装 | 补齐除买卖按钮外的全部封装（Select / Dropdown / Tabs / ToggleGroup / NumberField / InputGroup / Dialog / AlertDialog）                       |
| `cn`、`fieldShellVariants`、`number-input` 纯函数、`ICON_SF_SYMBOLS` 未从公开入口导出 | 公开导出 | 已补进对应 `index.ts`                                                                                                                        |
| `trading/Stat` 只有清单行、无明确去向                                                 | 清单占位 | 通用部分确认落在 `primitives/stat`，源 `trading/stat` 交易外壳不单独建目录                                                                   |
| `infra/screen/headerOverlap`、测试替身未登记                                          | 清单缺口 | 在排除表与审计脚本登记理由                                                                                                                   |
| `@sigla` 残留                                                                         | 依赖检查 | 生产代码零运行时 import；仅 `HoldButton` 注释提到源依赖                                                                                      |

### 平台支持矩阵

| 能力                | web                       | iOS                                    | Android                               | 证据                                                                                       |
| ------------------- | ------------------------- | -------------------------------------- | ------------------------------------- | ------------------------------------------------------------------------------------------ |
| token / 主题        | Tailwind v4 + `theme.css` | NativeWind `vars()`                    | 同 iOS                                | token 测试、两端构建                                                                       |
| 原语 / 表单 / 展示  | Radix + CVA               | JS 自绘 + 原生控件                     | JS 自绘 / 系统控件                    | 组件公开接口测试 + 现有界面                                                                |
| 浮层 / Sheet / 菜单 | Radix / vaul / sonner     | TrueSheet + SwiftUI Menu / ContextMenu | Android 实底 Sheet + ChoiceSheet 退化 | 组件测试；原生弹层手势见未验证                                                             |
| Liquid Glass        | 不适用                    | iOS 26+ `@expo/ui`                     | 实色退化                              | 平台退化测试                                                                               |
| 聊天组合件          | 不适用（web 无聊天壳）    | 同 JS 实现                             | 同 JS 实现                            | `chat.test.tsx`；无产品会话面                                                              |
| 图表                | recharts + 纯 SVG         | react-native-svg                       | 同 iOS                                | SIGO-91 移除：两端都没有产品消费点                                                         |
| 终端画布            | Rust 渲染器（SIGO-187）   | expo-libghostty                        | expo-libghostty                       | web 真实 core 探针；两端构建通过（SIGO-19/20/21），SIGO-22 的 Android 交互按用户决定未验收 |

### 逐项证据索引

证据以公开入口或现有产品界面为准；同一测试文件覆盖的项列在一起。

| 范围                          | 覆盖项                                                                                                                                                                                                                                                                                                           | 证据类型与文件                                                                                                                                                                          |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| web 基础原语                  | Accordion / Badge / Breadcrumb / ButtonGroup / Card / Empty / Item / Kbd / Separator / Skeleton / Spinner / Progress / Avatar / AspectRatio / AutoHeight                                                                                                                                                         | `primitives.test.tsx`、`skeleton.test.tsx`、`progress.test.tsx`、`item.test.tsx`、`empty.test.tsx`、`icon.test.tsx`、`avatar.test.tsx`、`aspect-ratio.test.tsx`、`auto-height.test.tsx` |
| web 浮层 / 菜单               | Dialog / AlertDialog / Sheet / Drawer / Popover / Tooltip / HoverCard / DropdownMenu / ContextMenu / Menubar / Command                                                                                                                                                                                           | `overlay.test.tsx`、`menu.test.tsx`                                                                                                                                                     |
| web 导航 / 反馈               | Tabs / NavigationMenu / Collapsible / Pagination / Sidebar / Alert / Sonner / submitToast                                                                                                                                                                                                                        | `navigation.test.tsx`、`sidebar.test.tsx`、`feedback.test.tsx`                                                                                                                          |
| web 表单                      | Calendar / DatePicker / Checkbox / RadioGroup / Switch / Toggle / ToggleGroup / SegmentedToggleGroup / Field / Form / Input / Textarea / InputGroup / InputOTP / Select / NativeSelect / Slider / NumberField                                                                                                    | 对应 `*.test.tsx`、`field.test.tsx`、`form.test.tsx`、`select.test.tsx`、`native-select.test.tsx`、`calendar.test.tsx`、`date-picker.test.tsx`                                          |
| web 扁平静排                  | FlatButton / FlatBadge / FlatSelect* / FlatDropdownMenuContent / FlatTabsList / FlatToggleGroup / FlatNumberField / FlatInputGroup / FlatDialogContent / FlatAlertDialogContent                                                                                                                                  | `flat.test.tsx`                                                                                                                                                                         |
| web 数据展示                  | DataTable / FilterBar / ListRow / PageHeader / Panel / Settings / EmptyState                                                                                                                                                                                                                                     | `patterns/*.test.tsx`；`observe.spec.ts`、`desktop.spec.ts`                                                                                                                             |
| web 动效 / hooks / lib        | 全部 motion / hooks / lib 项                                                                                                                                                                                                                                                                                     | `motion/*.test.tsx`、`hooks/*.test.tsx`、`lib/*.test.ts`                                                                                                                                |
| web widgets                   | DirectionProvider / RatioSlider                                                                                                                                                                                                                                                                                  | `direction.test.tsx`、`ratio-slider.test.tsx`                                                                                                                                           |
| web 产品回归                  | 配对 / 只读 / 接管 / 输入 / 断线 / 撤销 / 布局                                                                                                                                                                                                                                                                   | `pairing.spec.ts`、`observe.spec.ts`、桌面用例；真实 core 见 SIGO-22 验证记录                                                                                                           |
| mobile foundation / 原语      | hitTarget / radius / motionTokens / toneClass / Button / Card / Icon / Spinner / Tag / Divider / Skeleton / Input / Checkbox / Chip / DropButton / FieldError / Segmented / TimePicker / Toggle / LineTabs / PillTabs / IconButton / Inset / Row / SectionTitle / GridCell / IconHero / KeyedFadeIn / CardButton | `foundation/*.test.ts`、`button/Button.test.tsx`、`display.test.tsx`、`tabs.test.tsx` 及各自 `*.test.tsx`                                                                               |
| mobile 二维码                 | QrCard                                                                                                                                                                                                                                                                                                           | `qr-card/QrCard.test.tsx`                                                                                                                                                               |
| mobile 浮层 / 菜单 / 状态     | Sheet / SheetFlashList / SheetPresence / Menu / ActionMenu / ContextMenu / ChoiceSheet / InfoSheet / SheetHeader / BackButton / Header / Callout / StatePanel / ErrorCard / DegradedNotice / RetryRow / LoadingPanel / EmptyState / SkeletonList                                                                 | `sheet.test.tsx`、`menus.test.tsx`、`misc.test.tsx`、`header-status.test.tsx`、`presence.test.tsx`                                                                                      |
| mobile 输入 / 布局            | Field / SearchField / TextareaField / HoldButton / FormScrollView / BottomActionBar / Settings* / SwipeTabs                                                                                                                                                                                                      | `field/*.test.tsx`、`search-field`、`textarea-field`、`hold-button`、`FormScrollView.test.tsx`、`flags.test.tsx`（misc）                                                                |
| mobile 列表 / 手势 / 平台退化 | FlashList / SwipePager / SwipeActions / PullRefreshControl / useCopy / Glass* / Screen / ContentScrollAnchor / DrawerEdgeHost                                                                                                                                                                                    | `infra.test.tsx`、`platform-fallbacks.test.tsx`                                                                                                                                         |
| mobile 聊天                   | Bubble / CardSlot / ChatSurface / DateDivider / TriggerPicker / MessageActions / MessageRow / ReactionBar / ReplyPreview / ReplyQuote / RichText / ChatComposer                                                                                                                                                  | `chat.test.tsx`、`dateDividerLabel.test.tsx`；无产品会话面                                                                                                                              |
| mobile 产品回归               | 仅启动 / 配对页渲染                                                                                                                                                                                                                                                                                              | web 真实 core 通过；iOS 仅启动与配对页已验证；配对、只读、接管、回复 / 中文输入、旋转、系统返回均未完成；Android 按用户决定未做任何交互验收                                             |

### 平台专用文件与审计口径

- 审计只检查「有实现 + 有公开导出」，不检查行为、像素或真机平台差异；行为证据见「已迁入控件的公开行为证据」与各轮验证记录，未验证项保持原样，不因审计通过而消失。
- `ContentScrollAnchor.ios.tsx`、`DrawerEdgeHost.native.tsx`、`FormScrollView.ios.tsx` 未单独迁入：Sigo 的
  无后缀实现已覆盖两端行为（直通渲染 / RN 原生键盘 inset），审计以无后缀文件为有效实现，差异见「API / 视觉偏差」。
- `Icon.ios.tsx` 已迁入为 `primitives/icon/Icon.ios.tsx`：Metro 平台后缀在 iOS 用 `expo-symbols` 的 `SymbolView`；Android 与测试解析到 `Icon.tsx` 的 Ionicons。两者共用 `ICON_SF_SYMBOLS` 映射。
- Gallery、`testing`、`nativeSheetFake`、`pullRefreshTestUtils`、`choiceSheetTestFake`、`skeletonListTestFake`
  是开发 / 测试工具，登记为排除。
- `motion/tokens.generated.ts` 对应 Sigo 的 `motion/tokens.ts`（生成物由 design-tokens 维护）。

## 验证记录（SIGO-22）

| 检查                                                                           | 结果                                                                                                                                                                                 |
| ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `node tooling/design-system/audit.mjs --source /Users/leen/repos/github/berth` | 通过：web 98 项（92 迁入 / 6 排除 / 0 缺口）；widgets 51 项（1 迁入 / 50 排除 / 0 缺口）；mobile 141 项（126 迁入 / 15 排除 / 0 缺口）；mobile 公开导出 211 = 194 覆盖 + 17 登记排除 |
| `pnpm --filter @sigo/mobile test`                                              | 通过：36 文件 / 194 项（新增 CardSlot / MessageRow 公开行为）                                                                                                                        |
| `pnpm --filter @sigo/mobile types:check`                                       | 通过                                                                                                                                                                                 |
| `pnpm lint`                                                                    | 通过：ESLint + 2 项包边界                                                                                                                                                            |
| `pnpm check`                                                                   | 通过：token 12、mobile-ui 13、mobile 194、web 61 文件 / 204 项、Playwright 9 passed / 2 skipped（host load 7.27）                                                                    |
| `SIGO_TEST_HC="$(command -v hc)" pnpm test`                                    | 通过：真实 core；Playwright 10 passed / 1 skipped                                                                                                                                    |
| 真实 core 探针                                                                 | 接管 `[200,120]` → `[39,37]`、`keys ""` → `"410d"`；再输入后 `"410d420d"`；窄屏 `[57,19]` 后 `"410d420d43"`；中文 `"e4bda0e5a5bd0d64"`；跨网恢复 `"610d7a"`                          |
| iOS 构建                                                                       | 通过：Xcode 26.5，iPhone 17 Pro（iOS 26.5，UDID `B8683BF5-…`），`expo run:ios --port 8087`，`Build Succeeded` 并安装启动                                                             |
| iOS 已验证                                                                     | 启动、深链 `sigo://observe?link=…` 打开、配对页显示 origin / 邀请码 / 错误态；`未配对` Tag、`打开其他链接`                                                                           |
| iOS 未验证                                                                     | 配对未完成（本轮 macOS 鼠标 / FGA 自动化无法稳定输入邀请码）；只读、接管、回复 / 中文输入、旋转均未实测                                                                              |
| Android 构建                                                                   | 已执行到 `expo run:android --port 8088`：prebuild + `assembleDebug` + 安装 + 启动 + JS bundle（1925 modules）成功；随后按用户决定停止，未做任何交互验收                              |
| Android 未验证                                                                 | 配对、只读、接管、回复 / 输入、系统返回、旋转、logcat 断言全部未验证；不声明 Android 通过                                                                                            |
| 通知 / 真机                                                                    | APNs / FCM、`eas.json`、`googleServicesFile`、真机签名与 TestFlight 均未验证                                                                                                         |
| 原生弹层                                                                       | 原生 sheet 手势、SwiftUI Menu / ContextMenu 弹层、Liquid Glass 外观未在设备上逐项点开                                                                                                |

证据目录：`/Users/leen/repos/github/sigo/.scratch/sigo-22/`（`notes.md`、`ios-*.png`、`ios-build.log`、
`android-build.log`、`mobile-link.txt`、`probe.sh`）。

## 验证记录（SIGO-13 代码审查修正）

| 检查                                                        | 结果                                                                                                                                     |
| ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm check`                                                | 通过：tokens 12、mobile-ui 13、mobile 36 文件 / 194 项、web 63 文件 / 209 项、Playwright 9 passed / 2 skipped                            |
| `pnpm audit:design --source /Users/leen/repos/github/berth` | 通过：web 98（92/6/0）、widgets 51（1/50/0）、mobile 141（126/15/0）、公开导出 211 = 194 + 17                                            |
| `expo export --platform ios`                                | 通过：iOS JS bundle，1849 modules                                                                                                        |
| 新增接口测试                                                | `direction.test.tsx`、`ratio-slider.test.tsx`、`date-picker.test.tsx` 时间标签 / 配色用例                                                |
| 未验证                                                      | GestureHandlerRootView 的 Android / iOS 原生手势；LogBox 删除后的实际开发端 warning；DatePicker 与 Berth 的像素对比；本次未重跑真实 core |

证据：`.scratch/sigo-13-review/evidence.md`。

## SIGO-91 收口（2026-11-26）

线 D（SIGO-84）stage 4 清理，只删不加：

- token：删除迁移期别名 `info`、`working`、`success`、`warning`、`sidebar-*`，删除 `chart-1..5`、`chart-cursor-fill`、`chart-grid`、`chart-axis-text` 与 `CHART_RAMP`。消费者迁到专用槽：`info` → `accent`，`success` → `status-done`，`warning` → `status-attention`。组件 tone 名 `success` / `warning` 保留为通用提示语义，`info` 改名 `accent`（`IconHero`、`Callout`、`Tag`、`toneClass`、`SwipeActions`、`Button` ghost / link）。`Tag` 的 `working` tone 无调用点，一并删除；Agent 状态走 `StatusBadge`。
- 组件：web `ui/chart.tsx`、`ui/chart/`、`patterns/stat-tile` 与 `recharts` 依赖；mobile `area-curve`、`sparkline`、`chart-scrub-layer`、`percent-slider`、`stat`、`blockie`、`copyable-address`。删除前逐个 `git grep` 确认壳层没有消费者。`pnpm audit:design` 的排除表已登记这些项。
- 保留：stage 3 新增的 web 局部 `.light` 作用域、`qr-code` 布局 token，mobile `surface-card-plain` 颜色槽、`callout` 字号档、Android `top-app-bar-height` / `list-item-height`。web `display-sm / display / display-lg` 仍有壳层消费者（`approval-views.tsx`、`device-confirm.tsx`、`tabs.tsx`），不删。
- 防回退：`tokens.test.ts` 断言别名与 chart 槽不回到词表；`sigo/shell-visual-literal` 拦壳代码的任意 px 与字面色值（范围见 [README](./README.md#视觉值回退门)）。
