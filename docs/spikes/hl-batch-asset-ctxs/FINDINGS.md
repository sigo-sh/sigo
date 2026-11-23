# HL 批量 asset ctx 的 WS 订阅能否替代逐 dex 轮询（SIGLA-894）

> 实测日期 2026-09-28，mainnet + testnet，各订阅 60s。脚本 `probe.mjs`（零依赖，Node ≥ 22）。

## 结论

1. **批量 ctx 有 WS 端点。** ADR-0107「批量 ctx 端点不存在」只对 HTTP 成立（`allPerpMetasAndAssetCtxs` 报 deserialize 错）。官方 WS 文档列了两个订阅：`allDexsAssetCtxs` 和 `fastAssetCtxs`。<https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/subscriptions>。SDK 0.33.1 两个都有（`esm/api/subscription/client.d.ts`）。
2. **`allDexsAssetCtxs` 每约 15s 推一次全量快照，范围是全部 dex，不是增量。**
   - 帧间隔中位数 15.1s（mainnet）/ 15.0s（testnet）。订阅后第一次间隔 mainnet 实测 7.2s。
   - 帧大小：mainnet 117KB（11 个 dex / 528 资产），testnet 182KB（268 个 dex / 948 资产）。每帧 dex 数和资产数都不变。
   - 刷新比现行 10s 轮询**更慢**。
3. **下标与 `allPerpMetas` 对齐。** 逐 dex 比对 `ctxs[dex].length` 和 `allPerpMetas` 对应 universe 的长度，两网都零差异。meta 可以只走现有的 `allPerpMetas` 长缓存（ADR-0107 TTL 60s），ctx 按下标 join。
4. **wire 字段是字符串，不是文档写的 `number`。** 字段也比文档多：实测有 `premium` / `impactPxs` / `dayBaseVlm`，和 HTTP `metaAndAssetCtxs` 的 ctx 同形，现有 `AssetCtx` 可以直接复用。文档的 `PerpsAssetCtx` 类型定义不可信，解码按 HTTP 形状写。
5. **`fastAssetCtxs` 约 1s 推一次，首帧是快照，之后只推有变化的 coin。只有 `markPx` / `midPx`，但覆盖 spot（`#N` key）和全部 perp dex。**
   - 首帧线上大小：mainnet 20.8KB，解压后 69.5KB / 1549 coin；testnet 42.6KB，解压后 174KB / 4047 coin。
   - 增量帧中位数 3.4KB / 238 coin（mainnet）。
   - 流量约 35KB/10s（mainnet）。
   - 负载是 base64 + raw DEFLATE。RN（Hermes）没有 zlib，需要引入 inflate 实现（如 `fflate`）。
6. **大响应的 JSON 解析不太可能是 949ms 的主因。** Node 解析 mainnet 全部 8 份 `metaAndAssetCtxs`（182KB）共 2.7ms。Hermes 就算慢 10–30 倍，也只有几十 ms 量级。同一现象 ADR-0151 已归因为整表重投影（700–950ms），修复落在 SIGLA-897/898/899。SIGLA-894 的 AC1 应在 ADR-0151 落地后的代码上用拆分计时重测。这一点要靠设备 profile 实证，本 spike 只给出量级估计。

## 数据量对比（mainnet，折算到每 10s）

| 方案 | 每 10s 字节 | 刷新间隔 | 说明 |
|---|---|---|---|
| 现行：主 dex + 4 个可发现 HIP-3 dex 的 `metaAndAssetCtxs` | ≈ 159KB | 10s | 主 72KB + io 4.9KB + mkts 9.9KB + para 15.6KB + xyz 56.5KB；其中约 40% 是 meta |
| 现行但剥掉 meta（仍是 HTTP，做不到——端点必带 meta） | ≈ 95KB | 10s | 仅作参照 |
| `allDexsAssetCtxs` | ≈ 78KB | ~15s | 包含全部 11 个 dex，不能按 dex 筛 |
| `fastAssetCtxs`（只要 markPx） | ≈ 35KB | ~1s | 首帧 21KB，之后增量 |

testnet 情况不同：dex 多（268 个），`allDexsAssetCtxs` 每 10s 约 121KB，**大于**现行 16 份逐 dex 轮询的 116KB。可发现 dex 越多，逐 dex 轮询越贵；dex 总数越多，批量订阅越贵。

> 探针的「可发现 dex」按 `perpCategories` 前缀近似推导：mainnet 得到 7 个，其中 flx/km/vntl 已全部 delisted。代码里 `deriveDiscoverablePerpDexes` 的真实结果是 4 个。上表按 4 个折算。

## 对方案的含义

- **全市场表（Markets / picker / web 选择器）**：可以用 `allDexsAssetCtxs` 替换 5 路轮询。流量约减半，请求数从 5 降到 0（占 WS 订阅额度 1 个）。代价是刷新从 10s 变成 15s，而且 testnet 上流量反而更高。
- **Portfolio**：只用 `markPx`。有两条路：
  - `fastAssetCtxs`：更省、更实时，但要引入 inflate 依赖，还要为 1s 推送做节流。
  - `allDexsAssetCtxs`：和市场表共用同一个订阅，同一连接内去重。
- 两种 WS 方案都要保持 identity：解码后按 coin 复用未变的 ctx 对象，否则 ADR-0151 的增量缓存每帧都会做全比较。WS 推送也不经过 React Query 的结构共享。

## 复现

```bash
node probe.mjs mainnet 60
node probe.mjs testnet 60
```
