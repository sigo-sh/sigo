# `openOrders` / `frontendOpenOrders` 的 `dex: "ALL_DEXS"` 全 DEX 哨兵值（SIGLA-1290）

关联：[SIGLA-1290](https://linear.app/forsigner/issue/SIGLA-1290)

## 结论摘要

1. **`dex: "ALL_DEXS"` 是真的全 DEX**，不是「被接受但忽略」。同一账户、同一瞬间做 A/B 对照：
   带 `dex: "ALL_DEXS"` 的 WS `openOrders` 订阅与 REST `frontendOpenOrders` 都同时返回主 DEX
   （`ETH`）与 HIP-3 DEX（`felix:TEST1`）的挂单；不带 `dex`（即默认主 DEX）的另一条订阅
   在同一瞬间只看到 `ETH`，`felix:TEST1` 缺失——这正是修复前的 bug 复现。
2. **WS 与 REST 两源一致**：`openOrders:ALL_DEXS:<addr>` 帧与
   `POST /info {type:"frontendOpenOrders", dex:"ALL_DEXS"}` 的响应体包含同一组 oid/coin。
3. **撤单对 HIP-3 资产 id 正确**：`felix:TEST1` 挂单在 Open Orders tab 用 Cancel 按钮撤单成功，
   WS 帧立即回 `orders: []`，无需额外改动（SIGLA-1016 的历史修复仍然成立）。
4. **key 隔离生效**：`openOrdersChannel.key` 带 `ALL_DEXS` 前缀后，与 spot/outcome 仍用的默认
   dex `openOrders:<addr>` key 共存、互不干扰（两条独立订阅，`transport.shared` 按 key 分别
   refcount）。

## 实验证据（2026-10-12，testnet，账户 `0x7FEA6971Eb1663623690Edbb779a05DD9440d824`）

驱动：apps/web dev server（`dev-slot.mjs`，`DEV_WALLET_PK` 本地签名，无需人工签名）+ ego-browser。

### 1. 下单

| 市场 | dex | side | price | size | oid |
|---|---|---|---|---|---|
| `ETH`（主 DEX） | `""` | buy | 1800（mid ≈2522，低 ~29%） | 0.01 | 62450303293 |
| `felix:TEST1`（HIP-3） | `felix` | buy | 8（mark/oracle 30.00） | 2.0 | 62450642362 |

⚠️ **价格踩坑**：票面原建议「远离 mid 5-6 或更低」在当前 testnet `felix:TEST1` 状态下会撞 HL 协议
校验 `Order price cannot be more than 80% away from the reference price`（reference ≈ 30.00，
80% 下限刚好略高于 6）——price=4 被拒，改用 price=8 成功挂上。这是 HL 侧校验，不是 Sigla bug，
只是记录下来避免下次重复踩。

两单均挂住未成交（订单簿 / 持仓双重确认 `felix:TEST1` 未开出任何仓位）。

### 2. Open Orders tab 跨 DEX 同时可见

两单同时挂着时，账户级 Open Orders tab（在 `felix:TEST1` 市场页查看，确认是账户级非逐市场）
同时显示两行：

```
ETH          Long  0.0100  18.00 USDC  1,800.0
felix:TEST1  Long  2.0000  16.00 USDC  8.00
```

### 3. WS `openOrders` 帧（`window.__hlTap`，channel key `openOrders:ALL_DEXS:<addr>`）

```json
{
  "dex": "ALL_DEXS",
  "user": "0x7fea6971eb1663623690edbb779a05dd9440d824",
  "orders": [
    { "coin": "ETH", "side": "B", "limitPx": "1800.0", "sz": "0.01", "oid": 62450303293 },
    { "coin": "felix:TEST1", "side": "B", "limitPx": "8.0", "sz": "2.0", "oid": 62450642362 }
  ]
}
```

**同一瞬间**、不带 `dex` 的另一条订阅（`openOrders:<addr>`，Sigla 自身 spot/outcome 仍在用的默认
dex 订阅，非本次改动新增）帧：

```json
{ "dex": "", "orders": [{ "coin": "ETH", "...": "..." }] }
```

——`felix:TEST1` 缺失，同账户同瞬间唯一变量是 `dex` 参数。这是修复前 bug 的现场复现，也是
`ALL_DEXS` 确实扩大范围（而非被忽略）的直接证据。

### 4. REST `frontendOpenOrders` 核对

页面内 `fetch` 直打 `https://api.hyperliquid-testnet.xyz/info`：

```json
{ "type": "frontendOpenOrders", "user": "0x7FEA6971Eb1663623690Edbb779a05DD9440d824", "dex": "ALL_DEXS" }
```

响应（HTTP 200）同时含 `ETH`（oid 62450303293）与 `felix:TEST1`（oid 62450642362），与 WS 一致。

### 5. 撤单复原

Open Orders tab 逐行 Cancel；WS 帧立即回 `orders: []`；tab 变回 "No open orders yet"。两张测试单
均已撤清，账户无遗留挂单 / 持仓。

## 方案确认（无需 spike 外的改动）

- **不按 dex 扇出订阅**：单条 `dex: "ALL_DEXS"` 订阅已覆盖全部 DEX（实测 269 个 testnet
  `perpDexs` 无需逐个订阅），符合 CLAUDE.md「禁每 context 各开 WS」。
- **REST 兜底同用 `ALL_DEXS`**：无需退回「主 DEX + 有状态 dex」逐个请求的复杂方案。
- **channel key 必须带 `ALL_DEXS` 前缀**：与 spot/outcome 仍用默认 dex 的 `openOrders:<addr>`
  key 不能撞车（撞车会让 `transport.shared` 按谁先订阅决定实际传的 `dex`，非确定）。spot/outcome
  不能跟着切 `ALL_DEXS`——HL 文档「spot 挂单只在第一个 perp DEX 下返回」，切了反而丢自己的单。

## 截图

录在会话 scratchpad（非仓库资产，仅本次证据）：
- Open Orders (2) 同时显示 `ETH` + `felix:TEST1`（关键证据）。
- felix:TEST1 下单确认弹窗（费率已载入）。
- 撤单后 "No open orders yet" 最终态。
