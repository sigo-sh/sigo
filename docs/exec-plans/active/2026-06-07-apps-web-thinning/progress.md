# 进度日志（按时间倒序）

## 2026-06-07 — 目标达成：8 个 catch-all 目录全部清空，apps/web = 薄壳 ✅

**结果**：`apps/web/src` 下 **components / constants / hooks / icons / modules / providers / stores / utils 全部消失**。新结构：
```
apps/web/src/
├── app/           # 薄壳全部内容
│   ├── i18n/ routing/ wallet/ observability/ state/ shell/   # app-shell（D-E 语义分组）
│   ├── layout/    # 全局 layout（原 modules/layout）
│   ├── trade/     # 交易页装配（原 modules/perpetuals 删剩的 live 壳，消费 @sigla/perps）
│   ├── auth/      # Enable Trading 签名 provider（原 modules/wallet）
│   ├── funding/ settings/    # 原 modules/{funding,settings}
│   └── assets/icons/         # 原 icons/（25 live）
├── routes/ common/ config/ locales/ style/ types/   # 路由 + 基础设施 + 静态（不在 8 目录清理范围）
└── router.tsx routeTree.gen.ts AppRoot.tsx index.html App.css
```

**做法分批**：
1. **Batch D0 + orphan 清扫**：可达性分析删 297 runtime orphan + 232 死图标 + ~24 孤儿测试（详见下一条）。
2. **modules/perpetuals → app/trade + app/shell**：整树移动（0 逃逸相对路径），Error→app/shell；全局重写 `@/modules/perpetuals/`→`@/app/trade/`。
3. **Batch S（app-shell 重组）**：34 文件 + icons 按职责落 `app/{i18n,routing,wallet,observability,state,shell,assets}`；`cn` 去重到 `@sigla/uikit`；修跨子目录相对 import（改 @/ 别名）+ macOS 大小写冲突（`error.ts`→`errorMessage.ts` 避让 `Error.tsx`）。
4. **modules/{funding,settings,wallet,layout} → app/{funding,settings,auth,layout}**：整树移动 + 别名重写；`modules/` 目录删除。

**验证（全绿）**：
- `vite build`（web）✅ **成功，预渲染 9 页含交易页 `/trade/BTC-USDC` 等**——app 能构建能渲染。
- raw `tsc -b` 错误维持 22（全既有：uikit/chart 15 + services stub + layout/analytics 既有 TD），**无任何 TS2307**。
- typecheck baseline gate ✅（88 frozen，重新快照——文件移动打乱行号，项目既定补救）。
- eslint baseline gate ✅（212 frozen；新增违规全是既有违规随文件改路径，**无跨包/边界/循环规则触发**=架构边界未破）。
- apps/web 测试 94 passed / 1 pre-existing fail（AppAuthProviders，git stash 验证 HEAD 同样失败）。

**关键决策（自主拍板，记录备查）**：
- **app-only 不下沉 shared-kernel/uikit**：没有任何 package 会 import apps/web（依赖方向不允许），把 app-shell 搬进 shared-kernel 是无消费者的多余间接（YAGNI）→ app-only 一律留 app（重组到 app/），仅 `cn`（uikit 已有）去重。
- **交易页装配留 app 不进 @sigla/perps**：@sigla/perps ui 组件零 i18n，而 FavoriteBar/SymbolSelector/chart 依赖 app i18n；按 ADR-0010「整页/装配归 app」留 app/trade（app 把 SymbolSelector 注入 perps switcher slot）。
- **Batch P 的「strategy/TWAP/平仓 parity 缺口」实为 orphan**：可达性证明这些旧富 UI 早已不可达（被 @sigla/perps 面板取代），直接删除而非重建——modules/perpetuals 大头是死码。
- **trade-core 本期保留**（D-002）：app/auth + app/trade 的 useUniverse/useAccountSummary 仍经 trade-core，记为 app/trade/AGENTS.md 技术债，待签名层收敛。

**未做（超出本计划 / 需 live 验证）**：trade-core 签名层收敛到 @sigla/account、TradingView K线迁 @sigla/perps、testnet 全功能回归（需大佬跑 dev app + testnet）。

## 2026-06-07 — Batch D0 + 大规模 orphan 清扫（里程碑：raw tsc 660→22）

**核心手法**：写可达性脚本（`/tmp/reach.mjs`）从真实入口（router.tsx / routeTree.gen.ts / routes/** / AppRoot.tsx）做静态 import 传递闭包，找出 runtime-orphan 文件。**结果惊人：410 个 runtime 文件里 297 个 orphan，其中 245 个在 modules/perpetuals**——旧栈 293 文件只有 ~48 个还接在 live app 上。

**已删（全部经可达性 + 自查双重确认，无 live import 受损）**：
- **死图标 232 个**（icons/ 257→25）：复核引用机制仅 `import x from "@/icons/*.svg"`，无动态/sprite/CSS-url/public 副本。
- **runtime orphan 292 个**（排除 5 个 ambient .d.ts）：含 modules/perpetuals 旧栈 245（position/strategy/createOrder/tpsl/trailingStop/旧 stores 等）、旧架构遗留 stores（user/interface/spot）、common/api、旧 utils（funcs/ws-helpers/getTranslations/sign/leverageFormat/standaloneKlineRoute/dialogManager）、旧 hooks（useReversePositionV2/useActiveChains/useSignMessage/useFingerprint/useVisibilityAwareInterval）、components（Empty/Form/Link/Table/RatioSlider/Trans/NumberInput）、assets/js/tradingview 旧 datafeed 孤岛等。
- **死码**：utils/vconsole.ts、constants/risk-control.js（自查 0 引用）。
- **孤儿测试 ~24 个**：测已删死码的（funcs/NumberInputCore/旧 createOrder/wsBuffer/useLiqPrice readFileSync guard/tests/bignumber 等）。

**验证**：
- raw `tsc -b` 错误 **660 → 22**；22 条全部既有（15=uikit/chart recharts 类型既有、1=packages/services 空 stub、6=live layout/analytics 既有 TD：CTAReady 陈旧路由 / LangSwitch / analytics）。**无任何 TS2307「找不到模块」**=删除未断任何 live import。
- apps/web 测试 **94 passed / 1 failed**；唯一 fail = AppAuthProviders「mainnet appId 回退」，git stash 验证 HEAD 上**完全相同失败**（env 依赖既有 debt，非本轮引入）。

**modules/perpetuals 现状**：293 → 35 文件（28 runtime + tests + css + AGENTS.md）。live 残留 = 交易页装配层：TradePage / TradeLayout / FavoriteBar / SymbolSelector(7) / tradingview 图表(7) / 几个 page hooks(useUniverse/useAccountSummary/useSymbolSelector/useReadyAddress/useSymbolKeyboardNav) / coinFavorites store / tradePairUrl。

**catch-all 目录现状**（orphan 已清，剩基本是 live app-shell）：
- components 3（DeeplinkDialog/Loading/Spinner）｜constants 8｜hooks 10｜providers 1（UIKitLocaleProvider）｜stores 2（global/theme）｜utils 11｜icons 25
- 关键判断：**没有任何 package 会 import apps/web（依赖方向不允许）**→ 这些 app-only 文件搬进 shared-kernel/uikit 是无消费者的多余间接（YAGNI）。决策：app-only → 留 app（Batch S 重组到 app/）；仅真去重项（cn→uikit 已有、Spinner→uikit 已有）collapse。

**下一步**：
1. 把 modules/perpetuals live 残留迁到 `apps/web/src/app/trade/`（ADR-0010：整页/页面装配归 app）→ 清空 modules/perpetuals。
2. Batch F/E/G：funding/wallet/settings。
3. Batch S：catch-all app-shell 重组到 `apps/web/src/app/`，删空目录。

## 2026-06-07 — 计划起草 + D-E 决策

- umbrella 计划成形（plan.md）；D-E 已定 = app-shell 残留重组到 apps/web/src/app/，8 个 catch-all 目录全部消失。
