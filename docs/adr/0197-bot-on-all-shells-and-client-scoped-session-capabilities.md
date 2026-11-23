---
status: accepted
date: 2026-10-26
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# 0197. Sigla Bot 三端化：会话按客户端分级，动钱的确认只在手机

Date: 2026-10-26

## Status

> **2026-10-27 · Superseded in part by [ADR-0201](./0201-trade-page-bot-tab-in-order-column-and-web-bot-orders-confirm-in-app.md)**：§2 表中「M2 交易审批」在 web / desktop 由「推到手机」改为应用内确认即由 Bot 下单；同一行的「启用 / 撤销 bot 的 agent 授权、调高策略闸」仍推到手机。

Accepted（桌面端设计会话，大佬授权按最佳实践决策）。尚未实现。

推翻 2026-10-23「Bot 只在 mobile」的产品裁决（SIGLA-1649 / PRD D22），以及登录方案文档的非目标「Bot 不上 Web / 桌面」与 Q2「Bot 只认 mobile 会话」。[ADR-0188](./0188-bot-server-hosted-agent-key-execution-topology.md) 的执行拓扑与威胁模型不变。

## Context

产品方向定为「AI agent 交易工作台」，Bot 是核心。桌面是 Bot 与交易页并排的主场：bot 能看到用户正在看的币与仓位，用户在图表旁派活。手机仍是身份根与随身审批端。

原先只认 mobile 会话，是怕 Web 会话泄露后指挥持有服务端 agent key 的 Bot 下单（ADR-0188 T1）。这个风险来自「谁能批准动钱」，不来自「谁能聊天」。把两者拆开，Bot 就能安全上 Web / 桌面。

## Decision

### 1. 三端都有 Bot，同一 owner、同一线程

`apps/web` 与桌面壳（[ADR-0198](./0198-desktop-shell-electron-bundled-web-renderer.md)）装配 Bot 渲染器，消费 `contexts/bot` 的 headless 层。Bot 的 owner 仍是 `user_id`（ADR-0189），三端看到同一组 bot、同一条线程、同一份未读。

### 2. users 会话按 `client` 分级

| 能力 | mobile | web / desktop |
|---|---|---|
| 聊天、研究、查看 Run | ✓ | ✓ |
| 确认提案：写画像、建 / 改 Routine | ✓ | ✓ |
| 建 / 删 bot、改职能说明、录入 BYOK 凭证 | ✓ | ✓ |
| 删除全部 Bot 数据、停用所有者 | ✓ | ✓（二次确认） |
| **M2 交易审批、启用 / 撤销 bot 的 agent 授权、调高策略闸** | ✓（原生确认面 + user presence） | ✗ 推到手机 |

- 判定在服务端按会话的 `client` 做，不信客户端自报能力。`client` 在会话签发时由配对或登录腿写入（ADR-0196），会话生命周期内不可改。
- web / desktop 遇到「推到手机」类动作：落一条待审批，经推送送达手机，Web 侧只显示「已发送到你的手机」与状态。
- 会话泄露的上限因此是：读数据、改 Routine 与画像、烧用户自己的模型凭证。动不了钱，也改不了授权边界。

### 3. Bot 上下文引用只传领域 ID

Web / 桌面把当前页面上下文（coin、仓位、挂单）作为附件带进对话时，只传领域 ID（coin / oid），不传展示数字。bot 用研究 tool 重新读，守住「模型引用的数字只能照抄 tool 结果」。

### 4. 推送与通知

- mobile 保持系统推送。
- 桌面在运行时经 Bot WS 收事件，发系统通知；不注册离线推送。
- 浏览器 Web 只在页面打开时显示站内提示。

## Consequences

- `apps/bot` 鉴权从「只认 mobile」改为按 `client` 查能力表；能力表归 `contexts/bot` domain。
- Bot 改动面、票与 QA 从此要列 `apps/web`（与桌面壳）。
- 登录方案文档对应条目作废，已同步修订。

## Rejected Alternatives

- **Bot 只在 mobile**：放弃桌面这一主场，产品核心只能在 6 寸屏上用。
- **Web / 桌面只读 Bot**：提案确认是非金融操作，挡在手机上只会制造无谓的设备切换。
- **Web / 桌面也能批交易（加二次密码等）**：浏览器与桌面进程的密钥与输入都更弱，动钱的确认应留在有原生金库与生物识别的那一端。

## 修订（2026-10-31，SIGLA-1830）

经大佬授权按最佳实践直接决策。§2 能力表里「启用 / 撤销 bot 的 agent 授权只在手机」细化为两档：`requestAgentGrant`（签发激活 / 续签请求、停用即销毁委托 key）三端都能发起，`manageAgentGrant`（交回签名、放弃请求）仍只手机。启用 / 续期的 master 签名仍只在手机上发生（Web / 桌面转成手机待签请求，见 [ADR-0207](./0207-paired-phone-signer-and-phone-sign-requests.md) 2026-10-31 修订）；停用是收窄能力，与 kill switch 同向，故允许电脑当场生效，链上授权的撤销由手机签一次收口。
