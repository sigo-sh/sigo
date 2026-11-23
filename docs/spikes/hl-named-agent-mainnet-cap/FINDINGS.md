# HL named agent mainnet 上限、valid_until 与批签真机行为（spike，SIGLA-1700）

起因：ADR-0207 §5「可登录电脑数 = HL named agent 上限 − mobile − bot」，上限须 mainnet 实测后回填。
（票面写 ADR-0204，该 ADR 已在 387bf28db 改号为 0207。）

- 脚本：[`probe.mts`](./probe.mts)（nktkas SDK 0.33.1、mainnet）；一键跑法：[`run-spike.sh`](./run-spike.sh)
- 原始日志：[`result.json`](./result.json)（只含地址，不含私钥）
- 前情：testnet 批到第 5 把 named 都放行、无淘汰（[`../hl-named-agent-fourth-approve/FINDINGS.md`](../hl-named-agent-fourth-approve/FINDINGS.md)）

## 官方文档口径（2026-10-28 核对）

票面「官方文档未写上限」不准确——上限写在 exchange-endpoint，不在 nonces-and-api-wallets：

| 事项 | 文档原文 / 口径 | 出处 |
|---|---|---|
| 名额 | "An account can have 1 unnamed approved wallet and up to 3 named ones." 子账户另 "additional 2 named agents … per subaccount" | [exchange-endpoint#approve-an-api-wallet](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#approve-an-api-wallet) |
| 有效期 | 名字后追加 `valid_until {timestamp}`；最多 180 天 | 同上 |
| 剪枝 | 同名 ApproveAgent 顶替旧 named；到期；注册账户无资金 | [nonces-and-api-wallets](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/nonces-and-api-wallets) |
| 名称规则 / 长度 | 文档未写 | — |
| 到期后多久从 `extraAgents` 消失 | 文档未写 | — |

按文档最坏口径：3 named − `sigla-mobile` − bot = **电脑 1 台**。本 spike 要确认 mainnet 是否真按 3 强制。

## 跑法（mainnet 写动作，大佬执行）

1. master 用可承受风险的小额 mainnet 地址，须已入金（HL 拒零资产地址的 approveAgent）。
2. 仓库外建 env 文件，一行 `SPIKE_MAINNET_PK=0x…`。
3. `! docs/spikes/hl-named-agent-mainnet-cap/run-spike.sh ~/.sigla-spike-mainnet.env <master 地址>`
   - 约 25 分钟（含最多 20 分钟剪枝轮询）；`MAX_NEW`（默认 8）限新批把数，`PRUNE_WAIT_MIN` 调轮询时长
   - 中途断了：同命令末尾加 `cleanup` 补跑清理
4. 所有 spike agent 私钥只在内存，无人持有；清理把它们同名顶到新随机地址并 60 秒后到期。既有非 spike agent 只记录不碰。

## 结论（mainnet，2026-10-28，master = DEV 钱包 `0x7FEA6971Eb1663623690Edbb779a05DD9440d824`）

实验前 named 已满 3 把：`Mobile QR`（官方 app）、`sigla-agent`（web dev 登录）、`txyz_true.agent`（第三方，大佬拍板牺牲）。
首轮 `PHASE=all`，补测 `PHASE=followup`；日志都在 `result.json`（followup 追加在首轮之后）。

| 问题 | 结论 | 证据（`result.json` step） |
|---|---|---|
| mainnet named 上限 | **3**，满额**拒绝**、不淘汰。报错原文：`Too many extra agents for cumulative volume traded. Current limit is 3` | `cap:1`、`cap:1:evicted`（空） |
| 上限是否固定 | **随累计交易量变化**（报错原文措辞）；阶梯与阈值官方文档未写（exchange-endpoint 只写 3，[rate-limits](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/rate-limits-and-user-limits) 也没有）。0x7FEA 的量级下 = 3 | `cap:1` |
| 满额时同名顶替 | **放行**，旧地址立即从 `extraAgents` 消失，新地址顶上 | `replace:diff`（`oldGone: true`） |
| 同名顶替后的冷却 | 回 `User has pending agent removal`，约 **5–12 s** 内拒绝该账户再批任何 agent；与 ADR-0207 §6「同一账户只允许一个 removal 在途」一致 | `vu:none`、`vu:180d-1h`、`followup:cleanup#1→#2`（6.8 s 后放行） |
| `valid_until` 上限 | now+180d−1h **接受**，链上原值存储；now+180d+1h / 365d **拒绝**，原文 `Agent valid_until already expired.`（与传过去时间同一文案，属误导性措辞） | `followup:vu:180d-1h:stored`、`followup:vu:180d+1h`、`followup:vu:365d`、`followup:vu:past-1h` |
| 无 `valid_until` 后缀的默认有效期 | **90 天**（02:23:58 批 → 存 2027-01-26T02:23:57Z） | `followup:vu:none:stored` |
| 到期后的清理 | 到期**不即时剪枝**，未剪枝前**仍占名额**（02:02:46 到期的 agent 02:23:45 仍让新名字被拒「limit is 3」）。实测剪枝延迟约 **36 分钟**（02:24:59 到期 → 03:00:02 仍在列 → 03:01:03 消失）；剪枝后名额**释放**（04:01 新名字批进） | `cleanup:pruned`、`followup:expired-slot#1`、[`prune-watch.log`](./prune-watch.log)、`post-prune:new` |
| 名称 `sigla-<6 位 base32> valid_until <ms>` | **通过**：`sigla-ww4hrr valid_until 1793160122135` 被接受，链上存名 `sigla-ww4hrr` | `post-prune:new` |
| iOS / Android 真机批签 `siweLogin` + `approveAgent` + `approveBuilderFee` | **未测**，依赖金库策略放宽分支 | — |

### 剪枝监控

只读轮询 `extraAgents`（每 60 s），`txyz_true.agent` 2026-10-28T02:24:59Z 到期：03:00:02 仍在列，03:01:03 消失——延迟约 36 分钟，消失点紧贴整点，**疑似整点批量剪枝**（单样本，未证实）。剪枝后 04:01 批新名字 `sigla-ww4hrr`（60 s 到期）成功，名额确已释放；它本身将在下一次剪枝后消失。

### 副作用

- `txyz_true.agent` 已被顶到无人持有地址并到期——第三方 txyz 需重新授权。
- `Mobile QR` / `sigla-agent` 全程未动。

## 对 ADR-0207 的影响

1. **电脑上限 = 3 − `sigla-mobile` − bot = 1**（新用户量级）。用户若还挂着官方 app（`Mobile QR`）或其他第三方 agent，可能是 **0**。「满额顶掉旧设备」是主流程，不是兜底。
2. 满额顶掉 = 同名顶替：新电脑用被顶设备的 agent 名重批（放行），不要新起名字（被拒）。所以设备名应可复用，server 记 `agent_name` 是必需的。
3. 到期的 agent 在剪枝前（实测约 36 分钟，疑似整点）仍占名额：server 算剩余名额要按链上 `extraAgents` 的条数（含已到期未剪枝），要即时释放名额只能同名顶替。
4. 连续 approve / removal 要间隔或串行重试 `pending agent removal`（≈ 5–12 s）。
5. `valid_until` 校验上限 180 天；30 天会话满足。超限报错文案是 `already expired`，`classifyWalletError` 匹配时别按字面理解。
6. 上限随交易量上调，阈值不公开：server 不该硬编码 3，应读链上实时条数，或以 approve 报错里的 `Current limit is N` 为准。

## ADR-0207 §5 回填

已回填：mainnet 实测上限 3（随累计交易量上调）、电脑数 = 1。见 ADR-0207 §5。
