---
status: accepted
date: 2026-07-18
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# prediction My Predictions 的 Orders tab：认证读 + 撤单，打破本页零签名性质

## Status

accepted（2026-07-18，grill-with-docs + 官方 SDK 源码/文档核证）。**翻转** [ADR-0065](./0065-prediction-polymarket-context-integration.md) Addendum 6 与 CONTEXT.md §Phase-2c 里「Orders tab 刻意缺席、推迟到 Phase-2b」的决策——因其两条推迟理由现已失效（见下）。不改壳「静态 SPA」定位（ADR-0064），不引第二个后端（ADR-0068/0070 的 `/api/*` 与本决策无关）。

判官 = [docs.polymarket.com](https://docs.polymarket.com) + **我们真正调用的 `@polymarket/clob-client-v2` 源码**（凡「只有读源码/实跑才知道」的结论标注来源）。

## 背景

`/prediction/mine` 立身之本是 **「零鉴权、零写、零签名」**：Positions / History 走**公开** Data API（`data-api.polymarket.com`），只凭一个地址查。Orders tab 当年被推迟，理由有二：(1) 用户挂单**无公开 endpoint**，只有 CLOB `GET /data/orders`（**L2 鉴权**）；(2) 稿子空态「Place one from any market」是谎话——当时 Sigla 下不了单。

现状变了：**Phase-2b 下单提交已落地 main**（`PredictionOrderSession` / `clobWriteClient.postOrder` GTC 挂单 / `usePredictionSubmitOrder` / Enable Trading 门），用户真能挂 GTC 限价单 ⇒ 理由 (2) 失效、空态成真话。但理由 (1) 是**协议事实、无法绕过**：挂单是私有 CLOB 数据，没有任何按地址列出他人挂单的公开路径。

## 决策

做**全功能** Orders tab（列挂单 + 单撤 + 全撤，照设计稿），**接受它打破本页零签名性质**：

- **D1 光看列表就要一次签名。** `getOpenOrders` 是 L2-authed，creds 来自 `createOrDeriveApiKey`（一次 L1 签名）。⇒ UX 是**显式解锁**：Orders tab 先渲一块「View open orders · 需一次本会话签名」CTA，用户点 → 派生 creds → 拉表。**不一进 tab 就自动弹签**（无意外签名原则）。
- **D2 撤单不再需要签名（源码坐实，非假设）。** `cancelOrder` / `cancelOrders` / `cancelAll` 在 clob-client-v2 里**全走 `createL2Headers`（HMAC）、无一处 EIP-712 签名**。⇒ 解锁签一次后，list/cancel/cancelAll 全程零弹窗。
  > ⚠️ 官方文档站有一页写「cancel 要 proxy EIP-712 签名」——那是 **Polymarket PERPS**（`api.perpetuals.polymarket.com`），**不是** CLOB。`docs.polymarket.com/llms.txt` 会把 perps 端点混进搜索结果，勿被误导；以 CLOB SDK 源码为准。
- **D3 creds 页面局部 derive、不跨页共享。** 下单会话的 creds 活在票据页 `usePredictionSubmitOrder` 的 ref 里，导航到 `/mine` 即失效。`/mine` 自建一份 authed client（`createClobOrdersClient`，惰性 derive、只内存、按 active 地址缓存）。代价：同一会话若先下单再看 orders，会各签一次——接受（换取零跨页共享态；提升成模块单例是未来事）。
- **D4 走连接的钱包、不吃 `VITE_POLYMARKET_DEBUG_ADDRESS`。** Positions/History 的 DEV 覆盖能读任意 whale 的**公开**数据；Orders 是认证数据，只能是我们签得了的账户。⇒ debug 覆盖生效时 Orders tab 显提示、不列表（与 `usePredictionGate` 同一决断）。
- **D5 富化补市场元数据。** CLOB 挂单 DTO 只给 conditionId + tokenId + outcome + 数字，**无标题/图标/分类**。按 unique tokenId 反查 Gamma `/markets?clob_token_ids=`（分块 + 优雅降级：某市场富化失败 → 该行显占位，价/量/撤单照常）。
- **D6 Cancel all 二次确认。** 一键清空不可逆（队列位置丢、要重挂）⇒ `confirm()` 拦一道；单撤不确认、乐观移除 + 失败回滚。

分层：`PredictionOrder` 读模型 entity（domain）+ `createClobOrdersClient`/`mapOpenOrder`（infra）+ `fetchMarketsByTokenIds`/`mapMarketMeta`（infra 富化）+ `usePredictionOpenOrders`（headless：解锁门/富化 join/乐观撤单）+ `OrdersTab`/`useMyOpenOrders`（apps/web 壳）。

## 验收现实（诚实告诫）

**无法离线验收**：list/cancel 是认证+写路径，而 **Polymarket 无 testnet（永久，见 ADR-0067）** ⇒ 只能 **mainnet 真钱验**。单测/集成测覆盖到编排逻辑与 ACL；「真的能列出」这一步已由**实测坐实**（见下），撤单（cancel/cancelAll）的真钱验留作后续（撤真单不可逆，需授权时机）。

**✅ list 侧已 mainnet 实测通过**（2026-07-18，wrangler dev 7001 + embedded 钱包 `0x19A1…eb49`）：解锁 → `eth_signTypedData_v4` 派生 creds（embedded 非交互）→ `getOpenOrders` 列出**真实挂单**（"Will Spain win the 2026 FIFA World Cup?" / Buy Yes / 50¢ / 0-of-5 / $2.50 / Until cancelled），Gamma 富化（标题/副标题/西班牙国旗图标）全部命中，Orders 徽标「1」+「1 open order」正确，无 JS 错误。
> 🔴 **原「经验不确定」已消解**：`getOpenOrders` 认证键绑 owner **EOA**、而挂单 funder 是 **deposit wallet**（H2 对偶面）——实测**EOA creds 确实列出了该 deposit wallet 的挂单**，「同一具 authed 身份构造」策略成立。

## Considered Options

- **只读列表、不做撤单**：仍要签名才看得见，却又撤不了（得跳回市场页撤）——体验割裂，且撤单本就零额外签名，砍它不省成本。否决。
- **自建后端缓存挂单以免签名**：违「静态客户端」定位（ADR-0064）、长成第二个后端、且 creds 仍要用户签一次才能建。否决。
- **维持刻意缺席**：推迟的两条理由已失效其一、另一条（认证）本就是可接受的协议代价而非否决理由。无继续推迟的依据。
