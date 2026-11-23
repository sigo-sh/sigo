# HL SDK Spike

Phase 0 prep: 验证 `@nktkas/hyperliquid@0.32.2` 在 HL testnet 上的连通性、order action 形状、cloid 生成、builder fee 查询。**完全离线于 apps/web 主代码**，跑完后这个目录可以归档或删除。

## 验证目标

| Spike | 文件 | 验证什么 |
|---|---|---|
| 01 Info | `src/01-info-client.ts` | InfoClient 能连 HL testnet，能取 universe / mids / userState；验证 PerpMarket 数据结构与 PRD 假设对齐 |
| 02 Order Shape | `src/02-order-shape.ts` | 不发单，只**离线构造** order action（含 builder code）、打印 typed-data 形状，验证 PRD §D6 PlaceOrderRequest 设计完整 |
| 03 Cloid | `src/03-cloid-generation.ts` | crypto.randomUUID 转 128-bit hex 作 cloid 的正确性，验证 PRD §D1 cloid 策略 |
| 04 Builder Fee | `src/04-builder-fee-check.ts` | InfoClient.maxBuilderFee 查询语法 + 返回格式，验证 PRD §D4 状态机 refreshOnboardingStatus 调用形状 |
| 06 Reducible Margin | `src/06-reducible-margin.ts` | isolated 仓位 `updateIsolatedMargin` 减保证金的**真实拒绝边界**，反写 `@sigla/perps` MarginService maxReducible deduction 项（文档无闭式公式，见 perps CONTEXT「逐仓保证金调整」词条） |

## 如何跑

```bash
cd docs/spikes/hyperliquid-builder/sdk-spike
pnpm install --ignore-workspace   # 仅 SDK + viem + tsx；--ignore-workspace 避免被父 monorepo workspace 截获
pnpm spike:info       # 不需要任何 env
pnpm spike:order-shape   # 不需要 env
pnpm spike:cloid      # 不需要 env
pnpm spike:builder-fee   # 需要 HL_TEST_USER 与 HL_TEST_BUILDER 两个地址（可用任意 testnet 地址，纯读）
pnpm spike:all

# 06 reducible margin（两态）：
ADDRESS=0x... pnpm spike:reducible                       # 只读推导候选 floor，无需 key
PRIVATE_KEY=0x... COIN=ETH CONFIRM=yes pnpm spike:reducible  # 广播实测；先在 testnet 该 COIN 开好 isolated 仓
```

> ⚠️ **06 广播态会真实加减该仓保证金**（降序试减、首拒即停、跑完加回还原）。务必用 testnet key + 一个已开 isolated 仓的账户。

## 验收标准（spike 通过的判定）

- [ ] 01：能打印 ≥ 10 个 perp 市场的 `{ name, szDecimals, maxLeverage, onlyIsolated }`
- [ ] 02：能打印一个完整 order action JSON，含 `b: { b, f }` 字段
- [ ] 03：100 次 cloid 生成全部唯一且都是 `0x` + 32 hex 字符（128 bit）
- [ ] 04：能拿到 `maxBuilderFee` 返回（即便是 "0"），不报错
- [ ] 06：广播态能定位「首次被拒的剩余保证金」，落在 F_mm / F_10 / F_lev 哪个候选附近（或读到 HL 错误串里的真实上限），结论写回根 `FINDINGS.md`

## 这个目录的生命周期

- ✅ 跑通后归档到 `docs/spikes/_completed/`，保留 git 历史
- ❌ **不要**把 `@nktkas/hyperliquid` 通过本 package.json 桥接到 apps/web——主代码 Phase 1 在 `packages/trade-core/src/infrastructure/hyperliquid/` 直接装

## 不在 spike 范围

- 实际下单（spike 只构造 typed data 不广播）
- agent wallet approve（要 Privy + 真实 wallet）
- WS 订阅（Phase 1 重对账逻辑里再 spike）
- 错误处理 / retry / rate limit（Phase 1 D1 实现里覆盖）
