# apps/desktop/e2e — 壳装配冒烟

壳规则见 [`apps/desktop/AGENTS.md`](../AGENTS.md)。

只验壳的装配：启动、交易页渲染、深链（冷 argv / 热 `open-url`·`second-instance`）、CSP 零违规（ADR-0210 §8）。业务旅程归 `apps/web/e2e`，不在这里重写。CI = `.github/workflows/desktop.yml`。

- 每个用例独占 Electron 进程 + 临时 `--user-data-dir`：不碰本机真 App 的上次路由 / agent 私钥，也不抢单实例锁。
- CSP 违规在 fixture teardown 引爆（console 的 `violates the following Content Security Policy directive` + 文档 `securitypolicyviolation` 两路）。有一条用例故意 `fetch` 白名单外 origin，证明 CSP 真 enforce、探针不空转——别删。
- vendor 的随机分支（如 TradingView 2% 采样注入 GA）用 `initScript` 钉死 `Math.random`，把随机违规变成确定性断言。
- 落在交易页的用例先 `waitForChartReady`：图表 iframe 在交易面板之后才到，不等它 teardown 就覆盖不到。
- `retries: 0`：间歇 CSP 违规正是要抓的回归，重试会洗成绿。连真 HL testnet 只读（CSP 要按真实 endpoint 判），testnet 抖动表现为面板等待超时，重跑即可。
- 一文件一场景 + 五项头注（同 `apps/web/e2e` 约定）。
