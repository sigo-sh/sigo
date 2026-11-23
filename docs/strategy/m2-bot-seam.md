# 策略脚本 M2：strategy ↔ 执行环境写管线接缝（对齐材料，SIGLA-2039）

> **现状（SIG-92 对齐）**：本文成文时写管线在 Bot 里；SIG-86 / 87 / 88 / 90 / 91 之后它是**交易执行环境**（`contexts/trade-execution`，跑在 `apps/execution`）。下文的「Bot」凡指写管线 / 闸 / 执行账本 / 委托签名，读作「执行环境」；strategy 的 `BOT` binding 现为 `EXECUTION`，命名入口 `StrategyWriteRpc` 现为 `TradeExecutionRpc`（见 [ADR-0320](../adr/0320-trade-execution-environment-own-context-and-worker.md) §6）。strategy 侧端口 `LiveTradingGateway` 契约不变。代码位置以 [`contexts/trade-execution/CONTEXT.md`](../../contexts/trade-execution/CONTEXT.md) 为准，下文的行号 / 文件位置是 2026-11-06 的快照。

- 状态：**已通过**（2026-11-13 大佬拍板：spec §12 的 12 条全部按本文提议通过，不再等对齐；§3 第 5、9 条原本留给 0xzio 定的两处已取保守做法）。0xzio 在 review 实现时仍可改方案，改了回写 spec §12 和本文。
- 依据：spec §11（M2 细则）、§12（M2 Bot 改动清单）、ADR-0218 / ADR-0217 / ADR-0231。
- 本文件里的 Bot 现状是 2026-11-06 对着 develop `87dab3fe9` 核对的结果，每条后面附了代码位置。

## 1. 为什么要改 Bot

实盘下单走 Bot 写管线，复用它的风控闸、执行账本、审计和委托签名（spec §11.1、ADR-0231）。M1 的原则是「strategy 适配 Bot 现有框架」，M2 做不到这一点：写管线里有几条规则是按「模型在环的 bot」设计的，策略单（不调用模型、按收盘批量下单）碰上它们就会被误拦，有的拦的还是平仓。

## 2. 接口契约（strategy 侧端口，草案）

strategy 在 `contexts/strategy` 的 application 层定义一个端口。`apps/strategy` 里写一个适配器，经 service binding 调 `apps/bot` 的 RPC 入口，再转进所有者的 BotOwner DO。在 Bot 改完之前，strategy 侧先对着 fake 实现开发（M2 第 2 波）。

```ts
/** strategy 看到的「实盘写」端口；实现在 apps/strategy，经 service binding 调 apps/bot。 */
interface LiveTradingGateway {
  /** 启动预检与委托到期判断用（spec §11.1、§11.6）。 */
  readiness(owner: OwnerId): Promise<LiveReadiness>;
  /** 一次只提交一个 HL action，返回结果；同一个 key 重发时幂等。 */
  submit(owner: OwnerId, request: LiveWriteRequest): Promise<LiveWriteOutcome>;
}

interface LiveReadiness {
  network: "mainnet" | "testnet";
  masterAddress: string | null;            // 委托绑定的主账户；strategy 拿它直接读 HL info
  delegation: { status: "active" | "inactive" | "rotating"; validUntil: number | null };
  policy: {
    mode: "per_trade" | "auto";
    killSwitch: boolean;
    maxOrderNotionalUsd: string;
    maxDailyNotionalUsd: string;
    maxLeverage: number | null;
    dailyActionBudget: number;
    perMinuteActionLimit: number;
  };
}

interface LiveWriteRequest {
  deploymentId: string;
  /**
   * 幂等键：同一部署、同一根 K 线、同一序号只会下一次。cloid 由它派生（§12 第 7 条）。
   * `source: "sync"` = 分钟对账补挂的离场单（`barOpenTime` 取补挂那一分钟的起点，SIGLA-2045）；`source: "lifecycle"` =
   * 暂停 / 停止 / 换版本 / 回撤上限发出的撤单与平仓（`barOpenTime` 取操作那一刻，SIGLA-2047）。派生 cloid 时要带上它。
   */
  key: { barOpenTime: number; seq: number; source?: "sync" | "lifecycle" | "breakout_sync" | "breakout_replace" };
  /** 部署覆盖层的输入（§12 第 3 条）：Bot 闸用它做「只能更严」的检查。 */
  override: { coin: string; leverage: number; maxOrderNotionalUsd: string };
  action:
    | { kind: "order"; coin: string; side: "buy" | "sell"; size: string;
        type: "ioc" | "gtc"; limitPx: string | null; triggerPx?: string; triggerKind?: "tp"; reversalSize?: string; reduceOnly: boolean }
    | { kind: "position_tpsl"; coin: string; tpTriggerPx: string | null; slTriggerPx: string | null }
    | { kind: "trailing_stop"; coin: string; retracementPx: string; activationPx: string | null }
    | { kind: "cancel"; coin: string; oids: number[] }
    | { kind: "set_leverage"; coin: string; leverage: number; isolated: true };
}

type LiveWriteOutcome = { breakoutFallback?: "trigger_already_crossed" } & (
  | { status: "applied"; orders?: { oid: number; cloid: string | null; role: "tp" | "sl" | "trailing" }[] }                                        // set_leverage、cancel 等不产生订单的动作成功
  | { status: "filled"; cloid: string; oid: number; filledSize: string; avgPx: string; fee?: string }
  | { status: "partially_filled"; cloid: string; oid: number; filledSize: string; avgPx: string; fee?: string }
  | { status: "resting"; cloid: string; oid: number }
  | { status: "rejected"; cloid: string | null; reason: string }   // HL 拒单，原因照抄 HL
  | { status: "denied"; reasons: string[] }                       // 风控闸拒（含「需要审批」按拒处理）
  | { status: "unknown"; cloid: string }                          // 发出去了但查不到结果 → 部署立即暂停
);
```

- `fee` 缺省暂计 0，SIGLA-2045 从 userFills 补实收；`applied.orders` 可返回仓位级离场单的 oid，供替换 / 撤单。
- 读 HL 账户（仓位、挂单、成交、资金费）**不走 Bot**：strategy 拿 `masterAddress` 直接调 HL info（spec §11.5）。
- 价格和数量在 strategy 侧按 HL 规则取整。带 `triggerPx` 的开仓单使用独立触发单。市价突破取 `type: "ioc"` 和 `limitPx: null`，由 Bot 设置保护价。限价突破取 `type: "gtc"` 和显式限价。两者都走账户开仓额度与 kill switch 检查，用 oid 对账和撤单。突破反手时额外给 `reversalSize`，Bot 核对旧仓后，部署覆盖层与所有者的单笔、当日额度都按新增仓位计名义。已穿价时回执记录 `breakoutFallback`。分钟对账的净开仓替换使用 `breakout_replace`，撤单和只减仓修正使用 `breakout_sync`。先发 Bot，再发 strategy，因为旧 Bot 的严格请求校验会拒绝新增字段和幂等命名空间。
- SIG-208 的分批止盈用 `triggerKind: "tp"`、`triggerPx`、`reduceOnly: true`、`type: "ioc"`、`limitPx: null` 和显式数量，禁止带反手数量。Bot 核对平仓方向和当前仓位数量，沿用只减仓闸和触发市价保护，按 `grouping: "na"` 发独立档单。按 cloid 查询未知回执，按 oid 对账成交。先更新 Bot 的写契约，再更新 strategy。见 [SIG-208 实测](../spikes/strategy-tiered-take-profit/FINDINGS.md)。

## 3. 清单逐条（spec §12 第 1–9 条）

| # | 事项 | Bot 现状 | 提议 |
|---|---|---|---|
| 1 | RPC 入口 | 只有 bot → strategy 一个方向；`apps/bot` 没有 `WorkerEntrypoint`，写管线在 BotOwner DO 里（`apps/bot/src/owner/BotOwner.ts:452-481`） | `apps/bot` 新增 `StrategyWriteRpc`（`WorkerEntrypoint`），提供 `readiness` / `submit` 两个方法，按 owner 转进 BotOwner DO；`apps/strategy` 加一个 `BOT` service binding |
| 2 | 写意图来源 | `source` 只有 `user` / `routine`（`contexts/bot/src/domain/value-objects/enumValues.ts:14`），挂在请求上下文里 | 新增 `strategy_deployment`，带 `deploymentId`；审计的 `intent_created` 记录来源和部署 id |
| 3 | 部署覆盖层 | 闸里只有所有者一层生效（`writePolicyGate.ts`、`tradingPolicy.ts:5`） | 来源是策略时多查三项：币必须是部署的币；单笔名义 ≤ `override.maxOrderNotionalUsd`（只查开仓；reduce-only 下单与撤单不查，同下文 B：亏损后仓位名义必然超过「权益 × 杠杆」，查了就平不掉仓，SIGLA-2047）；杠杆 ≤ `override.leverage` |
| 4 | 策略单不等审批 | `needs_approval` 会建审批卡 | 来源是策略时，`needs_approval` 直接按 `denied` 返回，原因照列 |
| 5 | kill switch 放行降风险写 | kill switch 连撤单也拦（`writePolicyGate.ts` `floorDenialsOf`） | 拉下后仍放行 `cancel` 和 reduce-only 的 `order`，**只限策略来源**（2026-11-13 定，Bot 自己的 Run / Routine 照旧全拦） |
| 6 | 调杠杆 | `hl__set_leverage` 只允许 `user` 来源（`HlLeveragePipeline.ts:115-119`） | 允许策略来源调「本部署币的逐仓杠杆」 |
| 7 | cloid | 由审批 id 派生（`venueExecution.ts:55-64`） | 策略来源改由 `deploymentId + barOpenTime + seq` 派生；执行账本仍在 Bot，幂等照旧 |
| 8 | 限频统计 | `/exchange` 没计入 `hl_request`（`BotOwner.ts:464`） | 下单网关也挂上 meter |
| 9 | 委托状态与续期提醒 | 续期提醒不知道有策略依赖它 | 由 `readiness` 提供委托状态；续期推送里带上「依赖它的实盘部署数」（**strategy 在 `readiness` 调用时顺带把数量报给 Bot**，2026-11-13 定；Bot 不反查 strategy）。strategy 侧（SIGLA-2050）：有实盘部署的所有者每分钟调一次 `readiness`（分钟对账时），每根收盘推进、停止、恢复实盘部署时各调一次；`rotating` 当作写照常可用 |

## 4. 新发现的三处冲突（2026-11-06 大佬已同意下面的提议，已并入 spec §12 第 10–12 条）

核对 `contexts/bot/src/domain/calculators/write/writePolicyGate.ts` 时发现，下面三条会让策略单**平不掉仓**，或者正常收盘时就被拒：

**A. action 预算连平仓也拦。** `floorDenialsOf` 对所有写（包括 reduce-only 平仓和撤单）检查每日 action 预算和每分钟 action 限额：每分钟硬上限 10（`tradingPolicy.ts:88-97`），每日默认 100。同一所有者有几个同周期的部署时，收盘那一分钟一起下单（开仓 + 止损止盈 + 追踪止损，各算一个 action），很容易超过 10，被拒的可能是平仓。

- 提议：策略来源的**只减仓写**（reduce-only 下单、撤单）不受 action 预算约束，和第 5 条同理：降低风险的写不该被额度挡住。开仓类照常计入。strategy 侧在同一收盘时按所有者排队，每分钟提交的开仓类 action 不超过剩余额度，超出的顺延到下一分钟（市价开仓最多晚 1 分钟），并推送说明。

**B. 当日名义上限默认 $1,000，平仓也计入。** `gateHlOrder` 对每一笔（包括 reduce-only）都把名义加进当日累计，超了就是 `needs_approval`。按第 4 条会被拒，也就是平不掉仓。一个初始资金 $1,000、1x 的部署，一开一平就是 $2,000。

- 提议：策略来源的只减仓写**不计入、也不受**单笔和当日名义上限约束。开仓照常计入。另外在启动预检里提示：「按初始资金 × 杠杆估算，每天一个来回就需要当日名义上限 ≥ X」，不够就提示先去手机上调高（spec §11.1 的预检只查了单笔上限）。

**C. 模型来源检查。** 闸要求 `modelOrigin === "preset"`，否则按 `custom_endpoint` 转人审（`writePolicyGate.ts:413`），`null` 也按这条处理（fail-closed）。策略单没有 Run、没有模型，这一条恒成立，结果恒被拒。`tainted` 同理。

- 提议：来源是策略时跳过模型相关的检查（`custom_endpoint`、`tainted_context`、Routine 四条件）。策略脚本的定义就是运行时不调用模型（ADR-0224），这些检查防的风险在这里不存在。

## 5. 落地情况

**SIGLA-2041（2026-11-13）**：第 1、2、7、8、9 条，以及第 4、12 条（不做的话策略单恒被拒）。

- 第 1 条：~~`apps/bot` 的命名入口 `StrategyWriteRpc`~~（SIG-90 已删，改为 `apps/execution` 的 `TradeExecutionRpc`：`request`（`strategy_deployment` 来源）/ `readiness` / `retireDeployment` / `grantLiveDeployment`，实盘部署经名册闸，见 ADR-0320 §6），契约仍用 strategy 的 `LiveTradingGateway`；`apps/strategy`
  加 `BOT` binding，真适配器替换了 `bot_unavailable` 占位。RPC 断了适配器重发一次同一个键，还断着回 `unknown`（cloid 自己算）。
- 第 2 条：来源 `strategy_deployment`；审批与执行账本不记 bot、记部署 id（DO 迁移 v46）；审计 `intent_created` 记来源、部署 id 与幂等键。
- 第 7 条：幂等键 = `命名空间:K 线:序号`（`liveWriteKeyOf`），cloid = `liveCloidOf(部署, 幂等键, 腿)`，两边共用一份。同一笔至多一张审批，
  重发按它收口、原样回结果。
- 第 8 条：写管线与委托开通（`approveAgent`）的 `/exchange` 都记 `hl_request`，endpoint = `exchange:<action type>`。
- 第 9 条：`readiness` 已给委托状态（`active` / `rotating` / `inactive`）与到期时刻。**续签在途时写不了**：HL 按名字顶替 agent，新 key
  落账前 Bot 暂停用旧 key 签名（`signingDelegation`），这时的写回 `denied: delegation_rotating`——strategy 不计连拒、不暂停部署，下一根
  （分钟对账补挂、暂停 / 停止的撤单平仓各自重试）照常再发。所以本条的「`rotating` 当作写照常可用」落地为「当作委托有效、不暂停」。续期提醒带上依赖它的实盘部署数由 **SIGLA-2152** 落地：
  strategy 在分钟对账、收盘推进、停止、kill switch 暂停时问 Bot（`readiness(owner, { liveDeployments })`，运行中 + 暂停中）顺带报数，Bot 存
  最新一次与时刻（DO 迁移 v47），7 天续期提醒里注明「续期后你的 N 个实盘部署才不会暂停」；26 小时内报过、大于 0 才带（只要还有实盘部署
  每根收盘都会报，大佬 11-13 定）。开实盘、恢复时的 `readiness` 不报（下一根收盘补上，最晚 1 天）；停止时报的是停之前的数，最后一个停了
  之后 26 小时内的提醒可能多算（大佬选的取舍）。
- 契约细节：`rejected.reason` 给 Bot 的分类码（如 `insufficient_margin`），不是 HL 原句；按 cloid 回读才查到的成交没有均价、执行被驱逐
  打断又回读不出（`interrupted`），都回 `unknown` 交给 strategy 查清；建好审批没来得及放行就过期（确定没发出）回 `denied: expired`；
  仓位级止盈止损只挂上一部分（有腿被拒 / 查不清）回 `unknown`（不能当成已经保护上），全挂上但有一条触发腿没读到 oid 就
  `applied.orders` 不报触发腿（分钟对账认领）；追踪止损协议不带 cloid，结果不明时
  strategy 不按 cloid 查（`lookupCloid` 只认下单）；离场单只挂新的、不替换所有者手动挂的整仓 TP/SL；`set_leverage` 在 2042 之前回 `unsupported_action`（已由 2042 放开）。

**SIGLA-2042（2026-11-13）**：第 3、6、10、11 条与 ADR（[ADR-0285](../adr/0285-strategy-deployment-writes-through-bot-write-pipeline.md)）。

- 第 3 条：部署覆盖层只会多拒——币不是本部署的一律拒（`deployment_coin_mismatch`，撤单查每个目标）；开仓名义超
  `override.maxOrderNotionalUsd`（`deployment_order_notional`）、开仓时该币杠杆 / 调杠杆的目标杠杆超运行配置（`deployment_leverage`）、
  不是逐仓（`deployment_margin_mode`，spec §11.2）；杠杆或保证金模式读不到也拒。随意图存进审批，执行前重报再查。
- 第 6 条：策略来源可调本部署币的逐仓杠杆，已是该设置也照发、回 `applied`（开实盘第一笔写就是它）。
- 第 10、11 条（Bot 侧）：只减仓的写 = reduce-only 下单、撤单、仓位级止盈止损、追踪止损（2026-11-13 大佬定，含离场单）；不受
  action 预算、名义上限，也不计入用量；所有者切回每笔确认后这些写照常、开仓照拒（大佬定）。另补一处（实现时补的，待 0xzio review）：
  reduce-only 下单不受白名单约束（同 `hl__close_position`）。
- 第 10 条 strategy 侧由 **SIGLA-2342** 落地，见下。
- 「策略单与 bot 的写合并计入所有者用量」本来就成立（同一个执行账本、按网络算），补了测试。

**SIGLA-2051（2026-11-13）**：第 5 条。kill switch 拉下后 Bot 仍放行策略来源的只减仓写（撤单、reduce-only 下单、仓位止盈止损 / 追踪
止损），Bot 自己的照旧全拦；拉闸那一刻 Bot 经 `StrategyRpc.killSwitchEngaged` 通知 strategy（大佬 11-13 定），strategy 问 `readiness`
确认后暂停全部运行中的实盘部署（撤未成交的开仓单，持仓与离场单不动，推送 `paused_kill_switch`），通知没到时分钟对账 / 收盘兜底；拉着
不能恢复（409 `KILL_SWITCH`，大佬 11-13 定），解除不自动恢复。mobile 还没有 kill switch 的开关（web 只能拉下、解除只在手机），归 SIGLA-2343，在那之前横幅与报错不指具体页面。

**SIGLA-2342（2026-11-14）**：第 10 条 strategy 侧，只改 strategy，Bot 不动。所有者 DO 记下过去 60 秒发出的开仓类写（`owner_state`），
收盘发开仓单前按 `readiness` 的 `policy.perMinuteActionLimit` 看剩余额度，用满了就停在这一笔、到点用同一个键接着发；Bot 仍只因
`minute_action_limit` 拒（Bot 自己的写占了额度）也这样顺延，依赖的是「闸拒不建审批、同一个键重发会重新过闸」（`requestStrategyWith`），
Bot 改这条之前要先知会 strategy。顺延不计连拒，记 `live_deferred` 并推送；只减仓的写不排队。细节见 spec §11.2「开仓按所有者排队」。

## 6. 通过后的产出

- spec §12 每条已写上结论（2026-11-13，全部同意；第 5、9 条写明取的做法）。
- ADR：「策略部署来源在写管线里的规则」随 SIGLA-2042（闸的部署覆盖层与放行规则）一起写，ADR-0218 的修订或新 ADR。
- review 方式：大佬这边写，改写管线（现 `contexts/trade-execution/**` / `apps/execution/**`）的提交请 0xzio 事后 review。
