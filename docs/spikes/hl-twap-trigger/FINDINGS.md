# HL TWAP 触发价 / 止价与未文档化状态（SIGLA-834）

## 结论

HL `twapHistory` 返回的内容比[官方 info-endpoint 文档](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint)写的多：

1. **状态值多两种**：除了 `activated` / `finished` / `terminated` / `error`，还有 `waitingForTrigger` 和 `stopped`。
2. **`state` 多两个字段**：
   - `trigger: { px, above } | null`：带触发条件的 TWAP 才有。**触发后 HL 把它置 null**，所以同一个 `twapId` 的 `waitingForTrigger` 行带 trigger，之后的 `stopped` 行不带。
   - `stopPx: string | null`：止价。样本全是买单，`stopPx` 都高于触发价，读作「最高价」，越过就停（`stopped`）。卖单按对称推断为「最低价」，**尚未实测**。
3. TWAP 子单成交（`userTwapSliceFills`）的 `hash` 恒为全 0（这点官方文档写了），不可链 explorer。

## 证据

- 2026-09-24，testnet `POST /info {"type":"twapHistory","user":"0x7fea…d824"}`：共 68 条。状态分布为 activated 31 / terminated 25 / finished 6 / waitingForTrigger 4 / stopped 1 / error 1。
- 原始样本见 `twapHistory.sample.json`：
  - `twapId` 17347：先 `waitingForTrigger`（trigger 2473.6，stopPx 2473.7），后 `stopped`（trigger null，stopPx 2473.7，部分成交）。
  - 17838、17147：带 trigger / stopPx 的待触发单。
  - 18073：普通单，两个字段都是 null。
  - 15889：error 状态带 description。
- `userTwapSliceFills`：两个 testnet 账户的全部子单 `hash` 都是 `0x000…000`。

## 实现口径

- 解码层 `accountMappers.mapTwapHistoryEntry`：
  - 发布 `triggerPx` / `stopPx`，两者都是可选字段。
  - 不在枚举内的状态收敛为 `unknown`，不把越界字符串漏进穷尽映射。SIGLA-834 实测时就是因为这点，mobile History 卡红屏。
- 展示：`waitingForTrigger` 显示为 `Untriggered`（设计稿的次色），`stopped` 显示为 `Stopped`（弱化）。

## 未验证

- 卖单 `stopPx` 是否表示最低价。
- `twapStates`（Active 订阅）是否同样带 trigger / stopPx。解码已按可选字段接上，但交易页 Active 卡仍印 `—`，未改。

## spot TWAP 的 Advanced（SIGLA-1133）

- Sigla spot TWAP 已接 Advanced（Buy = Trigger + Max，Sell = Trigger + Min），wire 与 perps 同形：`{type:"twapOrder", twap:{a:10000+idx,…}, details:{t:{p,a}|null, s:string|null}}`，编码归 kernel `encodeTwapDetails`。
- 官方 spot TWAP（PURR/USDC）UI 同样提供该入口（2026-10-08 testnet 实测，见 SIGLA-1133）。
- spot 没有 mark，Sigla 的 trigger 方向（`above`）与 dead-on-arrival 判定按 **mid** 算。

### 未验证（待人工签名验证）

- HL 是否接受 spot asset（`10000+index`）的 `details`：2026-10-11 自动化 QA 被 approveAgent 的 MetaMask 签名挡住，没发出任何 `twapOrder`，**没有实测结论**。
- spot trigger 用哪个价格判定（mid / 其它）：同上，未实测。
- 复现：testnet 登录 0x7FEA…d824，`/en-US/trade/PURR/USDC` → TWAP，Size 23 PURR（名义额 > 100 USDC）、Running Time 30m，勾 Advanced，Trigger ≈ mid×1.5、Max ≈ Trigger×1.1，Enable Trading（approveAgent）签名后 Place Order；`POST /info {"type":"twapHistory"}` 回读应为 `waitingForTrigger`，再 Terminate。若 HL 拒收 `details`，回到 SIGLA-1133 报告。
