# 逐仓公式整理与实现核对

> 来源：产品文档 6.1 逐仓公式。本文按前端实现可核对的粒度重新整理。

## 1. 账户资产

账户类公式本身不变，但所有计算都需要包含逐仓仓位影响。包括但不限于：

| 指标 | 处理要求 |
| --- | --- |
| 账户未实现盈亏 | 需要包含逐仓仓位未实现盈亏 |
| 账户已实现盈亏 | 需要包含逐仓仓位已实现盈亏 |
| 账户净值 / 动态权益 | 需要包含逐仓仓位产生的已实现盈亏、未实现盈亏、手续费、资金费 |
| 账户余额 / 静态权益 | 需要包含逐仓仓位产生的已实现盈亏、手续费、资金费，不含未实现盈亏 |
| 账户冻结资产 | 需要包含逐仓冻结资产，即保证金、手续费、开仓亏损、平仓亏损 |
| 可用保证金 | 需要减去逐仓仓位占用的保证金和冻结资产 |
| 可转出保证金 | 需要减去逐仓仓位占用的保证金和冻结资产 |

## 2. 仓位保证金

| 名词 | 单位 | 公式 | 精度 / 备注 |
| --- | --- | --- | --- |
| 初始保证金 | 保证金币种 | `初始保证金 = 开仓均价 * 持仓数量 / 杠杆` | 结果精度与保证金精度一致，向下取整 |
| 逐仓调整保证金 | 保证金币种 | `调整保证金 = sum(逐仓转入保证金) + sum(逐仓转出保证金)` | 转出保证金为负值；逐仓资金费需同步影响调整保证金；部分平仓时按 `平仓数量 / 持仓数量` 比例释放调整保证金 |
| 仓位保证金 | 保证金币种 | `仓位保证金 = 初始保证金 + 调整保证金` | 无特殊备注 |

## 3. 逐仓可转出保证金

```text
逐仓可转出保证金 =
  max(
    0,
    min(
      仓位保证金 - 维持保证金 - 平仓预计手续费,
      仓位保证金 + 未实现盈亏 - 预言机价格 * 持仓数量 / 杠杆
    )
  )
```

字段拆解：

| 字段 | 公式 |
| --- | --- |
| 维持保证金 | `持仓数量 * 预言机价格 * 维持保证金率 - 维持保证金速算额` |
| 平仓预计手续费 | `持仓数量 * 预言机价格 * taker 手续费率` |
| 多仓未实现盈亏 | `(预言机价格 - 多仓开仓均价) * 多仓持仓数量` |
| 空仓未实现盈亏 | `(空仓开仓均价 - 预言机价格) * 空仓持仓数量` |

维持保证金速算额：

```text
第 1 档速算额 = 0
第 N 档速算额 =
  上一档最大持仓价值 * (当前档维持保证金率 - 上一档维持保证金率)
  + 上一档维持保证金速算额
```

精度：结果精度与保证金精度一致，向下取整。

## 4. 调整杠杆展示金额

### 4.1 降低杠杆需要增加的保证金

```text
逐仓增加保证金 =
  abs(
    min(
      0,
      开仓均价 * 仓位数量 / 原杠杆
      + 调整保证金
      - 开仓均价 * 仓位数量 / 选中的杠杆
    )
  )
```

含义：降低杠杆时，如果原仓位保证金不足以覆盖新杠杆下所需初始保证金，则差额需要转入。

精度：结果精度与保证金精度一致，向下取整。

### 4.2 提高杠杆将减少的保证金

```text
逐仓减少保证金 =
  max(
    0,
    开仓均价 * 仓位数量 / 原杠杆
    + min(0, 调整保证金)
    - 开仓均价 * 仓位数量 / 选中的杠杆
  )
```

含义：提高杠杆时，正的调整保证金不会因提高杠杆释放；负的调整保证金需要计入可释放初始保证金的计算。

精度：结果精度与保证金精度一致，向下取整。

## 5. 风险率

```text
风险率 =
  该合约的逐仓维持保证金
  / (该合约的逐仓仓位保证金 + 该合约逐仓的未实现盈亏)
```

字段拆解同逐仓可转出保证金中的维持保证金与未实现盈亏。

注意：

- 多仓风险率取多仓参数计算。
- 空仓风险率取空仓参数计算。
- 前端展示精度为小数点后两位，向下取整。
- 后端按未处理的原始计算值判断强平。

## 6. 预估强平价

```text
强平价格(多) =
  [
    多仓开仓均价 * (1 - 1 / 多仓杠杆)
    - (逐仓调整保证金 + 维持保证金速算额) / 多仓持仓数量
  ]
  / (1 - 维持保证金率)

强平价格(空) =
  [
    空仓开仓均价 * (1 + 1 / 空仓杠杆)
    + (逐仓调整保证金 + 维持保证金速算额) / 空仓持仓数量
  ]
  / (1 + 维持保证金率)
```

含义：当 `逐仓维持保证金 = 逐仓仓位保证金 + 逐仓未实现盈亏` 时，公式中的预言机价格即为预估强平价。

精度：结果精度与交易对价格精度一致，向下取整。

## 7. 破产价格

```text
破产价格(多) =
  强平触发时预言机价格 - 爆仓时剩余保证金 / 多仓持仓数量

破产价格(空) =
  强平触发时预言机价格 + 爆仓时剩余保证金 / 空仓持仓数量
```

字段拆解：

```text
爆仓时剩余保证金 =
  该合约的逐仓仓位保证金
  + 该合约的逐仓仓位爆仓时的未实现盈亏
```

注意：触发强平时预言机价格，需与计算逐仓未实现盈亏的价格保持一致。

## 8. 当前实现核对

| 公式 / 能力 | 当前实现 | 核对结论 |
| --- | --- | --- |
| 初始保证金 | `IsolatedMarginCalculator.initialMargin` | 公式一致，但没有按保证金精度向下取整 |
| 仓位保证金 | `IsolatedMarginCalculator.positionMargin`、`useIsolatedMargin`、`usePositionMargin` | 公式一致；`useIsolatedMargin` 统一前端基于最新 oracle 计算（不再读 `positionAsset.positionMargin` 作为兜底） |
| 维持保证金 | `IsolatedMarginCalculator.maintenanceMargin` | 速算额公式一致；使用 `starkExRisk / 2^32` 作为维持保证金率 |
| 逐仓可转出保证金 | `IsolatedMarginCalculator.withdrawableMargin`、`useIsolatedMargin` | 公式一致；前端 fallback 没有按保证金精度向下取整 |
| 降低杠杆增加保证金 | `marginIncreasedOnLeverageChange`、`DialogCrossValue` | 公式一致；`DialogCrossValue.formatMargin` 已按 `symbol.quoteCoinPrecision` `ROUND_DOWN` 向下取整 |
| 提高杠杆减少保证金 | `marginDecreasedOnLeverageChange`、`DialogCrossValue` | 公式一致；`DialogCrossValue.formatMargin` 已按 `symbol.quoteCoinPrecision` `ROUND_DOWN` 向下取整 |
| 风险率 | `IsolatedMarginCalculator.riskRate`、`RiskRateCell`、`useIsolatedMargin` | 公式一致；`useIsolatedMargin` / `RiskRateCell` 都以前端实时计算为准（不再消费 store 中的 `marginRate`） |
| 预估强平价 | `IsolatedMarginCalculator.estimatedLiqPrice`、`useIsolatedMargin`、`useLiqPrice`、`useIsolatedLiqPrice` | 主公式一致；所有入口（弹窗、持仓列、下单预估）都走同一 calculator，杠杆统一取 `Account.getEffectiveMaxLeverage`，不再读服务端 `liquidatePrice` |
| 破产价格 | 后端 `positionAsset.bankruptPrice` 类型存在 | 未看到前端逐仓破产价计算逻辑（当前不做） |
| 账户资产 / 可用保证金 | `AccountRiskService`、`useUserPrivateInfo` | 当前本地计算未显式区分逐仓仓位保证金与逐仓冻结资产，账户级指标以服务端 `availableAmount` / `collateral` 为准 |

## 9. 待确认问题

1. 维持保证金率字段是否统一使用 `starkExRisk / 2^32`？产品文档写的是“维持保证金率”，但代码没有使用 `maintenanceMarginRate` 字段。
2. 预估强平价的风险档位应按“当前预言机价格对应的持仓价值”选择，还是需要按“求出的强平价对应的持仓价值”迭代选择？
3. 前端是否必须自行计算账户级可用保证金，还是账户资产类指标全部以后端推送 / 接口结果为准？
4. 破产价格是否需要在前端展示或参与校验？如果需要，应优先使用后端 `positionAsset.bankruptPrice` 还是前端补公式？

## 10. 后端契约偏差与已知决策

> 这一节记录与 Swagger / 后端实际行为不一致或已与后端 owner 沟通确认过的差异，避免 review 过程中反复"复盘"已经定过的问题。下次扩展或 refactor 时请先看本节再动接口字段。

### 10.1 `setMarginMode`（保证金模式切换）

| 项 | Swagger 文档 | 实际后端要求 | 实现位置 |
| --- | --- | --- | --- |
| 请求体 `marginMode` | enum 字符串 `"CROSS" \| "ISOLATED"` | 接受 enum 字符串（与 swagger 一致） | `HttpAccountRepositoryV2.setMarginMode` |
| EIP-712 typed data 内 `marginMode` | swagger 未约束 | **uint8（0 = CROSS, 1 = ISOLATED）**，与 L2 合约一致 | `useMarginMode` 内 `marginModeToUint8` |

**结论**：HTTP 请求体走字符串编码，链上签名走 uint8 数字。这是后端 owner 与合约商议后的约定，**与 swagger 描述不冲突但 swagger 没明示链上签名格式**。后续后端补充文档前，前端不要把 `marginMode` 在 typed data 里改回字符串，否则 L2 校验会拒绝。

### 10.2 `adjustIsolatedMargin`（逐仓调整保证金）

| 项 | Swagger 文档 | 实际后端要求 | 实现位置 |
| --- | --- | --- | --- |
| `l2Nonce / l2ExpireTime / l2Signature / signer` | required | **当前后端不强制校验**，无签名亦可成功调用 | `HttpAccountRepositoryV2.adjustIsolatedMargin`、`useAdjustMargin` |

**结论**：当前实现按"无 L2 签名"调用即可正常生效，与 swagger 表述不一致但**与线上后端实际行为一致**。后续若后端加上强校验，需要参照 `setMarginMode` 流程在 `useAdjustMargin` 内补 EIP-712 签名分支并扩展 DTO。

### 10.3 `PositionAsset.positionMargin` 字段名

后端 `PositionAsset` 字段为 `positionMargin`，前端 `@sigla/types` 与 trade-core mapper 已统一对齐。**不要在前端引入 `isolatedPositionMargin` 之类的别名**——这会导致逐仓仓位保证金、可转出保证金、风险率全部读不到值。

### 10.4 `useIsolatedLiqPrice` 先平后开 oraclePrice 取值

PRD §八（开仓预估强平价 - 先平后开场景）字面要求"开仓均价 = 下单价格"，但**未明确 oraclePrice 是否同步用下单价格**。当前实现保留 `oraclePrice || orderPrice`：

- 先平后开是一个原子动作，账面上"已经按下单价开了反向仓"
- 但用户已知预言机价偏离下单价时，按预言机价计算的强平价更接近真实风险

**结论**：当前先按预言机价计算，**不调整**。如果产品后续明确要按下单价，再 refactor。

### 10.5 L2 nonce 持久化

`useMarginMode.updateMarginMode` 每次生成新的随机 nonce（`generateRandomClientId → clientIdToNonce`），不持久化：

- 风险：用户签名后断网/刷新，再次重试会用新 nonce 重新签，**老签名会成为可重放窗口期的历史负担**
- 现状：依赖 `expireTimeMs = 当前小时上取整 + 14 天` 兜底（与现有 V1/V2 划转一致）

**结论**：跟 V1/V2 划转保持一致，**当前不动**。如果后续需要严格幂等，可统一改造划转 + setMarginMode + adjustIsolatedMargin 三处的 nonce 持久化。

### 10.6 `signTypedData` 错误归一化

`useMarginMode.updateMarginMode` 直接 throw 原始 error，调用层（`DialogMarginMode`）需自行区分"用户取消签名"与"真实失败"。**当前不动**，待统一签名 hook 重构时一起处理。

### 10.7 `marginMode` 字段编码：全链路统一为字符串 `"0" / "1"`

| 来源 / 用途 | 字段位置 | 编码 |
| --- | --- | --- |
| HTTP `setMarginMode` 请求体 | `marginMode` | `"0"` = CROSS，`"1"` = ISOLATED |
| HTTP `createOrder` / 平仓下单请求体 | `marginMode` | `"0"` = CROSS，`"1"` = ISOLATED |
| WS / HTTP 推送的 `account.contractIdToMarginMode` | `{ [contractId]: string }` | `"0"` = CROSS，`"1"` = ISOLATED（缺失视为 CROSS） |
| WS / HTTP 推送的 `position.marginMode` | string | `"0"` = CROSS，`"1"` = ISOLATED |
| EIP-712 typed data（仅 `setMarginMode` 链上签名用） | `marginMode` | uint8 `0 / 1`，见 10.1 |

**结论**：
- 后端 owner 已确认：除链上签名外（10.1），**所有 HTTP 请求 / WS 推送的 `marginMode` 字段都是字符串 `"0" / "1"`**。
- `docs/isolated-margin-api-design.md` 写的 `MARGIN_MODE_CROSS / MARGIN_MODE_ISOLATED` 字符串枚举是**早期 PRD 残留，与实际不符**，以本节为准。
- 前端唯一编解码入口：`marginModeToCode` / `parseMarginMode`（`packages/trade-core/src/domain/value-objects/MarginMode.ts`），二者只认 `"0" / "1"`。**新增任何与 `marginMode` 相关的接口/字段时不要绕过这两个函数**，更不要 `if (mode === "MARGIN_MODE_CROSS")` 这种字符串硬比对。

**前端不再为 `marginMode` 维护独立 localStorage 兜底**，统一以 zustand `perpetuals-user` store 为唯一来源：
- `currentActiveAccount.contractIdToMarginMode` 由 ws `trade-event` Snapshot / HTTP `getAccountById` 推送，
  并经 store 的 `persist` middleware 自动写入 `localStorage["perpetuals-user"]`，刷新后 hydrate 恢复。
- `useMarginMode` 判定逻辑（实现见 `apps/web/src/modules/perpetuals/hooks/useMarginMode.ts`）：
  1. 有持仓 → 用 `currentPosition.marginMode`（结算事实）
  2. 否则 → 用 `currentActiveAccount.contractIdToMarginMode[contractId]`，缺失时默认 CROSS
- `setMarginMode` 成功后**立即乐观写入本地** `contractIdToMarginMode[contractId]`，避免 ws 回推
  到达前用户看到"按了没反应"；ws 后续推送会按 10.8 节的合并策略覆盖。

### 10.8 WS 推送 `contractIdToMarginMode` 的合并策略（防按钮回跳 / 防浅合并丢字段）

**问题背景**：

旧实现把 ws 推过来的 account 用 `{...local, ...remote}` 整体浅合并，导致两个问题：

1. **按钮回跳**：用户切到 ISOLATED → HTTP 200 → 乐观写入 `"1"` → ws 推 `TX_L2_APPROVED`
   （L2 链上批准事件，携带 DB 滞后快照 `"0"`）→ 本地被改回 `"0"` → 按钮跳回 CROSS
2. **浅合并丢字段**：ws 只推一个 contract 的 marginMode 时，local 中其它 contract 的 key 被整体覆盖丢失

**修复**：`apps/web/src/modules/perpetuals/hooks/usePerpetualsPrivateWsMessageHandler.ts` 中的
`mergeAccount` 函数实现两条规则：

1. **`contractIdToMarginMode` 逐 contract 深合并**：`{...local.cttmm, ...remote.cttmm}`，
   保证 ws 单 key 推送不会丢其余 key
2. **`SUB_EVENTS_SKIP_MARGIN_MODE` 白名单**：当 envelope `content.event` 命中此列表时，
   跳过 `contractIdToMarginMode`，完全保留本地值（含乐观写入）。当前列表：
   - `TX_L2_APPROVED`：L2 链上批准事件，其携带的 account payload 是 DB 滞后快照，**非该字段权威源**

**透传链路**：

- `packages/websocket-client/src/futures-private-websocket-client.ts` 的 `onTradeEvent(handler)`
  签名已扩展为 `(data, subEvent?: string) => void`，由 `onMessage` 透传 envelope `content.event` 字段值
- handler 内 `onTradeEvent` 订阅处接住 `subEvent` 并传给 `handleData` 的第三参

**权威源矩阵**（哪些 ws 事件会更新 `contractIdToMarginMode`）：

| Sub-event | 通道 | 是否更新 cttmm |
| --- | --- | --- |
| `Snapshot` | `onSnapshot` | ✅ |
| `ORDER_UPDATE` | `onOrderUpdate` | ✅ |
| `ASSET_UPDATE`（assets-event type）| `onAssetUpdate` | ✅ |
| `TRADE_EVENT`（真实成交）| `onTradeEvent` | ✅ |
| `TX_L2_APPROVED` | `onTradeEvent` | ❌ 跳过 |
| 其它 `TX_*` 子事件 | `onTradeEvent` | ✅（默认；如发现问题加入白名单） |

测试覆盖见 `apps/web/src/modules/perpetuals/hooks/usePerpetualsPrivateWsMessageHandler.test.ts`。

