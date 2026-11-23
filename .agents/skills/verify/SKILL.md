---
name: verify
description: 在浏览器中验证 apps/web 的代码变更是否按预期工作——用 dev-slot 脚本独占端口起本检出的 dev server（多 worktree 并行安全，按 DEV_AUTO_AUTH 定端口），ego-browser 驱动、截图交付。改完 web 要自查、或 agent 要给票附浏览器证据时用。
---

用 `scripts/dev-slot.mjs` 起**本检出**的 dev server，再用 **ego-browser** 驱动浏览器验证（ADR-0133）。

> 工具用法（task space / snapshot / `@eN` ref / click / fill / evaluate / cdp）见 `ego-browser`；Sigla 的浏览器约定（🔴 `Network.disable` 时机、禁 `networkidle`、`__hlTap`、截图落点、trust boundary）见 **`sigla-browser`——动手前先读**。HL 官方对账同走这条道，业务知识见 [`docs/agents/hl-comparison-browser.md`](../../../docs/agents/hl-comparison-browser.md)。

## 1. 起服务：只用 dev-slot

在**被验代码所在检出**（主仓或 worktree）根目录：

```bash
node scripts/dev-slot.mjs web start --ticket SIG-<n> --wait 1800
```

成功后 stdout 一行 JSON，取 `url`（默认入口 `/en-US/trade/ETH`）、`webPort`、`backend`、`autoAuth`、`head`。脚本负责：拿锁 → 停掉占端口的残留 → 后台 `pnpm dev` → 等该后端模式要的端口都在听 → 确认 web 进程 cwd 属于本检出。同一检出重复调用会复用已起的服务（vite 伺服工作树，改代码不用重启）。退出码 3 = 槽位全被占，`--wait` 内没等到。

**端口由本检出的 `DEV_AUTO_AUTH` 决定**（脚本按 vite 的优先级读 `apps/web/.env*`，启动命令里显式传的环境变量优先）。这是大佬的开关，**不改 `.env*`**：

| `DEV_AUTO_AUTH` | 登录与签名 | 端口 |
|---|---|---|
| `0` / 未设 | 复用 ego-browser profile 里 7001 origin **已有的扫码配对登录态**（设备会话存 IndexedDB，label `"Sigla App"`；没有则停在「Log in」，要用手机 App 扫码，ADR-0207）；master 签名都推到手机，agent 无法自动走完 | 只用 7001，被占就停掉占用者 |
| `1` | `DEV_WALLET_PK` 本地签名，自动连上并 onboarding 到可交易；同时对所选后端的 API 走 SIWE 建 users 会话（SIGLA-1840），Bot / 资料等 users 功能直接是登录态，**无需人工、不用手写种子会话** | 7001 起找空闲槽位（web 7001+i / API 8787+i / Bot 8887+i / strategy 8987+i）；非 7001 的槽位被别人占着就跳过 |

**起哪些进程由本检出的 `SIGLA_DEV_BACKEND` 决定**（同样按 vite 优先级读，命令前显式传的优先；SIGLA-1843）：`remote`（默认）只起 web，壳打 staging 的 API + Bot，验已部署到 staging 的后端行为就用它；改了 `apps/server` / `apps/bot` 要连同后端一起验，用 `SIGLA_DEV_BACKEND=local node scripts/dev-slot.mjs web start …`，一条命令起 web + 本地 server + 本地 bot + 本地 strategy（端口取同一槽位）。

**`=0` 碰到签名**：7001 的登录态是扫码配对的手机，master 签名（开启交易 / 提现 / 转账）会挂起等手机确认（Web 弹「Confirm on your phone」）。这**不是产品 bug**：停下请大佬处理，或在报告里标「签名路径未验」；日常下单由设备 agent 代签，不受影响。

**验完**：`node scripts/dev-slot.mjs web stop`（停本检出起的整棵进程树并释放锁）。`node scripts/dev-slot.mjs status` 看谁占着哪个槽；服务已死或锁超过 90 分钟的残留，下一次 `start` 会自动回收。

## 2. 验证

> ego lite 是 GUI 浏览器、没有 headless，会在大佬眼前开窗口；检查点截图仍是默认交付，因为大佬未必在场。

1. 开 task space（名字带票号，如 `sigla-<n>`）→ `page.goto(<url>)` → **紧接着 `page.cdp("Network.disable")`**（顺序不能反）
2. **等就绪再读屏**：goto 后首屏是 loading spinner，立刻 `snapshot()` 只会看到它。交易页的标准判据是「钱包会话已就位 + WS 已连」——用下面的 `readWallet` 等到非 null，再 `waitForFunction(() => Boolean(window.__hlTap))`。**不用 `networkidle`**（WS 长连永不 idle），也别用固定 sleep 兜底
3. `page.snapshot()` 验交互（文本优先）。`@eN` ref 只在拿到它的那次 `ego-browser nodejs` 调用内有效，跨调用必须重新 snapshot；能在一个 heredoc 里连做的动作别拆轮。带计数的 tab 名要连计数一起匹配（如 `Positions (1)`）
4. **写动作前**（下单 / 撤单 / approve / 入金 / 划转）：
   - 用 `readWallet` 确认签名器：`autoAuth=true` 应为 `"Local"`（地址是 `DEV_WALLET_PK` 的，2026-10-10 实测即使 7001 origin 里存着别的登录也会被它覆盖）；`autoAuth=false` 是 profile 里扫码配对的会话（`"Sigla App"`）
   - 核对账户地址（各会话登录账户不固定），key 需有 testnet 余额；每个写动作都是真实 testnet 交易
   - 体检账户：`pnpm -C apps/web testnet:account <地址>`（命名 agent 3/3 满 = 开 bot 交易 / approveAgent 被 HL 拒；余额）。一次性地址缺钱用 `pnpm -C apps/web testnet:fund <地址> [金额]`；资金 / BYOK key 的用法与纪律见 [`test-resources.md`](../../../docs/agents/test-resources.md)
   - 同账户常有别的会话留下的仓位：平仓用 Reduce Only 只平本次开出的量
   - 测拒签：`autoAuth=true` 时在 `provider.request` 上注入 `{ code: 4001 }`
5. **检查点截图**：每个有意义的状态一张，典型 3-4 张（如下单：填单后 / 确认弹窗 / 结果落表 / 异常态），**scratchpad 绝对路径**
6. `drain()` 收 console error（模板见 `sigla-browser`）
7. 涉及 WS 实时数据：`__hlTap.stats()` 确认各 channel 帧数非零
8. `await task.finish({ keep: [] })`，再 `dev-slot web stop`

`readWallet`：从 React fiber 读 `AccountSessionProvider`（`@sigla/account`）的 value（`=0` / `=1` 两条登录路径都经它），钱包未就绪返回 null：

```js
const readWallet = () => {
  const host = [...document.querySelectorAll("body *")].find((el) =>
    Object.keys(el).some((k) => k.startsWith("__reactFiber$")),
  );
  if (!host) return null;
  let fiber = host[Object.keys(host).find((k) => k.startsWith("__reactFiber$"))];
  while (fiber.return) fiber = fiber.return;
  const stack = [fiber];
  while (stack.length > 0) {
    const node = stack.pop();
    const value = node.memoizedProps?.value;
    const wallet = value && typeof value === "object" && "masterWallet" in value ? value.masterWallet : null;
    if (wallet) {
      return { label: wallet.label, address: wallet.address, custody: wallet.custody, loginEmail: value.loginEmail };
    }
    if (node.sibling) stack.push(node.sibling);
    if (node.child) stack.push(node.child);
  }
  return null;
};
await page.waitForFunction(readWallet);
const wallet = await page.evaluate(readWallet);
```

可对照 `https://app.hyperliquid-testnet.xyz` 的官方行为。**不得用 `testnet.sigla.pro` 证明未部署的改动有效。**

**报告须含**：① 结论（通过 / 不通过）② 核对要点表（AC 逐条）③ 检查点截图绝对路径 ④ console error（区分本次改动相关 vs 存量噪声）⑤ dev-slot 输出的 `head` 与端口。

## 验证入口

路径都挂在 `/en-US/` 下，spot coin 含 `/` 原样保留不 encode。

| 面 | 路径 |
|---|---|
| perps 下单 / 盘口 / K 线 / 持仓；底部 Open Orders · Fills · Funding | `trade/ETH`（切币验 `trade/BTC`） |
| spot | `trade/PURR/USDC` |
| outcome（仅 testnet） | `outcomes`；单市场 `trade/<slug>-yes`，slug 从 HL testnet `/info` `metaAndAssetCtxs` 查 |
| portfolio | `portfolio`（子页 `portfolio/overview` · `portfolio/perpetuals` · `portfolio/spot`） |
| vaults | `vaults`；详情 `vaults/<vaultAddress>` |
| staking | `staking` |
| earn | `earn` |
| leaderboard | `leaderboard` |
| settings（网络切换 / 偏好） | `settings` |

新增页面以 `apps/web/src/routes/$locale/` 为准。

## 运行时 React 证据：拿不到

`react-doctor` 只是静态扫描，切币旧数据残留、render-phase setState 无限重渲、React Compiler 静默没跑这类只在运行时现形的问题，本 skill 验不出来。改了 memo 边界 / 订阅 hook / 高频推送组件 / React Compiler 相关时，报告里如实写「运行时证据本轮拿不到」。缺口见 [SIGLA-733](https://linear.app/forsigner/issue/SIGLA-733)。
