---
status: accepted
date: 2026-11-05
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# 0245. Web 共用电脑凭据保留：接受默认 IndexedDB 持久化，退出走 Log out / 设备管理

Date: 2026-11-05

## Status

Accepted（[SIGLA-1026](https://linear.app/forsigner/issue/SIGLA-1026) 策略裁决）。不改代码、不新增产品开关。

细化并收口 [ADR-0207](./0207-paired-phone-signer-and-phone-sign-requests.md) 留给 SIGLA-1026 的开放项：「是否提供不记住本设备 / 会话级凭据」。不推翻 ADR-0207 §5 §6 的默认 IndexedDB 持久化；2026-10-28 Backlog 清理已明确该默认不变。

相关实现承接：[SIGLA-1704](https://linear.app/forsigner/issue/SIGLA-1704)（扫码登录与配对手机签名器）、[SIGLA-1705](https://linear.app/forsigner/issue/SIGLA-1705)（两端设备管理与撤销）、[SIGLA-1710](https://linear.app/forsigner/issue/SIGLA-1710)（Web 先退出、手机持久撤销待办）。

## Context

### 审计由来（原 Persist Trading Connection）

2026-10-06 设置/交易 parity 审计对照官方齿轮 → Trading 的 **Persist Trading Connection**（默认开；tooltip：缓存 connection signature，免得每次访问都要重新签名建立连接）。我方当时没有对应开关；agent key 落在 IndexedDB。

官方实测只观察到 localStorage 旗标 `hyperliquid.persist_trading_connection` 与 agent key 键 `hyperliquid_agent_<地址>`；为不掉登录态，**off 态下未 reload**——关页 / 重开浏览器后 off 态是否仍要求重新 Enable Trading，**从未实测**。

2026-10-28 Backlog 清理：旧「官方风格 Persist Trading Connection 开关」方案停止直接排开发，改为本票的共用电脑凭据保留策略裁决；关联 SIGLA-1704 / 1705 / 1710。用户目标保留为「共用电脑不想留下可签名凭据」，但明确：**不把「主动退出可清理」等同于「关闭页面自动不留凭据」**。

### 现行代码事实（develop，配对登录路径）

Web 配对登录（ADR-0207）下两份凭据都持久化：

| 凭据 | 存储 | 键 |
|---|---|---|
| 设备会话 Bearer | IndexedDB database `sigla-device-session` / store `sessions` | `sigla.deviceSession.<network>` |
| 设备 agent 私钥（AES-GCM 包裹，包裹密钥为不可导出的 `CryptoKey`） | IndexedDB database `sigla` / store `agent-keys` | `sigla.deviceAgent.<network>.<sessionId>` |

壳注入点：`apps/web/src/platform/auth/agentKeyStorage.ts`（`createStore("sigla", "agent-keys")`）、`deviceSessionStore.ts`。account 内核：`createDeviceAgentSourceWith`（`contexts/account/.../deviceAgentSource.ts`）。

审计票面记录的键形 `sigla.agentKey.<network>.<address>` 是旧外部钱包腿（ADR-0092）的 master 槽位命名；配对路径已改为按设备会话分槽的 `sigla.deviceAgent.*`。同一 IndexedDB store `agent-keys`；本裁决谈的是**持久化策略**，不是键名迁移。

AES 包裹只降低被动 dump 风险，防不了同源脚本可读的主动 XSS——与 ADR-0207 对 Bearer 不加密的说明一致。新建 / 替换 agent key **必须落盘成功**才准进入 `approveAgent`，禁止批准刷新即丢的内存-only key（`agentKeyStorage.ts` 注释与实现）。

### ADR-0207 已写下、待本票确认的行为

ADR-0207 SIGLA-1704 修订段已落地「持久登录」的默认效果，并把「是否提供不记住本设备」显式留给本票。SIGLA-1705 / SIGLA-1710 修订段已分别定义远端踢下线与本机退出三项分报。本 ADR 把这些写成**产品策略裁决**，避免实现票各自再猜。

ADR-0108（`TradingWriteAction`）是交易写路径 interface 收敛，**不定义**凭据寿命；本裁决不改写路径。

## Decision

### 1. 不提供「不记住本设备」/ 会话级 agent 凭据 / Persist Trading Connection 开关

Sigla **接受**当前默认：设备会话 Bearer 与设备 agent key 均持久落入 IndexedDB。

**不**提供：

- 官方风格的 Persist Trading Connection 设置项；
- 「不记住本设备」勾选；
- sessionStorage / 内存-only /「关页即清」的 agent 凭据档。

**原因：**

1. **已有连贯策略。** ADR-0207 §5 §6 把电脑登录设计成最长约 30 天的设备会话：刷新、关标签、重开浏览器后仍登录，是产品意图，不是疏漏。2026-10-28 清理明确默认持久化不变。
2. **共用电脑的退出路径已经存在。** 用户可见出口是 **Log out**（本机）与手机 **Devices** 远端移除（SIGLA-1705），外加 SIGLA-1710 的「先退出、交易授权待撤销」分报——不是再做一个与配对模型平行的「会话级缓存」开关。
3. **会话级档会与现有安全不变量打架。** 本机禁止批准刷新即丢的 agent key；若提供「不持久」档，要么违反该不变量，要么在每次重开浏览器后强迫重新扫码 / 重新开交易，与设备会话续期、未入金后首次开交易等流程冲突，且容易被误读成「关页 = 没留下可签名材料」。
4. **官方 off 态跨会话行为未实测。** 即使要做 parity 开关，判据也缺证据；本票不发明产品范围去追一个未钉死的官方行为。

### 2. 用户可见语义

对用户说清楚的是：

- **登录这台电脑 = 这台浏览器会记住交易连接**（直到你主动退出、被手机踢下线、或会话到期）。
- **离开共用电脑前请 Log out**；也可稍后在手机 Account → Devices 把这台电脑登出 / 撤销。
- **关掉标签页或浏览器 ≠ 退出。** 凭据仍在本机 IndexedDB；能打开该浏览器配置的人仍可能恢复登录态（在会话未到期且本机未清的前提下）。

退出指引落点（已有 UI，本 ADR 不新增面）：账户入口的 Log out、Settings → Devices 的本机 Log out / 登出其他电脑、手机设备管理。文案口吻继续统一「Log in / Log out」（ADR-0207 §8）。

### 3. 行为矩阵

| 事件 | 本机会话 Bearer | 本机设备 agent key | server 设备会话 | 链上设备 agent |
|---|---|---|---|---|
| 刷新页面 | 仍在 | 仍在 | 不变 | 不变 |
| 关闭标签页 | 仍在 | 仍在 | 不变 | 不变 |
| 重开浏览器（同配置文件、会话未到期） | 仍登录 | 仍可用 | 不变 | 不变 |
| 本机 Log out | 清掉（见 §4 `localCleared`） | 清掉（同上） | 结束（见 §4 `sessionEnded`） | 见 §4 `tradingKey` |
| 手机远端移除本机 | 收到 `session.ended` / 再验 401 后清掉 | 一并清掉 | 已结束 | 中继 removal → `userRole` 变 `missing`（从没上链则只结束会话、不撤） |
| 会话自然到期 | 加载时丢弃过期记录 | 对账后按 ADR-0207 处理；可能仍显示为待撤销 | 已过期 | 可能仍占名额直至剪枝 / 手动撤销 |

硬区分：**「主动退出可清理凭据」≠「关闭页面自动不留凭据」。** 后一行不成立，也不作为产品承诺。

### 4. 三项语义必须分开（清理失败 / 后端失效 / 交易授权待撤销）

本机退出的结果模型（实现：`PairedLogoutResult` / `usePairedLogoutFeedback`）是本裁决的用户可见语义真值：

| 字段 | 含义 | 未完成时用户应看到的方向 |
|---|---|---|
| `localCleared` | 本机会话记录与设备 agent key **都**已从本浏览器清掉 | 清理失败：本机可能仍留着可签名凭据；提示再退一次、离开前不要假定已干净 |
| `sessionEnded` | server 侧该设备会话已结束（含本就 401） | 后端未确认结束：会话会自己过期；也可从手机 Devices 登出 |
| `tradingKey` | `none` = 从没上链无需撤；`pending` = 撤销请求已到手机、链上待确认；`unrequested` = 没确认状态或没送到手机 | 交易授权仍待撤销：只说「本机已退出，交易授权待撤销」，**不**虚报「设备已移除」 |

「设备已移除」仅当三项都完成（`localCleared && sessionEnded && tradingKey === "none"`）。撤销请求送到手机 ≠ 链上已失效。

远端移除（手机踢下线）另册：server 会话先结束 + 实时通道推 `session.ended`，Web 清本机凭据；链上 removal 由手机签名、server 串行中继确认（ADR-0207 SIGLA-1705 修订）。会话状态与交易授权在设备列表分两行展示——本裁决确认该分示是产品要求，不是 UI 细节。

### 5. 交给相关票的行为与验证

本 ADR **只记录裁决**。行为落地与验证不在本票重做一遍：

| 票 | 状态（写本 ADR 时） | 承接什么 |
|---|---|---|
| [SIGLA-1704](https://linear.app/forsigner/issue/SIGLA-1704) | Done | 扫码登录、设备 agent 落 IndexedDB、持久登录默认路径；本裁决确认其默认持久化，不要求补「不记住本设备」档 |
| [SIGLA-1705](https://linear.app/forsigner/issue/SIGLA-1705) | Done | 远端踢下线立即失效、设备列表会话态 vs 交易授权分示、从没上链不撤；验证矩阵中的「手机远端移除」行 |
| [SIGLA-1710](https://linear.app/forsigner/issue/SIGLA-1710) | Backlog（实现已部分进 develop：`pairedLogout` / 反馈文案） | 本机退出三项分报、持久待撤销事项、手机稍后手动完成；验证「清理失败 / 后端失效 / 交易授权待撤销」分示与「不虚报设备已移除」 |

后续若要加「不记住本设备」，必须新 ADR 推翻本决策，并同时修订 ADR-0207 的设备会话寿命模型——**不得**在设置里私自加官方风格开关。

## Consequences

- 设置 / Trade settings **不出现** Persist Trading Connection；parity 审计里该项以本 ADR 为「有意不做」的依据。
- 共用电脑场景的安全叙事收敛为：**持久登录 + 显式退出 / 远端撤销**，与扫码配对、手机签名器模型一致。
- SIGLA-1026 裁决完成后，由人关闭该旧方案票；关闭前不以相关票「存在」代替本 ADR。
- ADR-0207 文中「是否提供不记住本设备由 SIGLA-1026 裁决」以本 ADR 为准：答案为**否**。

## Rejected Alternatives

- **官方风格 Persist Trading Connection 开关（off = 会话级存储）。** 2026-10-28 已取消直接排期；官方 off 跨会话行为未实测；与配对设备会话模型重复且易误导。
- **默认改为 sessionStorage / 关页即清。** 推翻 ADR-0207 已定默认；破坏 30 天设备会话与「落盘成功才 approveAgent」不变量；把关页伪装成退出。
- **只清 agent key、保留 Bearer（或反过来）。** 半清会留下可恢复登录或可签名碎片；退出必须两项一起谈，分报用 §4 三字段，而不是静默半清。

## Residual human verification

本 ADR 不要求新开实测才能成立。下列项仅作残留记录，供登录 / 安全专项选用：

1. **官方 Persist Trading Connection = off 后 reload / 重开浏览器**是否要求重新 Enable Trading、agent key 落到何处——2026-10-06 审计**未测**；因本产品不做该开关，不阻塞本裁决。
2. SIGLA-1710 若仍有未勾 AC（真实 workerd／D1／DO + 手机手动完成 testnet 证据），按该票补验证，不回写为本 ADR 的开放产品范围。
3. 共用电脑「离开前 Log out」的发现性（文案是否够醒目）属 UX 打磨，另票；本 ADR 只钉策略与语义，不扩设置面。
