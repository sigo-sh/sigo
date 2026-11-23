# 调试实时数据（HL WS 帧）

「数字不对 / 订单簿异常 / 账户推送缺失 / 切币后旧数据」这类**实时数据** bug，第一刀是把 WS
真相摆到台面上。本仓库 DEV 构建内置 `window.__hlTap`——录制 HL **WS 入站帧**的调试 tap，配合
`diagnose` skill 使用。

> 落点：录制点在 `@sigla/shared-kernel` `hl-acl/wsTap.ts`，挂在 `HyperliquidTransport.emit`
> （ADR-0008 单连接的唯一扇出口 → 一点抓全 channel，结构化、跨重连）。默认关闭、生产零成本；
> apps/web `app/observability/wsTap.ts` 在 `import.meta.env.DEV` 下 enable + 暴露 window，早于
> transport 建连 → 录到第 0 帧。

## 采集面（ego-browser `page.evaluate()` / CDP console）

```js
__hlTap.stats()              // 各 channel 帧数：{ "l2Book:ETH": 71, "allMids": 74, ... }
__hlTap.dump("l2Book:BTC")   // 按 channel key 子串过滤；.raw 是未解码原始 payload，.t 是 epoch ms
__hlTap.dump()               // 全部缓存帧，按时刻升序（每 channel 各留最近 500 帧，高频不挤掉低频账户推送）
__hlTap.clear()              // 清空重录
__hlTap.disable() / .enable()// 手动开关（DEV 默认已开）
```

channel key 形如 `l2Book:ETH` / `activeAssetCtx:BTC` / `trades:ETH` / `allMids`。

## 配合 /diagnose 的环

**Phase 1 反馈环（最高杠杆：抓帧 → fixture → 离线重放）**——diagnose 列的「Replay a captured
trace」。把真实帧落盘成 fixture，喂给解码/calculator 单测，脱离浏览器、确定性、毫秒级：

```js
// page.evaluate() 导出（脚本整段写在 ego-browser 的 heredoc 里）
JSON.stringify(window.__hlTap.dump("l2Book:ETH"))
```
存到 `contexts/<ctx>/src/.../__fixtures__/*.json`，再写重放断言（用**真实协议 payload**，非手编）。
一旦能离线重放，后续 bisect / 改 fix 都跑这个 2 秒环。

**Phase 2 复现（分层定位：数据错 vs 渲染错）**——拿最新一帧的协议字段对比 UI 显示：

```js
// page.evaluate()（多行照写，heredoc 里就是普通 JS）
(() => {
  const f = window.__hlTap.dump("activeAssetCtx:ETH").at(-1);
  return { wsMarkPx: f?.raw?.ctx?.markPx, uiMark: /* 页面 Mark 文本 */ };
})()
```
WS 对、UI 错 → bug 在 ACL-decode / entity / 组件；WS 本身就怪 → 上游，回 HL 官方 doc 查字段语义。

**Phase 4 instrument（订阅时序探针）**——切币 bug 常是订阅没重置 / channel 没切。`stats()` 一调
看全 channel 活跃度：切到 BTC 后若仍只有 `l2Book:ETH` 在涨、无 `l2Book:BTC` → 订阅没跟着切。

**Phase 5/6**——把 Phase 1 的 fixture 留成回归测试；复盘写清是 WS 层还是渲染层。

## 范围

- **仅入站**（server→client：行情/订单簿/账户推送），覆盖绝大多数数字不对类 bug。
- **出站**（subscribe 报文 / `/exchange` 下单 post）走 SDK `WebSocketTransport`，是另一个 seam
  （`hl-acl/createClients.ts`），需要时再加 tap。
- **HTTP**（`/info` / `/exchange` REST）用 CDP 的 `Network.*` 事件（`page.cdp("Network.enable")` + `page.events()`，注意与 `sigla-browser` 里那条「取 console 时要关 Network」相反——抓包这一场要**开着**）看 app 实际发出的请求（含
  builder code / 参数）；只校验 endpoint 数据对不对用 `curl` 更紧（Phase 1 rank 2，确定性、可重放）。均不需本 tap。
