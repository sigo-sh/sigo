# apps/web → 薄壳：完整迁移计划（umbrella）

> **✅ 主目标已达成（2026-06-07）**：8 个 catch-all 目录（components/constants/hooks/icons/modules/providers/stores/utils）**全部清空**，`apps/web/src` 现为薄壳（`app/` + `routes/` + `common/` + `config/` + 静态 + 入口）。验证全绿（vite build 预渲染交易页、raw tsc 660→22 全既有、两 baseline gate 绿、web 测试 94 passed/1 既有）。详见 `progress.md` 顶条。
> **残留（需 live 验证 / 后续）**：trade-core 签名层收敛到 @sigla/account、TradingView K线迁 @sigla/perps、testnet 全功能回归。
>
> **性质**：总览（umbrella）计划。把「让 `apps/web` 回到蓝图定义的薄壳」拆成可独立 ship 的 batch，按依赖排序、标风险/闸门。
> **不重复 perps 交易页 cutover**——那是已在跑的 [`active/2026-06-07-p2-perps-cutover`](../2026-06-07-p2-perps-cutover/plan.md)，本计划把它作为 **Batch P** 引用。
> **蓝图依据**：`CONTEXT-MAP.md`「物理映射」+ ADR-0007（context-per-package 垂直切片）/ 0008（共享 WS）/ 0010（context ui 内部分层与页面边界）。
> **硬约束**：strangler-fig（先 parity → 切 → 验 → 才删，绝不 delete-first）；context 包 `domain/application/infrastructure` 三层 react-free；最小变更（无关 dead code 只报告不删，除非是本次改动制造的孤儿）。

---

## 0. 目标末态（蓝图定义的「薄壳」）

`apps/web` 完工后**只**剩这些壳职责：

- **路由**：`routes/`（TanStack Router）、locale 路由、`router.tsx`、`routeTree.gen.ts`
- **全局 layout**：`modules/layout/`（Header / AccountPopover / 全局壳）
- **providers 组合**：把各 context 的 provider + Privy + QueryClient + i18n + theme 串起来
- **跨 context 拼页**：交易页 = perps 面板 + （后续）portfolio 摘要 + account 按钮；整页/路由不进包
- **app-shell 横切**：i18n（react-intl）、analytics（GA）、wallet connect（Privy embedded/external）、deeplink/webBridge、theme、app 级 config

**所有业务（perps/spot/...）+ 通用 UI 原语 + 无状态技术基座 全部不在 `apps/web`**。

### 当前差距（2026-06-07 实测）

| 还压在壳里 | 行数 | 归宿 | 本计划 batch |
|---|---:|---|---|
| `modules/perpetuals/`（含 strategy/TWAP、平仓、SymbolSelector） | 30,499 | `@sigla/perps` ui/（补 parity 后删旧） | **P**（=P2 plan，需扩） |
| `modules/wallet/`（TradeCoreProvider/useTradeCore） | 1,171 | `@sigla/account` + 随 trade-core 退役 | **E** |
| `modules/funding/` | 248 | `@sigla/perps`（funding 折入 perps） | **F** |
| `modules/settings/` | 440 | 决策：留 app or 拆 account | **G**（先决策） |
| `modules/layout/` | 1,605 | **留 app**（全局 layout = 壳职责） | — 不迁 |
| `components/`（Form/Table/NumberInput/…） | ~2,745 | `@sigla/uikit` / app-shell | **1** |
| `stores/` `hooks/` `utils/` `constants/` `providers/` 混合 | ~6,000 | uikit / shared-kernel / perps / spot / app-shell | **D0/1/2/3** |
| `icons/`（257 svg，审计 ~233 零引用） | — | 删死码 ~233 / live ~24→uikit | **D0/1** |

> **目标是把这 8 个 catch-all 目录尽量清空**（`components/ constants/ hooks/ icons/ modules/ providers/ stores/ utils/`）。逐目录末态见 §3.0。能清到什么程度：死码删、有包归宿的搬走、随旧栈死的随 Batch P 删——最终只剩**真·app-shell 残留**（i18n / 钱包连接 / analytics / theme / 路由，约 25 个 live 文件，蓝图明确归 app）。

---

## 1. 关键约束：两套并行栈 + 「残留与旧栈同生死」

迁移**不是**把 `modules/perpetuals` 整目录搬进 `features/perps/ui`——那会把旧依赖（`@sigla/trade-core`：SymbolEntity / PlaceOrderUseCase / EatingDepthCalculator，被 186 文件引）一起带进新包。实际是**两套并行栈**：

- **旧栈**（live 待退役）：`modules/perpetuals`(30.5k) + `@sigla/trade-core`(14k)
- **新栈**（目标）：`@sigla/perps`（domain/application/infrastructure 已整层迁完 + ui 已含 header/盘口/三表/下单表单）

`TradePage` 核心面板**已切新栈**；但 30k 里仍有新栈**无 parity** 的富功能挂在 trade-core 上：`position/`(11.4k)、`strategy`/TWAP(3.2k)、平仓流、完整 TPSL/trailingStop、SymbolSelector 旧 hooks。

### ⚠️ 「残留与旧栈同生死」——本计划最重要的排序铁律

`apps/web` 里若干「看起来能先搬」的碎片，**仍被旧栈消费**，先搬会断旧栈。实测耦合：

| 碎片 | 现消费者 | 结论 |
|---|---|---|
| `stores/perpetuals/*` | 旧 `modules/perpetuals` 47 处 + `hooks/useReversePositionV2` | **不能先搬**，随 Batch P 旧栈死才迁（且叠 TD-005：旧 shape→coin 主键重写） |
| `stores/spot/settings` | 旧 `modules/perpetuals` 3 处 | 随 Batch P 死才迁 spot |
| `providers/PerpetualsPublicWebSocketProvider` | 旧 perpetuals 的 ticker/funding/trailing 订阅 | 旧 WS，被 ADR-0008 shared-kernel transport 取代；**随旧栈删**，不迁 |
| `modules/wallet`（Enable Trading 签名） | layout（AppAuthProviders/CTAEnableTrading）+ settings | P2 决策 D-002：**本期保留**（签名仍经 hyperliquid-auth→trade-core） |

→ 因此**真正能「现在就 ship」的只有 Batch 1**（与业务无耦合的技术基座）。Batch 2/3 的 perps/spot 碎片被旧栈钉死，必须排在 Batch P 之后。

---

## 2. 依赖图与 ship 顺序

```
Batch D0 删死码(vconsole/risk-control/~233 死图标)  ── 零风险，立即做（自查后）
Batch 1  技术基座下沉(uikit/shared-kernel)+icons live ── 无耦合，可立即 ship，headless 验证
   │
Batch P  perps 交易页 cutover (=P2，需扩)     ── live-gated，长线，删 modules/perpetuals 大头
   │         └─ 扩项：strategy/TWAP parity、平仓流、SymbolSelector 归属、TPSL parity
   ├──► Batch 2  perps 碎片归位(stores/perpetuals 等 → @sigla/perps)   旧栈死后
   ├──► Batch 3  spot 碎片归位(→ @sigla/spot)                          旧栈死后
   └──► Batch E  modules/wallet 退役(签名层 → @sigla/account)          trade-core 收敛时
Batch F  modules/funding → @sigla/perps        ── 半独立(1 消费者=layout)，可 Batch P 中后期
Batch G  modules/settings 决策 + 落位          ── 先决策
Batch S  app-shell 残留 → apps/web/src/app/    ── 待 D0/1/2/3/P/E/F 搬完，消灭 catch-all 目录
Batch 8  apps/web 末态校验                      ── 收尾
```

可并行：**Batch D0 + Batch 1 现在就能起**，与 Batch P 互不阻塞。Batch S 最后做（其余批次先把可搬的搬走，剩纯 app-shell 才重组）。

---

## 3.0 八大目录逐目录末态（大佬要的「全清」对照表）

> 数据源：2026-06-07 全仓存活审计 + 自查 grep 复核。**⚠️ agent 审计的 LIVE/DEAD 不尽信**——已实测纠正：`stores/{global,interface,theme,user}` 被 agent 误判 DEAD，实为 live app-shell（user 29 引 / interface 16 / theme 10 / global 7）。**任何 mass-delete 前逐文件自查引用**。

| 目录 | 删死码（D0） | 搬走（→包） | 随 Batch P 死 | app-shell 残留（留 app） | 能清到 |
|---|---|---|---|---|---|
| **icons/** | ~233 死 svg | live ~24 → uikit | — | — | **~100%（目录消失）** |
| **components/** | — | Form/Table/Link/Loading/RatioSlider/Spinner/NumberInput → uikit | （旧 perps 专用的随之死） | DeeplinkDialog/Empty/Trans（i18n+壳） | 高 |
| **utils/** | vconsole | funcs/env/error/assets/ws-helpers → shared-kernel；cn → uikit；leverageFormat/standaloneKlineRoute → perps | — | analytics/deeplink/webBridge/dialogManager/notificationSound/dateFnsLocale/getTranslations/sign | 中 |
| **hooks/** | — | useDevice/useActiveChains/useVisibilityAwareInterval → shared-kernel；useResizable{H,W} → uikit；useReversePositionV2 → perps | — | useTranslation(99 引)/useNavigate/useLocalizedPath/useDeeplink/useEmbeddedWallet/useExternalWallet/useSignMessage/useDateFnsLocale/useFingerprint | 中 |
| **stores/** | — | perpetuals/* → perps（Batch P+TD-005）；spot/settings → spot | （perpetuals/* 的旧消费者） | global/interface/theme/user（壳全局态） | 中 |
| **constants/** | risk-control.js | trade → perps；spotStorage → spot；wallets → shared-kernel | — | ui/ui-v2/customEvents/onboarding/fingerprint/languages/routing | 中 |
| **providers/** | — | — | PerpetualsPublicWebSocketProvider（旧 WS，ADR-0008 取代） | UIKitLocaleProvider | **~100%** |
| **modules/** | — | perpetuals → perps（Batch P）；funding → perps（F）；wallet → account（E） | — | layout（全局壳，留 app） | 仅剩 layout |

**结论**（D-E 已定 = 残留重组到 `app/`）：**8 个 catch-all 目录全部消失**。死码删（D0）、有包归宿的搬走、随旧栈死的随 Batch P 删、app-shell 残留重组进 `apps/web/src/app/`（Batch S）。`apps/web/src` 末态 = `app/`（壳）+ `routes/` + `modules/layout/` + `locales/` + 根文件（router/AppRoot/App*）。

## 3. Batch 明细

### Batch D0 — 删现成死码（🟢 零风险，大佬已授权「尽量清理」，可立即做）

> 项目默认「死码只报告不删」；大佬本轮明确「尽量清理」=授权删除。**仍须 mass-delete 前逐文件自查零引用**（agent 审计有误判前科）。

- [ ] **icons/ 死码**：审计报零引用 ~233/257。**先复核引用机制完整性**（确认除 `import x from "@/icons/*.svg"` 外无 CSS url()/public/动态拼名/仓外引用）→ 删旧架构家族（`website-*`/`xp-*`/`airdrop-*`/`vip-*`/`points*`/`badge_*`/`referral*`/`liquidity-rewards*`/`social-*`/`ranking-*`/`numbers/*`/`number-*`/`coins/*` 等）+ 其余确认零引用者
- [ ] **utils/vconsole.ts**（自查 0 引用 ✅）
- [ ] **constants/risk-control.js**（自查 0 引用 ✅）
- [ ] 验证：typecheck/lint/test 全绿、dev server 起、vite build 无丢资源告警

### Batch 0 — 锁决策（无代码）

落到本目录 `decisions.md`：

- [ ] **D-A**：`common/{api,apiTypes,queryClient}.ts` 归宿。`api.ts` 是旧架构时代 REST（VIP/收藏/资金费率）——先 grep 存活度：若仍被用，归 shared-kernel or 新建薄 data 适配；`queryClient` 单例倾向**留 app**（app 组合 providers 的一部分），不强进 shared-kernel。
- [ ] **D-B**：`stores/interface.ts`（服务器元数据/币种列表/链信息）= shared-kernel 还是 perps？探子建议 shared-kernel，但「币种列表」疑似 perps universe，**需看字段实测**再定。
- [ ] **D-C**：`modules/settings` 归宿（见 Batch G）。
- [ ] **D-D**：SymbolSelector 末态归属——ADR-0010「整页不进包」+ `MarketHeaderView` 已留 `switcher` slot：倾向 **app 注入**（app 拼装层）or `@sigla/perps/ui`。Batch P 内定。
- [x] **D-E（已定 2026-06-07）**：app-shell 残留**重组到 `apps/web/src/app/` 壳结构**——catch-all 目录（utils/hooks/stores/constants/providers）全部消失，代码按职责落 `app/` 子目录。见 Batch S。

### Batch 1 — 技术基座下沉（🟢 低风险，可立即 ship，headless 验证）

> 与业务零耦合。**先 grep 每个文件存活度**——旧架构时代遗留多，dead 的只报告不搬（最小变更）。

**1a → `@sigla/uikit`**（纯 UI 原语 + 共享图标资源）
- [ ] `components/{Form,Link,Loading,RatioSlider,Spinner,Table}.tsx`、`components/NumberInput/`、`utils/cn.ts`、`hooks/useResizable{Height,Width}.ts`
- [ ] **icons/ live ~24 个** → `@sigla/uikit`（共享 svg 资源；删完 D0 死码后这批是 icons/ 仅剩，迁完目录消失）。app 引用改 `@sigla/uikit` 资源路径
- [ ] 注意：`components/{Empty,Trans}.tsx` 按 D-E 处理（依赖 app i18n/account 状态，属 app-shell 残留）

**1b → `@sigla/shared-kernel`**（无状态跨 context 技术基座）
- [ ] `utils/{funcs,assets,env,error,ws-helpers}.ts`、`hooks/{useDevice,useActiveChains,useVisibilityAwareInterval}.ts`、`types/{api.types,symbol.types}.ts`
- [ ] `constants/wallets.ts`（链配置/wagmi）→ shared-kernel network 域
- [ ] ⚠️ `funcs.ts` 的 `toThousandString/toPrecisionString` 是 TD-002 的违规源（绕过 SymbolEntity 格式化）——搬时**不顺手重构**，只挪位；TD-002 收敛另案

**验证**：`pnpm typecheck` 净增 0、`pnpm lint`（边界规则）、各包 test 全绿。**无需跑 app/testnet**。

### Batch P — perps 交易页 cutover（🔴 live-gated，长线）= 扩 P2

> **主体 = [`active/2026-06-07-p2-perps-cutover`](../2026-06-07-p2-perps-cutover/plan.md)**。当前进度：Phase A 读迁移完成、B1（calculators/MarginService/实体）完成、B2 footer+杠杆已接；剩 B2 TP-SL/滑点/TIF parity、B3/B4 删旧写簇、Phase C 删 trade-core perps 孤儿 —— 均 live-gated。

**P2 计划未枚举、但「删 modules/perpetuals」必须补的 parity 缺口**（建议追加进 P2 plan）：
- [ ] **平仓流**：旧 `useCreateOrder` + 平仓对话框仍走旧 account 流（progress.md 已记）→ 迁 @sigla/perps
- [ ] **strategy / TWAP**（3.2k）：@sigla/perps **无 parity**（只有 order-type 枚举）→ 需在新栈重建或显式判废
- [ ] **SymbolSelector**：旧 hooks 仍引旧 account；按 D-D 定末态（app 注入 / perps ui）
- [ ] **TPSL / trailingStop 完整 parity**（B2）
- [ ] 全部 parity + testnet 验证后 → **删整个 `modules/perpetuals` + trade-core perps 孤儿**（收敛 TD-016 写部分 / 关 TD-018）

**验证**：dev app + testnet 完整下单矩阵（限价/市价/止损/TPSL/杠杆/reduceOnly/TWAP/平仓）无回归。

### Batch 2 — perps 碎片归位 → `@sigla/perps`（🟡 闸门：Batch P 旧栈死后）

- [ ] `constants/{trade.ts,risk-control.js}`、`utils/{leverageFormat,standaloneKlineRoute}.ts` → perps（domain/ui 按 react-free 铁律分层）
- [ ] `hooks/useReversePositionV2.ts` → `perps/ui/hooks`
- [ ] `stores/perpetuals/*` → `perps/ui/stores`（**叠 TD-005**：顺带旧 `currentSymbol:"ETHUSDC"` shape → `coin` 主键 PerpMarket 重写）
- [ ] `providers/PerpetualsPublicWebSocketProvider` → **不迁，随旧栈删**（ADR-0008 已被 shared-kernel transport 取代）

### Batch 3 — spot 碎片归位 → `@sigla/spot`（🟡 闸门：Batch P 旧栈死后）

- [ ] `stores/spot/settings`、`constants/spotStorage.ts` → spot
- [ ] 注意 spot 目前是 seed 包（仅 domain）；这些碎片落 `spot/ui`，但 spot 整页/路由是后续产品功能（非本计划）

### Batch E — `modules/wallet` 退役（🟡 闸门：trade-core 签名层收敛）

- [ ] Enable Trading 签名当前经 `modules/wallet`(useTradeCore) + hyperliquid-auth→trade-core；`@sigla/account` 已有 `useTradingGate.enableTrading()` parity
- [ ] 把 layout（AppAuthProviders/CTAEnableTrading）+ settings（WalletSection/BuilderFeeSection/useSwitchNetwork）切到 `@sigla/account` → 删 `modules/wallet`
- [ ] ⚠️ P2 的 D-002：**trade-core 本期不全删**；本 batch 是「签名层收敛」后续任务，可能跨到 P3

### Batch F — `modules/funding` → `@sigla/perps`（🟡 半独立）

- [ ] funding 折入 perps（蓝图）；唯一消费者 = `modules/layout/layout.tsx`（1 处）
- [ ] 迁 `modules/funding/{components,hooks}` → `perps/ui`，layout 改引 `@sigla/perps`
- [ ] 可在 Batch P 中后期做（不强依赖全栈 cutover）

### Batch G — `modules/settings` 落位（先决策 D-C）

- [ ] settings 无对应 context。倾向：**整页留 app**（`routes/$locale/settings.tsx` 已是 app 路由），仅把其中 BuilderFee/网络切换的**签名调用**随 Batch E 切到 @sigla/account
- [ ] 决策后落位（多半「不迁页面，只换底层依赖」）

### Batch S — app-shell 残留重组到 `apps/web/src/app/`（🟡 D-E 已定；消灭 catch-all 目录）

> 在 D0 删死码 + Batch 1/2/3/P/E/F 搬走可搬的之后，把剩余 live app-shell 文件从 `utils/hooks/stores/constants/providers` 重组进结构化的 `app/`，原 catch-all 目录随之删除。**纯位移+改 import，不改逻辑**（最小变更）。

建议目标结构：
- [ ] `app/i18n/`：useTranslation、getTranslations、dateFnsLocale、useDateFnsLocale、languages、Trans、UIKitLocaleProvider
- [ ] `app/providers/`：app 级 provider 组合（Privy/QueryClient/theme/locale 串装）
- [ ] `app/observability/`：analytics
- [ ] `app/wallet/`：useEmbeddedWallet、useExternalWallet、useSignMessage、sign
- [ ] `app/routing/`：useNavigate、useLocalizedPath、useDeeplink、deeplink、routing、DeeplinkDialog、webBridge
- [ ] `app/state/`：stores/{global,interface,theme,user}
- [ ] `app/shell/`：Empty、Loading、dialogManager、notificationSound、customEvents、onboarding、fingerprint、useFingerprint、ui、ui-v2 等壳杂项
- [ ] 删空的 `components/ constants/ hooks/ providers/ stores/ utils/`（确认已空）
- [ ] 验证：typecheck 净增 0、lint、test、dev server 全功能无回归

### Batch 8 — apps/web 末态校验（收尾）

- [ ] `apps/web/src` 仅剩：`app/`（壳）+ `routes/` + `modules/layout/` + `locales/` + 根文件（`router.tsx`/`routeTree.gen.ts`/`AppRoot.tsx`/`App.css`/`index.html`/`*.d.ts`）
- [ ] 8 个 catch-all 目录（components/constants/hooks/icons/providers/stores/utils + modules 内 perpetuals/wallet/funding/settings）全部消失，modules 仅剩 layout
- [ ] 行数从 ~38k 降到目标量级（壳 + layout，估 <6k）
- [ ] dev server 起、全功能无回归
- [ ] 更新 `CONTEXT-MAP.md`「落地状态」+ tech-debt-tracker（TD-005/006/016/018 终态）

---

## 4. 验证（每 batch + 收尾）

- [ ] `pnpm typecheck` 净增 0（TD-015 既有 15 条不计）
- [ ] `pnpm lint` 全绿 + context 边界规则（跨 context 只 import index / 三层 react-free）生效
- [ ] 各包 `test` 全绿
- [ ] live-gated batch（P/2/3/E）：dev app + testnet write-then-run 无回归
- [ ] 删旧码后 dev server 仍起、交易页全功能无回归

## 5. 风险与边界

- **最大风险**：Batch P 的 strategy/TWAP + 平仓 parity——新栈现无对应，是「删 modules/perpetuals」的真正长尾，不能漏。
- **不做**：trade-core 签名层本期不全删（D-002）；spot/vaults/staking/funds/portfolio 的整页/路由是产品功能建设，非本「搬迁」计划。
- **最小变更**：搬运中遇到的旧架构历史 dead code（TD-002/005/006 等）只报告/按既有 TD 收敛，不在搬运 commit 里顺手重构。

## 6. 完成动作

- [ ] 各 batch 完成即勾 checkbox + 记 `progress.md`
- [ ] 全部完成 → `git mv active/2026-06-07-apps-web-thinning completed/`，更新 tech-debt-tracker + CONTEXT-MAP 落地状态
