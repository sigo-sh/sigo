# HL named agent 满 3 把后再批第 4 把：拒绝还是淘汰？（spike，SIGLA-1473）

起因：SIGLA-1463 D3 的多设备 agent 命名策略（`sigla-mobile` / web 另一名 / 官方 app 占一把）依赖
「named 满 3 把后再批第 4 把不同名 agent」的行为。HL 文档只写了上限，没写满额后的行为。

- 文档：<https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#approve-an-api-wallet>
  原文口径：1 把 unnamed + 最多 3 把 named；同名重批顶替旧 agent。
- 脚本：[`probe.mts`](./probe.mts)（nktkas SDK 0.33、testnet；master 私钥由脚本从 `ENV_FILE` 的 `DEV_WALLET_PK` 读，不经 shell；
  agent 地址全部 `generatePrivateKey()` 一次性生成，私钥不落盘）。一键跑法：[`run-spike.sh`](./run-spike.sh)。
- 原始日志：[`result.json`](./result.json)（只含地址，不含私钥）。
- 环境：testnet，2026-10-16。master = `0x7FEA6971Eb1663623690Edbb779a05DD9440d824`（大佬拍板改用：0x6098 是 Privy 内嵌钱包，本机无私钥）。
  perps accountValue 7.06 USDC，满足 approveAgent 的入金门槛。

## 实验前现状（`extraAgents`，2026-10-16T16:45:28Z）

| name | address | validUntil |
|---|---|---|
| `sigla-agent` | `0x2b60e528afad8ad4a5ceeb63ce1cccb2d89ef814` | 2027-04-10T00:26:14Z |
| `Mobile QR` | `0x588beef61259cd828733753deb66574e3c99eb38` | 2027-01-07T10:36:34Z |
| `sigla-spike` | `0x94574e683edadc807d5704e555102d5cde71c8f2` | 2027-01-03T07:49:00Z |

named 已满 3 把、0 把 unnamed——正是题目要的场景，补位循环（spike-a/b/c）整体跳过。
`Mobile QR` 是官方 app 扫码登录留下的占位（非 `sigla*`，只记录不删）。

## 结论

| 问题 | 结论 | 证据 |
|---|---|---|
| 3 把 named 满额时批第 4 把**不同名** `spike-d` | **成功**，`/exchange` 回 `{"status":"ok","response":{"type":"default"}}`；`extraAgents` 变 **4 把**，**无任何淘汰**（三把旧 agent 原样在列） | `result.json` `fourth:spike-d` / `fourth:spike-d:extraAgents` |
| 再批第 5 把不同名 `spike-a` | 同样 `status: "ok"`，`extraAgents` 变 **5 把**，仍无淘汰 | `replace:spike-a` / `replace:spike-a:extraAgents` |
| 文档「最多 3 named」 | ⚠️ **testnet 未强制**（至少到 5 把都放行）。真实上限是多少、是否有上限、mainnet 是否同样：**未验证** | 本轮只批到 5 把即停 |
| 同名顶替（旧 `spike-a` 地址消失、新地址出现） | **未验证**：本账户实验前没有 `spike-a`，这一步实际测成了「第 5 把不同名」；按大佬指示不补跑 | `replace:diff` 的 `oldSpikeA: null` |
| 拒绝文案 | 没拿到——因为根本没被拒 | — |

实验后列表（2026-10-16T16:45:33Z）：

| name | address | validUntil |
|---|---|---|
| `sigla-agent` | `0x2b60…f814` | 2027-04-10 |
| `Mobile QR` | `0x588b…eb38` | 2027-01-07 |
| `sigla-spike` | `0x9457…c8f2` | 2027-01-03 |
| `spike-d` | `0x6bcfc1a179fbf270f6002b64fe334b83252d921e` | 2026-10-16T17:45:28Z |
| `spike-a` | `0x4ee0c6ab42e396ff43673ef45b20b4eb93aecb3b` | 2026-10-16T17:45:30Z |

### 脚本已知 bug（已修）

首轮日志里 `fourth:diff.fourthPresent` / `replace:diff.newPresent` 为 `false`，**不是** HL 没登记——
是脚本拿 viem 的 checksum 地址（`0x6bCF…921E`）与 `extraAgents` 返回的全小写地址做 `===`。
结论以各步 `extraAgents` 的 `list` 为准（新地址均在列）；`probe.mts` 比较处已改为小写化，`result.json` 保留首轮原始日志不重跑。

## 清理状态

- `spike-d` / `spike-a` 的 `valid_until` 均为 2026-10-16T17:45Z 左右（批准时刻 + 1 小时），到期由 HL 自动 prune，不需要手动处理。
- `sigla-agent` / `sigla-spike` / `Mobile QR` 全程未动、未被淘汰——web dev 登录与官方 app 都不需要重新 Enable Trading。
- 未删除任何既有 agent，未补批任何 agent。

## 对 SIGLA-1463 D3 三名额策略的建议

1. **「最多 3 把 named」不是实测到的硬约束，但也不能依赖它不存在**：文档口径仍是 3，testnet 放行到 5 把可能是
   testnet 特有、也可能是未公开的更高上限或延迟清理；mainnet 行为未验证。D3 的设计应当在「3 把就满」的最坏假设下仍能工作。
2. 命名策略**保持 `sigla-mobile` / web 另一名**（如现有 `sigla-agent`）：两壳各自同名重批顶替自己那把，与官方 app 的
   `Mobile QR` 互不挤占；三个名字正好落在文档口径的 3 把之内，不依赖本次观察到的「超额放行」。
3. 文案层面：本轮没拿到满额拒绝原文，`classifyWalletError` 暂无可匹配的关键字；若 mainnet 真有硬上限，报错原文仍需另测
   （可用本脚本原样跑 mainnet，但 master 要换成可承受风险的账户）。
4. 「同名顶替」仍是文档口径（且 `sigla-agent` 历史上一直靠它续期），本轮未实测；若 D3 要把它作为关键假设，建议单独补一轮
   「同名第二把」实验（批 `spike-x` 两次，看旧地址是否消失）。
