/**
 * 确定性层专用身份（ADR-0050）——**入库常量，不读任何 env**。
 *
 * 这把 key 是 Hardhat / Anvil 的公开测试账户 #1，全网公开、无资金。选它而非随机生成一把：
 * 正因人尽皆知，它结构上不可能积累价值（误打进去的钱会被瞬间扫走），也就永远不会有人
 * 误把它当成一把真 key。写进仓库不是「泄露密钥」，是「引用一个公开常量」。
 *
 * 确定性层不出网：`/info` `/exchange` `/ws` 全被 `hlMock` 拦下，EIP-712 本地签完喂给 mock ack。
 * 故这里只需要「任意一把合法 keypair」，唯一约束是浏览器里的 signer 与 `fixtureRegistry`
 * 合成的 `extraAgents` 派生自同一把 key（都 import 本文件 ⇒ 结构上不可能漂移）。
 *
 * ⚠️ 与真 testnet 写层无关：后者只接受专用的 `E2E_TESTNET_WALLET_PRIVATE_KEY`；
 * `e2e:record` / `e2e:check-fixtures` 仍可从 `.env.local` 读取其各自的录制身份。
 */
export const E2E_DEV_PK = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d";

/** 注入给 dev server 的确定性层 env（`playwright.config.ts` 的 `webServer.env`）。 */
export const E2E_DEV_ENV = {
  DEV_AUTO_AUTH: "1",
  DEV_WALLET_PK: E2E_DEV_PK,
  // 夹具与 spec 断言（收藏分桶键、spot 白名单等）都是 testnet 形状；显式钉住，
  // 否则本机 .env.local 的 NETWORK=mainnet 会漏进 dev server，CI 绿而本地红。
  NETWORK: "testnet",
  // 确定性层不出网：后端钉 local（本地 origin 由各 mock 认领、无人认领即被 networkGuard 拦），
  // 绝不能落到默认的 remote（staging 两 Worker）——networkGuard 对 remote 后端的请求单独报错（SIGLA-1843）。
  SIGLA_DEV_BACKEND: "local",
} as const;
