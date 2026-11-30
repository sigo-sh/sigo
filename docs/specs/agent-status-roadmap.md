# Agent 状态、Inbox、快速回复、通知：分阶段路线

本文件只记阶段目标、顺序和验收方式。技术决策以 [ADR-0007](../adr/0007-agent-status-inbox.md) 为准，外部平台事实见 [推送调研](../research/agent-status-push.md)，core 字段与状态映射见 [领域模型](../domain-model.md) 第 0、1 节。尚未开票。

## 现状（2026-11-25）

| 面         | 已有                                                                                                                                                              | 证据                                                     |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| core 字段  | 读 `reported`、`status.state`、`created_ms`、`status_ms`、`turn`、`foreground`                                                                                    | `contexts/terminals/src/infrastructure/core-inbox.ts`    |
| Inbox 投影 | 只投影 `blocked`；请求身份 `(createdAt, turn, blockedAt)`；`resolve` 给出 current / handled / superseded / unverifiable / terminal_unavailable / core_unavailable | 同上，`contexts/terminals/src/contract.ts`               |
| 推送       | Companion 每 5 秒扫一次，直连 Expo Push；固定文案「有待处理事项」，data 只有 AES-GCM 密封的 `deliveryId`；按 (设备, 请求) 去重，回执与 `DeviceNotRegistered` 清理 | `contexts/notifications/src/server.ts`                   |
| 中继       | 手机的 `/api/inbox`、`/api/inbox/open`、`/api/push/register` 走中继隧道，推送本身不经中继                                                                         | `apps/companion/src/http.ts`、HERD-47（478fe45e）        |
| 手机       | 单台电脑的「待处理事项」子页：只列 blocked，手动刷新，点开核对后进终端；登记加密提醒按钮                                                                          | `apps/mobile/src/inbox.tsx`、`push-notifications.ts`     |
| 桌面 / Web | 没有 Inbox，也不显示 agent 状态                                                                                                                                   | `apps/web/src`、`apps/desktop/src` 无相关代码            |
| 接管       | 控制事件 `owner: none/self/other`，不带是谁                                                                                                                       | `contexts/terminals/src/application/terminal-control.ts` |

## core 能力三分（herdr-core 0.1.22 隔离实测）

- **已用**：`reported`、`status.state`、`turn`、`status_ms`、`created_ms`、`foreground`、`name`/`title`。
- **core 有但没用**：`status.kind`（permission / question / auth）、`status.msg`（问题文本）、`status.title`、`status.progress`、`status.app`、子记录 `records`、`parent`（helper）、`foreground.cwd`、`events.subscribe` 事件流、`terminal.read` 读末尾几行、`terminal.keys` 发命名按键、`done` / `error` / `idle` / `working` 四个状态。
- **core 没有**：请求编号（同一段 blocked 内换问题，`status_ms` 和 `turn` 都不变）、条件输入（`if` 只能比 idle/working）、输入来源与处理者、viewer 变更事件。

## 缺口表

| 设计稿要求                                     | 画板                              | 依赖                                                            |
| ---------------------------------------------- | --------------------------------- | --------------------------------------------------------------- |
| 四色分组（等你处理 / 进行中 / 已完成 / 空闲）  | IOSInbox、AndroidInbox、MainCards | contract + 投影                                                 |
| 「已完成 N · 空闲 N」折叠                      | IOSInbox、MainCards               | 投影计数 + 界面                                                 |
| 问题文本、`kind` 标签、等待时长                | IOSInbox、IOSQuickReply           | contract + 投影（core 已有 `msg`）                              |
| helper 子条目                                  | MainCards                         | 投影（core 已有 `parent`）                                      |
| 元信息：Space · worktree · 电脑                | IOSInbox                          | 投影（`foreground.cwd`）+ 读布局文档                            |
| 未读加粗、已读、1 小时后提醒、静音             | IOSInbox、IOSQuickReply           | contract + 环境存储（Inbox 标记）                               |
| 实时更新，去掉刷新按钮                         | 全部                              | 投影改事件驱动 + 中继流                                         |
| 桌面 / iPad 侧栏 Inbox、⌘J                     | MainCards、IPadSplit              | 界面（依赖 contract）                                           |
| 手机 Inbox 汇总所有电脑、按电脑筛选、离线标记  | IOSInbox、AndroidInbox            | 客户端合并多条中继流 + 界面                                     |
| 快速回复：末尾几行 + 按键 / 文本               | IOSQuickReply                     | contract + Companion 端点；可靠防竞态需 core 条件输入           |
| 过期提醒：已答复 · 设备 · 时间、agent 现在空闲 | IOSStateStale                     | contract（resolution 带当前状态）+ 接管记录；完整处理者需 core  |
| 控制权被接走：谁接走、保留草稿、接回来并发送   | IOSStateLostControl               | contract（owner 带设备名）+ 桌面经宿主上报；`hc attach` 需 core |
| 接力「刚离开 MacBook Pro」                     | IOSInbox、AndroidInbox            | 桌面焦点 / 离开上报 + 投影                                      |
| 锁屏通知显示问题、按键需解锁                   | IOSLockScreen                     | iOS NSE + 通知类别 + 密封内容扩展                               |
| 锁屏实时活动计数                               | IOSLockScreen                     | Widget Extension + 服务端直连 APNs                              |
| core 无状态时降级                              | —                                 | 界面 + 投影                                                     |

## 阶段

| 阶段              | 目标                                                | 范围                                                                                                                                                                                                                                                   | 依赖            | 验收                                                                                                                                                             |
| ----------------- | --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 Agent 投影      | 一份事件驱动的投影覆盖五种状态                      | `events.subscribe` 订阅与 `missed` 对账；contract 加分组、`kind`、`msg`、`progress`、`parent`、`cwd`；降级规则；推送改读投影                                                                                                                           | 无              | 隔离 core 用探针依次上报五种状态、base64 `msg`、子记录、退出，断言投影逐字段等于 `hc get`；杀掉订阅后能从快照恢复；`pnpm check`                                  |
| 2 Inbox 界面三端  | 设计稿的 Inbox 在手机、桌面、Web 可用               | 中继 Inbox 流；手机 Inbox 改为底部标签（Inbox / Spaces），汇总账号下所有电脑并可筛选；桌面和 Web 侧栏 Inbox；折叠行；helper；Inbox 标记（已读、稍后提醒、静音）；左滑只放无害操作                                                                      | 1               | Playwright 夹具驱动状态变化，断言分组、颜色 token、折叠计数、未读加粗；两台受信设备看到同一份已读；verify-mobile skill 真机看分组与左滑                          |
| 3 快速回复与过期  | 不进终端页答复当前请求，过期时不重复执行            | `inbox/preview`、`inbox/reply`；按键白名单与文本粘贴；接管记录；过期页；控制权被接走页（设备名、草稿、接回来并发送）；桌面接管经宿主上报                                                                                                               | 1；界面依赖 2   | 探针断言收到的字节与按键次数；请求被别处答复后 reply 返回 superseded / handled 且探针未收到字节；两台设备抢接管时草稿保留                                        |
| 4 锁屏通知        | 锁屏看到问题，iOS 和 Android 12+ 解锁后直接按键送达 | 推送网关移到服务端（Expo 普通推送）；提醒分级、前台查看时不推送、thread-id、角标；密封内容扩展；iOS NSE config plugin；通知类别与认证；expo-notifications Android 认证补丁（API 31 以下进 App）；`collapseId` / `tag` 替换与打开时对账；稍后提醒与静音 | 3               | 本地 Expo Push 夹具断言明文不出环境、密封内容 ≤4 KB、前台查看时不推送；iOS 与 Android 12+ 真机：锁屏显示问题、未解锁不送达、解锁后探针收到按键；过期后通知被替换 |
| 5 接力            | 离开电脑后手机顶部「接着看」                        | 桌面焦点与 `powerMonitor` 离开上报；Inbox 流带接力条目                                                                                                                                                                                                 | 2               | verify-desktop skill：聚焦终端后锁屏，手机 Inbox 出现接力条目并打开同一终端；2 小时后消失                                                                        |
| 6 锁屏实时活动    | 锁屏和灵动岛显示计数和最前一条等你处理              | Widget 渲染时读不到钥匙串（SIGO-73 真机结论），用 App Group 文件里的独立展示密钥解密；自写 config plugin 加原生 SwiftUI Widget Extension；服务端 APNs `.p8` 直连；push-to-start、30 分钟归零结束、priority 10/5                                        | 4               | iOS 真机：计数和最前一条随探针变化，网关日志里只有计数和密文；8 小时后由新请求重开；APNs sandbox / production 各验一次                                           |
| 6b 自建经官方网关 | 自建服务也有锁屏通知和实时活动                      | 官方网关为「App 安装 × 环境」签发推送凭据，凭据随登记密封交给环境，网关按凭据限流和撤销                                                                                                                                                                | 4、6            | 自建服务夹具：有凭据能送达，伪造、撤销或超限的凭据都被拒；网关看不到明文                                                                                         |
| 7 上游替换        | 用 core 原生能力替换 Sigo 的降级                    | 请求编号、条件输入、输入来源                                                                                                                                                                                                                           | herdr-core 上游 | 同一 blocked 内换问题能产生新提醒；竞态测试中过期按键被 core 拒绝；`hc attach` 输入能显示为处理者                                                                |

阶段 1 完成后，2、3 可以并行；5 只依赖 2。
