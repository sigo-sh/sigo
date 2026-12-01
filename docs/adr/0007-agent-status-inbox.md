---
status: accepted
---

# Agent 状态投影、Inbox 与锁屏交互

设计稿把 agent 状态当一等公民：Inbox 按四色分组，锁屏能看问题并快速回复，过期请求不能再答复，控制权被接走时保住草稿，离开电脑后手机能接力。现状只做了一小块：Companion 每 5 秒读一次 core 目录，只投影 `blocked` 终端（`contexts/terminals/src/infrastructure/core-inbox.ts`），手机经中继读列表，推送是固定文案加密封的 `deliveryId`，Web 和桌面没有 Inbox。本 ADR 定下补齐时的边界。外部平台事实见 [推送调研](../research/agent-status-push.md)，core 字段见 [领域模型](../domain-model.md) 第 0、1 节（herdr-core 0.1.22 隔离实测）。

## 决定

- **一份投影，事件驱动**：Companion 对每个 core 调 `events.subscribe`，用快照加 `status`/`turn`/`title`/`finished`/`removed` 事件维护 Agent 投影；收到 `missed` 就换成新快照。Inbox API、推送、桌面和 Web 都读这份投影，去掉 5 秒轮询。桌面工作台直连本机 core，复用 `terminals` 里同一段投影代码，不另写映射。
- **Agent 状态与完成轮次由 core 共享**：Inbox 使用 [Herdr 的共享标签规范](https://github.com/herdrdev/herdr-app/blob/v0.1.18/docs/labels.md) 中的 `herdr.seen`。已完成随 core 标签与轮次变化重新投影。请求已读、稍后提醒和静音仍由 Companion 保管。分组与窗格归属规则见[领域模型](../domain-model.md#agent)。`error` 发普通提醒，不带快速回复。
- **手机 Inbox 汇总账号下所有电脑**：手机经中继分别订阅每台电脑的 Inbox 流，在客户端合并，顶部可按电脑筛选。离线电脑的条目保留并标为离线。Inbox 标记仍按电脑存，不在账号层合并。
- **Inbox 条目扩字段**：每个已上报终端一条，带分组、agent 类型（`status.app`，如 claude / codex / opencode；随每条上报，没带时为空）、`kind`、问题文本（`status.msg`）、`progress`、进入当前状态的时间、`turn`、父终端（helper 归到父条目下）、当前目录和 Inbox 标记。标题取 `status.title`，没有再用终端名、终端标题、地址。只有 `blocked` 条目带可核对的请求身份。问题文本和终端内容只走端到端加密的中继通道或密封推送，不明文出环境。
- **订阅而不是刷新**：新增经中继的 Inbox 流（NDJSON，形状同终端查看流），客户端订阅后实时更新；手机去掉「刷新待处理事项」按钮。
- **Inbox 标记归环境**：已读、稍后提醒、静音存在 Companion 的 `notifications.sqlite`。通知的已读按条目身份记，同一终端进入新 `turn` 后会产生新的条目；静音按终端记，终端结束后删除。所有受信设备看到同一份标记。
- **快速回复走两个端点**：`inbox/preview` 用 `terminal.read`（只读可见屏）返回末尾若干行；`inbox/reply` 先按请求身份核对仍为 `current`，再以这台设备的身份接管并发送。可发的按键固定为 `1`–`9`、`enter`、`esc`，文本按粘贴加回车发送。核对和发送之间有竞态窗口，core 提供条件发送之前，接受这个窗口并在回执里返回发送后的最新状态。
- **处理者只记 Sigo 自己看得到的**：`TerminalControl` 记录哪台受信设备在何时经 Sigo 接管和输入（每个终端保留最近一次，随终端结束删除）。桌面工作台接管时经宿主通道告诉同机 Companion。过期页能对上记录时显示「已答复 · 设备名 · 时间」，对不上时只写「已在别处处理」。`hc attach` 等 Sigo 之外的输入无法归属。
- **控制权被接走**：控制事件 `owner: "other"` 增加接手设备的显示名（同机桌面显示为电脑名）。接管是隐式的（ADR-0004），客户端只在窗格标题栏提示「<设备名> 刚输入过」，不给「继续只读 / 接回来」按钮；草稿留在输入框，再次发送即取回输入权。
- **接力**：桌面向同机 Companion 报告最后聚焦的终端，并用 Electron `powerMonitor` 的锁屏和空闲状态标记「已离开」。离开后 2 小时内，Inbox 流带上接力条目。Web 和命令行宿主不报告，因此没有接力。
- **iOS 锁屏通知**：推送带 `mutableContent` 和 `categoryId`，密封内容扩为 `deliveryId`、标题、问题文本和末尾若干行，加密后整体不超过 4 KB。Notification Service Extension 解密后改写标题和正文，扩展用自写的 config plugin 加入。锁屏显示问题原文和末尾几行，是否显示交给系统的「预览」设置，Sigo 不另设开关。按键和文本动作设 `isAuthenticationRequired`，未解锁不送达。动作送达后照样走 `inbox/reply` 的核对，过期就打开过期页。
- **Android 锁屏通知**：expo-notifications 在 Android 上会忽略 `isAuthenticationRequired`。我们给它打补丁，在 API 31 及以上调用 `Notification.Action.Builder#setAuthenticationRequired(true)`，让 Android 和 iOS 一样解锁才送达，同时把这个补丁提给 Expo 上游。API 31 以下的设备，按键和文本动作改为 `opensAppToForeground`，进入 App 后在快速回复页确认，这一点记为设计偏差。「已读」「稍后提醒」两个动作在任何版本上都直接执行。
- **提醒分级**：等你处理用 `time-sensitive`，出错用 `active`，已完成用 `passive`（锁屏画板里有「审查 MR 769 完成」这类提醒）。如果这个终端正被某台受信设备在前台查看，就不推送。同一终端的提醒归到一个 `thread-id` 下。角标数字等于未读的等你处理条数。
- **稍后提醒**：条目先从「等你处理」移进折叠行。到点后如果请求还有效，就回到未读并重新推送一次；如果已经过期，就直接丢掉。
- **静音**：终端仍然留在 Inbox，带静音标记，但不推送，也不计入角标和实时活动。终端结束后静音自动失效。
- **今天完成**：电脑端按天累计当天进入过 done 的 turn 数，跨零点清零，只存计数。手机按自己的本地时区展示。
- **撤回**：请求被处理后，同一请求的通知用 iOS `collapseId` 或 Android `tag` 替换成「已在别处处理」。远程删除只做尽力而为，以 App 打开时对账清理为准，点开提醒时的核对仍是唯一保证。
- **推送发送移到服务端**：Companion 不再直连 Expo，改为把密封后的投递交给服务的 notifications 网关，由网关转给 Expo Push，实时活动直连 APNs。这和领域模型里 notifications 属于云侧一致，也是自建服务把推送转交官方网关的同一条路。投递去重和已读状态仍以环境为准，网关只保存推送 token 和转发记录。
- **实时活动**：每个账号一个，汇总所有电脑。`content-state` 里明文只放电脑数和三个计数（等你处理、进行中、今天完成）。排在最前的那条等你处理（标题和问题）放进一个密封字段，由 Widget Extension 渲染时解密；解不开就只显示计数。这样 Apple 和网关只看得到计数和密文。点开进入 Inbox，不放按键。第一个等你处理出现时用 push-to-start 启动；等你处理和进行中都归零 30 分钟后结束；8 小时到期后，有新请求时再启动。等你处理变化时用 priority 10，其余变化用 priority 5。SIGO-73 真机 spike 证实 Widget 渲染时读不到钥匙串（`-25291`），所以密钥是手机单独生成的展示密钥，放在 App Group 文件里，不复用推送密钥。设备钥按电脑分作用域，网关认不出同一台手机，因此手机用账号会话登记一个账号层的安装号和 APNs token；推送登记时把（安装号，展示密钥）交给每台电脑，电脑按安装号各密封一份。实现方式是自写 config plugin 加原生 SwiftUI Widget Extension 和一个原生模块，不用 `expo-widgets`（它的 TSX 渲染做不了 AES 解密，也设不了按钮的认证策略）。APNs 只收 HTTP/2：线上 Worker 的外发经 Cloudflare 升到 HTTP/2，本地 workerd 只有 HTTP/1.1，本地验收经 `tooling/apns-forwarder` 转发。
- **接力**：桌面焦点在一个终端上停留超过 30 秒，之后电脑锁屏或空闲超过 5 分钟，就算「已离开」。此后 2 小时内，手机 Inbox 顶部显示接力条目；在手机上打开过它或回到电脑后，条目消失。
- **自建服务也经官方网关推送**：官方 App 向官方网关登记推送时，网关为每个「App 安装 × 环境」签发一个推送凭据。这个凭据随推送登记一起密封交给环境。自建服务的 Companion 拿着凭据，把密封投递交给官方网关转发。网关只认凭据，不认来源服务器，并且按凭据限流；设备撤销或 App 注销时凭据失效。这样自建服务也能用锁屏通知和实时活动，官方网关也不会变成开放的转发器。
- **core 没有状态时降级**：环境里没有任何已上报终端时，Inbox 显示说明并列出可打开的 live 终端，不从屏幕文字猜状态。

## 需要 herdr-core 上游的能力

以下能力 core 0.1.22 没有。三项都向上游提出；Sigo 不等上游，先按上面的降级方式做，上游有了再换：

1. **请求编号**：同一段 blocked 里换问题时 `status_ms` 和 `turn` 都不变，Sigo 只能当成同一个请求。
2. **条件输入**：`terminal.keys` 和 `terminal.send` 能带「仅当 turn 与 status_ms 仍为某值」的前提，消除核对和发送之间的竞态。现有的 `if` 只能比较 `idle`/`working`。
3. **输入来源**：core 记录最后一次输入来自哪个 viewer 或客户端名，并发出事件，用于「已答复 · 某设备」和「控制权被接走」覆盖 `hc attach` 与其他客户端。

## 后果

- Companion 要为每个 core 维持一条订阅连接，重连与 `missed` 对账要有测试。
- 推送网关上线前，现有 Expo 直连保留；切换时 Companion 与网关要同时兼容两种投递一个版本。
- 自建服务的推送统一经官方网关，因为只有官方持有 `sh.sigo.app` 的 APNs key。所以官方网关的可用性会影响自建用户收提醒，但看不到提醒内容。
- 我们要维护一个 expo-notifications 补丁，直到上游合入。
- 竞品对照：Happy、Omnara 在权限请求和任务完成时推送，Agentfy、AgentWatch、CodeLight 用一个全局实时活动显示 agent 状态。Sigo 的不同之处在于提醒内容和实时活动详情都端到端加密，并且锁屏上的答复要解锁、要核对请求仍有效。
- iOS 加 NSE 和 Widget Extension 后不能再只用 Expo Go 验收，需要 dev client 或真机构建。
- 实时活动的结束偏离了「归零 30 分钟后网关发 end」：push-to-start 启动后，App 要上报这个实时活动的更新 token，网关才发得了 end；App 从没被唤起上报时锁屏会一直挂着旧计数。补救分两层：start 和 update 都带 `stale-date`（上报 TTL 加归零时长，共 1 小时），让系统把久未更新的计数标成过期；App 回到前台时再登记一次安装，网关回应 `active: false`（已结束或计数已归零）就在本地立即结束实时活动。Widget 目前没有为过期状态单独设计外观，系统只是把它标成过期；锁屏上仍可能看到最多 8 小时的旧计数，直到用户打开 App。
