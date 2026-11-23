# pages/trade — 交易页装配 + 渲染层

## 定位（ADR-0026 统一 surface + ADR-0049 JSX 回壳后）

这里是 **apps/web 的「交易页装配 + 渲染层」**——按 ADR-0010/0026 整页拼装住 app；按 ADR-0049，交易页全部 web JSX 渲染器（下单表单 / 持仓 / 盘口 / K线 / 历史等）也住这里，消费 `@sigla/perps` / `@sigla/spot` / `@sigla/outcome` 的 **`.` 门 headless 内核**（hook / entity / store / calculator），按 `kind` 槽位化组装进 `UnifiedTradeSurface`。业务逻辑 / 公式 / 校验 / calculator 在 `contexts/perps` 等 context 包，不在这里。

## 目录（按域分子目录）

```
pages/trade/
├── TradePage.tsx              # 路由 component：coin → kind → UnifiedTradeSurface（ADR-0024/0025/0026）
├── UnifiedTradeSurface.tsx    # 统一装配壳（ADR-0026 修订）：一份常驻响应式布局 + kind 槽位 + kind 绑定件
├── tradeSlots.tsx             # 槽位表：kind → 响应式布局各槽内容（纯函数，不引 kind 分支 hooks）
├── CompactTradeChrome.tsx     # compact 专属行情头 / perps 盘口与成交 adapter
├── MobileOrderBar.tsx         # 跨 order-form/market-data 的移动端下单抽屉装配
├── OrderConfirmDialog.tsx     # chart/order-form 共用的下单确认弹窗
├── OrderConfirmFrame.tsx      # perps / spot 下单确认弹窗共用骨架（费用段 / gas 脚注 / 不再提示 / CTA）
├── tradeSurfaceStore.ts       # kind 绑定件 → 共享 chart host 的发布通道（ADR-0085 D7；跨 chart/spot/outcome 共享故上提到区块根）
├── chase-lifecycle/            # 根装配器消费的浏览器 Chase 生命周期绑定
├── order-form/                 # 下单区渲染（PerpsOrderForm + order/ 各订单类型输入面板）
├── market-data/                # 行情区渲染（盘口/成交/账户摘要/FavoriteBar）
├── chart/                     # K线（TradeChartHost 常驻宿主 + PerpChartBinding 绑定件，platform-bound 绑 charting-library）
├── layout/                    # 单一稳定响应式布局树 + 交易 surface 专属 1000/1001 mode seam
├── spot/  outcome/            # spot / outcome kind 的专属面板
├── document-title/            # 路由 SEO + 实时浏览器标题同步
├── routing/                   # trade URL 解析（定位串分类归 kernel `classifyTradeLocator`）与 URL↔store adapter
├── market-selector/            # 市场选择器（读模型 → Selector Facets 适配 + 渲染；分类/搜索/排序归 @sigla/market-selector，ADR-0142）
└── orderBookMarketConfig.ts   # 盘口市场配置
```

**账户活动面板不在本区块**：持仓 / 挂单 / 历史 / 余额各 tab 及平仓、TP/SL、保证金、杠杆、Chase 输入等弹窗与提交绑定，
已上提到 `apps/web/src/account/components/account-activity/`（交易页与 Portfolio 共用同一块面板；页面区块禁互引，
共享件落跨页 `account/` 桶）。本区块经 `@/account` 门消费 `AccountActivityView`，下单区仍直接复用其中的杠杆 / Chase / 提交件。

## 装配分层（ADR-0026 修订）

`TradePage` 只解析 kind；`UnifiedTradeSurface` **稳定渲染一份 `ResponsiveTradeLayout`**（槽位内容按 kind 取），共享外壳（ResponsiveTradeLayout / AccountActivityView / SymbolSelectorTrigger / URL sync）只写一次。

**chart 槽的 React 树位置必须恒定，不进任何 kind 分支**：TradingView 跑在 iframe 里、reparent 即重载，图表容器的 React 树位置必须恒定（ADR-0085 D7）。各 kind 的 hooks 走**条件渲染的绑定件**（`PerpChartBinding` / `SpotChartBinding` / `OutcomeChartBinding`，除 perp 的快捷下单浮层外不渲染东西），经 `tradeSurfaceStore` 把符号 / 叠加层 / 就绪度发给 `TradeChartHost`；未就绪的 guard 只能**盖遮罩**，不能整页 return。

## 新文件落哪（ADR-0049/0052）

web JSX 渲染器落本目录对应域子目录（测试 colocate）；headless 逻辑（状态机 / 派生 / 提交编排核心）落 `contexts/<ctx>` 的 `headless/`，本目录只做 binding + 渲染。跨域共享件上提到本区块根；跨页共享件落 `account/`。

## 规则

1. **业务逻辑委托 `@sigla/perps` 等包**：下单 / 保证金 / PnL / 盘口聚合一律调包的 headless 出口，本目录不写金融公式 / 校验；只有纯格式化（`toFixed` / 单位切换）可留渲染层。
2. **app 注入 shell runtime**：路由、theme、lang、导航回调、toast binding。（图表加载占位**不在其列**——它归 `@sigla/widgets` 自己，壳不再传 fallback，传裸元素会漏掉 `bg-card absolute inset-0` 变成一块黑。）
3. **不做整页 loading 遮罩。** 「market 还没解析出来」是**过渡态**，面板必须自己容忍 market 为 `undefined`、值渲 `—`（与「已就绪但数据未到」同一口径，页面只发生一次变化 = 值填入，无二次跳变）。曾经用 `useActiveMarketOrThrow` 把这一态定义成非法 → 面板全有或全无 → 只能拿空槽位 + 整页 logo 兜，用户因此连看**两次** loading（文档级 `BootFallback` 一次、这里一次，实测窗口 ~1.17s）。`TradeSurfaceGuard` 现在只剩**终态**（`empty`）分支。行情条/盘口/下单表单均已改造：下单表单的 market 只取自下单票 context（与 ticket 同源同快照，不另订活跃市场 store，结构上不撕裂），票未发布时铺 disabled 卡（`PerpsOrderFormPending`，SIGLA-1087）。闸：`e2e/specs/trade-surface-no-loading-mask.spec.ts`。
4. **市场名/币种标签从 coin 串取，别等 entity。** `useActiveCoin()` 比 `useActiveMarket()` 早到，`ETH-USDC`、`SIZE (ETH)` 这类标签第一帧就能印。但**精度/杠杆/tick size 只能来自 market**——缺 market 时渲 `—` 并禁用交互，**禁止编默认数字去凑**（金融算术硬规则）。
