---
status: accepted
date: 2026-11-09
supersedes: []
amends:
  - 0239-bot-hosted-model-and-model-allowance
superseded_by: []
amended_by: []
codified_in: []
---

# 0255. 云电脑计费：按实例运行秒并入平台额度（原模型额度），独立云电脑熔断

Date: 2026-11-09

## Status

Accepted（2026-11-09，SIGLA-2162 设计会话；大佬授权「按最佳实践代为决策」）。所属 map：SIGLA-2154「Bot 云电脑（Computer）系统设计」。修订 ADR-0239（「模型额度」更名为「平台额度」并扩大口径）、复核 ADR-0254 §3 的 5 分钟待机阈值；术语见 `contexts/bot/CONTEXT.md`「平台额度」「云电脑」「云电脑熔断」。 规格见 [`docs/bot/computer.md`](../bot/computer.md)。

依据：SIGLA-2157 成本模板（`docs/research/bot-computer/cloudflare-capabilities.md` §2，分支 `research/bot-computer-cloudflare`）、SIGLA-2158 / SIGLA-2173 实测（`docs/spikes/bot-computer-sandbox/FINDINGS.md`）、SIGLA-2160（第一版只给聊天 Run、终端 / 文件）、ADR-0254（一所有者一台、`BotComputer` DO、待机）。

## Context

- 云电脑成本几乎全是「内存 × 运行时长」。`standard-1`（0.5 vCPU / 4 GiB / 8 GB）按 CF 单价、CPU 按 100% 计约 **$0.074 / 小时**（内存 $0.036 + CPU $0.036 + 磁盘 $0.002；<https://developers.cloudflare.com/containers/pricing/>），一次 10 分钟分析 ≈ $0.012，比同一 Run 的模型 token 低一个量级。
- 免费档每日托管模型额度 $0.10（BILLING_DB `bot.model_allowance_daily` = 100000 micro-USD），内部按 USD 十进制记账、分桶、先到期先扣（ADR-0239 §3–4）。
- 每 Run ≤ 12 次 tool 调用（`RUN_TOOL_CALL_BUDGET`），`computer__*` 同样计入。
- 云电脑是所有者级共享的一台机器（ADR-0254），多个 Run 同时用也只有一台实例在计费。
- BYOK 所有者的模型成本在自己的 key 上，但云电脑的成本永远由平台承担。
- 云电脑与托管模型的付款方不同：前者是 Cloudflare 账单，后者是 provider 预付余额。

## Decision

1. **一个池子：平台额度。** 「模型额度」更名为**平台额度（Platform Allowance）**：平台为所有者承担的可变成本额度，涵盖托管模型调用与云电脑运行。额度桶、先到期先扣、起步额度 / 入金加赠、对外只给已用比例（Usage）的规则全部沿用 ADR-0239，不另开第二条进度条。
   - 托管所有者：模型调用 + 云电脑都扣它。
   - BYOK 所有者：模型调用不扣（照旧），云电脑扣它。所以 BYOK 所有者也按档位拿到每日额度桶，模型接入方式不影响桶的发放。
   - 权益键 `bot.model_allowance_daily` 改名 `bot.platform_allowance_daily`（BILLING_DB `features` / `plan_features` 一条迁移，值不变）；代码里 `modelAllowance*` 系列随实现票改名。
2. **计量：实例运行秒 × 规格最坏单价**，计在所有者头上，不拆到 Run。
   - 单价 = 规格的内存 + 磁盘预留 + CPU 按 100% 利用率，常量放 `contexts/bot` 的 domain（与 `MODEL_CATALOG` 静态价同理，宁高勿低），全程 BigNumber。
   - 计费区间 = 实例从启动请求发出到停机完成，含空闲到入待机的尾巴、snapshot 保存时长。
   - 多个 Run 共用一台实例只计一次；Run 上只标「用过云电脑」与时长，不分摊花费。
   - 记账时机：`BotComputer` 在每条命令结束时、入待机时，把自上次结算以来的运行秒数经 RPC 报给 `BotOwner`，由 `BotOwner` 按公式扣平台额度（消耗权威仍是所有者 DO）。结算带幂等键（`BotComputer` 生成的区间 id），重试不重扣。
3. **调用前查额度，允许透支一条命令。** 每次 `computer__*` 调用前查「平台额度可用 > 0」，不足即**不执行**，返回 tool 结果 `computer_allowance_exhausted`（不是 Run 失败，模型据此收尾）。已在跑的命令跑完再扣，允许扣成负数；透支上限 = 一条命令的最长时长 + 待机尾巴。托管所有者的模型调用照 ADR-0239 §4 在下一次模型调用前停 Run（`allowance_exhausted`）；BYOK 所有者的 Run 继续，只是云电脑不可用。
   - 用户侧：同一张「Usage 已用尽 · N 点重置 · 升级」卡，文案按「云电脑」与「回答」两种场景各一句，不显示美元数。
   - 用量页：Usage 仍是一个比例；另显示「今日云电脑运行 N 分钟」（时长可见，金额不可见）。
4. **不做第二层时长上限。** 单条命令默认超时 2 分钟，模型可申请至多 10 分钟，到点杀进程并返回结构化超时。单 Run 最坏 12 × 10 min ≈ 2 h ≈ $0.15，每日总量由平台额度兜底，不另设单 Run / 每日云电脑时长上限。
5. **规格统一 `standard-1`，不作权益。** 所有档位同一规格，付费档只多给额度。规格、空闲阈值、命令超时进 KV `BOT_CONFIG.computer`（代码缺省 + KV 覆盖，校验不过 fail-closed 用缺省）。要按档位给大机器时再加一个权益键。
6. **待机阈值维持 5 分钟**（复核 ADR-0254 §3）：尾巴每次至多 ≈ $0.006；snapshot 保存 3–4 s、恢复 < 1 s，再缩短会让一次对话的两轮之间反复冷启动。
7. **存储：不分档。** `/workspace` 统一上限 5 GB（KV 可调），写超即命令报磁盘满。snapshot 所有人都写，不按档位区分。镜像仓库占用（snapshot 数 × 大小）作为运营指标，超阈值告警；规模化前向 Cloudflare 确认 snapshot 价格与 50 GB 上限是否计入（承 ADR-0254 Consequences）。R2 工作区备份费用（$0.015 / GB·月）忽略不计。
8. **云电脑熔断：与托管熔断同一机制、分开的键。** 每次结算写运营指标 `computer_spend`；cron 每 5 分钟聚合当日（UTC）云电脑总花费，达到 KV `computer.dailyBudgetUsd` 即写 KV `computerCircuit`；`BotComputer` 起机前现读（≤ 60 s 生效，读失败 / 形状不对 fail-closed，缺键放行）。熔断期间对**所有所有者**（含 BYOK）不起新机、`computer__*` 返回 `computer_unavailable`；已在跑的命令跑完；托管聊天不受影响。对外叫「云电脑暂时不可用」，不提预算。不做自有的全局并发计数器：CF 起机因容量失败同样返回 `computer_unavailable`，运行实例数作为运营指标告警（提额见 ADR-0254 Consequences）。
9. **免费档可用。** 新增权益 flag `bot.computer`（`free` = 1），供运营按档位整体开关；开着时成本由平台额度兜底，不另设免费档专属规则。
10. **Routine：沿用现有比例规则。** 第一版 Routine 不能用云电脑（SIGLA-2160）。开放时，云电脑花费计入「Routine 来源花费至多占当日可用平台额度的比例（缺省 50%）」这条现有规则，不另设口径；具体规则归 map 的「Routine 使用云电脑」。
11. **对 billing 的接口要求**（billing 仍只下发档位值，计数与拦截在 bot，承 ADR-0236 决策 13 / 14）：
    - 迁移：`bot.model_allowance_daily` → `bot.platform_allowance_daily`；新增 flag `bot.computer`（`free` = 1）。
    - `allowance_grants`（起步额度 / 入金加赠）语义不变，发放的是平台额度。
    - 无新表、无用量上报：云电脑用量不进 BILLING_DB。

## Consequences

- 一条进度条覆盖全部平台成本，以后加加油包、月度额度、交易返额度只是新桶。代价是一次跨 billing / bot / 两壳文案的改名（权益键迁移 + 代码重命名），由实现票承担。
- BYOK 所有者第一次有了「被平台额度挡住」的场景，Usage 卡要在 BYOK 下也能出现。
- 计费偏保守（CPU 按 100% 计），对 CPU 利用率低的会话多扣约一半；换来的是计量不依赖 CF 的用量 API。
- 托管模型故障与云电脑故障互不熔断对方；两个日预算分别在 KV 调。
- snapshot 价格与仓库上限仍是未知数，规模化前须确认，否则可能需要回头给免费档改为「只用 R2 备份」。

## Rejected

- **云电脑单列时长配额（分钟 / 日）**：两条进度条、两套权益键，用户要自己判断哪一条先用完；业界（Manus credits、Claude usage）都是一个池子。
- **另起一套独立 USD 额度**：同上，且与已有的桶、发放、熔断机制重复。
- **按 CPU 秒计**：容器内拿不到 CF 计费口径的 CPU。
- **按命令次数计**：与成本（时长）脱钩，长命令和空闲尾巴都漏算。
- **按 Run 分摊**：多 Run 共用一台实例时分摊规则任意，且用户只看比例，没有收益。
- **付费档给大规格**：终端 / 文件分析用不上多核，先不做。
- **合并进托管熔断**：付款方与物理上限不同（CF 账单 vs provider 预付余额），且会让云电脑花费停掉托管聊天。
- **自建全局并发计数器**：需要单点 DO 协调，CF 账户上限（standard-1 约 1,500 个）已远超早期规模。
