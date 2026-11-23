# 实盘订单 testnet spike（SIGLA-2040）

只访问 `https://api.hyperliquid-testnet.xyz`，不接受自定义 endpoint。复用 shared-kernel 使用的 `@nktkas/hyperliquid@0.33.1`，金融算术使用 BigNumber；不改产品代码或依赖。

从仓库根目录运行，无需凭据的检查：

```sh
pnpm exec tsx docs/spikes/strategy-live-orders/probe.ts self-test
pnpm exec tsx docs/spikes/strategy-live-orders/probe.ts read BTC
pnpm exec tsc -p docs/spikes/strategy-live-orders/tsconfig.json
```

所有者在本目录 `.env.local` 写入 `HL_TESTNET_AGENT_PRIVATE_KEY` 和 `HL_TESTNET_MASTER_ADDRESS`，不要通过命令行、消息或 shell history 传私钥。该路径已由根 `.gitignore` 的 `.env.local` 规则覆盖，`git check-ignore -v docs/spikes/strategy-live-orders/.env.local` 可复查，不能强制加入 git。

原计划使用 API wallet；本次协调者明确改为已提供的 testnet 开发主钱包，保留原变量名。脚本允许绑定到指定 master 的 API wallet，或 signer 与 master 相同的主钱包，通过 `userRole` 验证，**不批准新 agent、不切换账户模式**。主钱包例外仅用于这次已授权的 spike。

本次账户为 `unifiedAccount`，保留已有 ETH `0.01`、cross 20x 多仓；**所有签名模式强制 BTC**。BTC 起步必须没有仓位和挂单，账户需至少 40 USDC 可用余额（unified 从 spot USDC 读，standard 从 perp withdrawable 读）。实验期间独占 BTC，不用其他客户端同时交易 BTC。清理只撤本实验已识别 oid 的 BTC 挂单、只 reduceOnly 平 BTC，最后对比其他仓位与挂单未变。只读 `read` 可用 ETH 对照，签名模式禁止 ETH。

依次运行，每个模式会在 `finally` 中清理本实验 BTC，并检查原有 ETH 的数量、开仓价、杠杆未变：

```sh
pnpm exec tsx docs/spikes/strategy-live-orders/probe.ts account BTC
pnpm exec tsx docs/spikes/strategy-live-orders/probe.ts tpsl BTC
pnpm exec tsx docs/spikes/strategy-live-orders/probe.ts trailing BTC
pnpm exec tsx docs/spikes/strategy-live-orders/probe.ts ioc BTC
pnpm exec tsx docs/spikes/strategy-live-orders/probe.ts funding BTC
pnpm exec tsx docs/spikes/strategy-live-orders/probe.ts ioc-cap BTC
```

| 模式 | 实验与证据 |
| --- | --- |
| `account` | 只读 signer/master 核验、账户模式、perp / spot 状态，不下单 |
| `tpsl` | 逐仓 5x；约 $12 开多；`positionTpsl` 同挂零大小 SL/TP；再加约 $12；减初始数量；最后平仓，比较挂单和清零后的自动撤单 |
| `trailing` | 约 $12 开多；分别测 null、未到激活价、已到激活价；按 oid 撤单；最后用最小回撤距离等待最多 120 秒自然触发，记录三种查询、成交与历史订单 |
| `ioc` | 不穿过卖价的买 IOC 观察零成交；最多观察 30 次盘口，预算内存在薄卖档才尝试部分成交，否则记录 `unobserved`。先开约 $12 基础仓位，避免微小成交导致碎仓 |
| `ioc-cap` | 协调者批准的替代证据：先开约 $12，再请求双倍数量、reduceOnly IOC 平仓，对照请求量与 `filled.totalSz`；不宣称复现了盘口不足导致的部分成交 |
| `funding` | 逐仓 5x 开约 $12；比较开仓前后 `marginUsed` / `withdrawable` / `accountValue` / 现货 USDC 与费用；每 20 秒采样，等待 `userFunding` 出现该币结算，最长 65 分钟 |

每笔 IOC、trailing 名义按最新 mark 检查在 $10–$30；仓位 TP/SL 的 `s: "0"` 是动态全仓 sentinel，实际仓位控制在约 $12–$24。IOC 薄盘口探针若成交，仓位可能到约 $42，清理会分成不超过 $30 的订单。不带 builder fee，未覆盖 builder fee 的扣费位置。

独立 `tsconfig.json` 让 tsc 和 pre-commit ESLint project service 都覆盖本目录脚本；本目录 `package.json` 声明已使用的现有 SDK / viem / BigNumber 版本，不加入 workspace、不修改根依赖或 lock。`runtime.ts` 管 SDK、签名、预算与 BTC 清理；`probe.ts` 编排实验；`safety.ts` 包含 BigNumber 运算、脱敏、只读重试和小型自检。`trailingStop` 尚不在此版本 SDK 的 ExchangeClient 中，使用公开 `signL1Action`，action 键顺序按官方文档；其余 action 用 SDK schema `canonicalize`。来自盘口的价格先去尾零；直接签名带 `.0` 的价格曾导致 signer 恢复错误，回执留在 results。

每个请求有 15 秒 timeout，写 action 带 30 秒 `expiresAfter`；只对幂等 `/info` 重试，写回执未知时先等 action 过期，再清理，避免迟到开仓。证据追加到 `results/<UTC>-<mode>.jsonl`；不记录 signature 或 wallet，地址和 64 位 hex（含 hash）统一脱敏，控制台只打印步骤名和文件路径。原始查询结果保留必要的 BTC 记录，账户快照保留 ETH 以证明未动。

`SIGINT` / `SIGTERM` 标记停止，当前请求或采样等待结束后清理；不要 `kill -9`。异常后先看最后证据，确认 BTC 是本实验残留，再带报告中的真实 oid 恢复清理：

```sh
# 只有确认残仓、oid 均属于本 spike 后才用；末尾追加待撤的真实 BTC oid，不能照抄示例编号。
pnpm exec tsx docs/spikes/strategy-live-orders/probe.ts cleanup BTC
pnpm exec tsx docs/spikes/strategy-live-orders/probe.ts account BTC
```

`cleanup` 只取消参数所列 oid 的 BTC 挂单，绝不取消 ETH 单；只平 BTC 仓位。若残余名义低于 $10，按任务预算拒绝继续发单，向协调者说明后取得清理例外，不得宣称已清空。触发和盘口深度依赖行情；没有复现就记为未观测。普通成交的实际滑点不能证明上限，保护价结论来自触发前后订单字段。
