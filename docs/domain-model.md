# Sigo 领域模型（评审稿 v3）

> 判据：语言一致、状态权威单一、依赖单向、聚合有事务边界。
> v2 相对 v1 的变化：`relay` 回到上下文层；`device` 一分为二；`presence` 降为读模型；
> `terminals` 明确为投影而非聚合；补充部署映射与一致性边界。
> v3 相对 v2 的变化：账号与中继取代邀请码（[ADR-0002](./adr/0002-accounts-and-relay-replace-invites.md)）。
> `accounts` 用 better-auth 落地；`PairingInvite` 删除，换成 `AccessPolicy`、`PendingApproval`、`AddDeviceTicket`；
> Companion 用环境密钥向中继证明身份，不再有共享密钥。

---

## 0. 先消歧三个词

### relay

| 用法            | 指什么                                              | 位置                                        |
| --------------- | --------------------------------------------------- | ------------------------------------------- |
| 部署单元        | Cloudflare Worker + DO                              | `apps/relay`                                |
| bounded context | 环境链接、隧道、一次性凭据                          | `contexts/relay`                            |
| 基础设施组件    | companion 里那条出站长连接                          | `environment/infrastructure/RelayConnector` |
| 运行时对象      | 每个环境一个 Durable Object，持有该环境的连接与隧道 | `apps/relay` 的 `EnvironmentRelay`          |

四者同名不同层，代码里必须用全名：`RelayWorker` / `relay.EnvironmentLink` / `RelayConnector` / `EnvironmentRelay`。

### device

一台物理设备在两个上下文里是**两个不同的模型**，只靠 `deviceId` 关联，绝不共享实体：

| 上下文                | 模型                 | 含义                                 | 权威 |
| --------------------- | -------------------- | ------------------------------------ | ---- |
| `access`（环境）      | **TrustedDevice**    | 被环境批准的公钥指纹、名称、撤销状态 | 环境 |
| `notifications`（云） | **PushRegistration** | APNs/FCM token、通知规则、最近活跃   | 云   |

理由：环境的信任撤销与云端的推送登记生命周期不同，混成一个实体必然出现「云端删设备 = 环境失联」的假不变量。

### agent

`Agent` 不是实体，是 `Terminal` 的角色：前台程序通过 OSC 7501 上报过状态。判断依据是 core 的 `reported` 字段，不是客户端推断。

Agent 状态到界面分组的映射只有一处（`terminals` 的 Inbox 投影），各端不得自行映射：

| core `status.state`  | Inbox 分组 | 颜色 | 说明                                                      |
| -------------------- | ---------- | ---- | --------------------------------------------------------- |
| `blocked`            | 等你处理   | 琥珀 | 一次请求；`kind` 为 permission / question / auth          |
| `error`              | 等你处理   | 琥珀 | 需要人看原因；不是请求，不发可答复的提醒                  |
| `working`            | 进行中     | 蓝   | 蓝色只用于此                                              |
| `done`               | 已完成     | 绿   | 默认折叠成计数                                            |
| `idle`               | 空闲       | 灰   | 与已完成合在折叠行里计数                                  |
| `null` 且 `reported` | 空闲       | 灰   | 程序退出或回到 shell 后 core 清空状态，仍是 Agent         |
| 未 `reported`        | 不进 Inbox | —    | 普通终端；只在 Spaces 出现。整个环境都没有 Agent 时见降级 |

**请求的身份**是 `(coreId, address, created_ms, turn, status_ms)`。core 只在状态词变化时更新 `status_ms`，同一段 blocked 内换问题（`msg` 变）不改 `status_ms` 也不改 `turn`，此时 Sigo 无法区分新旧请求，按同一请求处理；要可靠区分需 core 给请求编号（见 [ADR-0007](./adr/0007-agent-status-inbox.md)）。

**降级**：环境里没有任何 `reported` 终端时，Inbox 不伪造状态，显示「这台电脑的终端还没有上报 agent 状态」并列出 live 终端供直接打开。

---

## 1. 权威源事实（读源码得出）

### herdr-core

| 概念                       | 事实                                                                                                                                                                             | 建模含义                                        |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| Core / CoreSession         | 一进程一状态；`HC_SESSION` 可同机多套                                                                                                                                            | Environment 下可有多个 CoreSession              |
| Terminal                   | `state` 仅 `live` / `finished`；`reason` 8 种枚举                                                                                                                                | 状态机归 core                                   |
| Kept                       | `keep` 丢失后仍 `live`，`foreground=null`，attach/send `unavailable` 直到 `restarted`                                                                                            | 需要 `Capabilities`，不能拿 state 当开关        |
| Status                     | 根记录 + ≤256 子记录；`clear` 连带子记录；根离开 `working` 时 `turn+1`；`reported` 不回落                                                                                        | 客户端禁止推导                                  |
| Status 字段（0.1.22 实测） | `state` 五值；`kind`（仅 blocked）、`progress`、`app`、`msg`、`title`；`msg`/`title` 在线上是 base64，解不开整条丢弃；`status_ms` 只随状态词变；事件流 `status` 不带 `status_ms` | `msg` 是请求的问题文本，`title` 优先于终端名    |
| 处理者                     | core 不记录谁输入、谁答复；只有「最后 active 的 viewer 定尺寸」                                                                                                                  | 「已答复 · 某设备」只能来自 Sigo 自己的接管记录 |
| Parent/children            | `parent` 启动固定；`notify`/`die_with_parent`/`rm`/`news`/`seen`/`noted` 全在 core                                                                                               | 父子是 core 关系                                |
| Viewer                     | observe/active；最后 active 定尺寸；credit 256 KiB；落后 4 MiB 重绘；能力协商                                                                                                    | 瞬态协议会话                                    |
| Machine                    | core 对另一个 core 的链接，地址 `box/t7`；授权继承宿主环境，目标机不单独审批 Sigo 设备（[ADR-0021](./adr/0021-machine-target-inherits-host-authorization.md)）                   | 不是我们的 Environment；是同一工作台的独立目标  |
| Document                   | 任意 JSON ≤1 MiB，version CAS；`herdr-app` 存布局                                                                                                                                | 布局是客户端共享文档                            |
| Template                   | command / ready / submit / stop / paste_gap_ms                                                                                                                                   | 启动策略                                        |

### t3code

- 两个信任域：云账号/relay 与 environment session；relay token 永不是 environment 登录。
  Sigo 沿用两个信任域，规则改写为：**账号会话永不是 AccessSession。** 账号只能换取绑定设备公钥的一次性 `BootstrapGrant`，
  环境验签后按自己的 `AccessPolicy` 决定直接信任还是进入批准；撤销与批准开关只存在环境里，云端改不了。
- Environment = 一台机器上的 server + 它拥有的状态，身份跨重启不变。
- Orchestration 是它的领域，因为 agent 生命周期归它；**我们不照搬**，herdr-core 才是生命周期权威。

---

## 2. 最终上下文（7 个）

### 云侧 · `apps/relay`（一个 Worker，三个 context）

| Context           | 聚合 / 读模型                                                                              | 不变量                                                                                                                                                         | 依赖                     |
| ----------------- | ------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| **accounts**      | `Account`（plan、environmentQuota）、`AccountSession`、`DeviceAuthorization`（CLI 设备码） | 一个 environment 只属一个 account；降级不解除已有链接，只阻止新增；手机和浏览器不占配额；删除账号即解除全部链接并撤销第三方登录                                | —                        |
| **relay**         | `EnvironmentLink`、`TunnelAllocation`、`BootstrapGrant`                                    | environmentId 不可换 key 重链；grant 一次性、60 秒内有效、绑定设备公钥且只对一个 environment 有效；只给链接所属账号的会话签 grant；relay 不持有 access session | accounts（读会话与配额） |
| **notifications** | `PushRegistration`、`Delivery`；读模型 `PresenceSnapshot`                                  | 同一 (environment, terminal, turn, state) 只投递一次；payload 端到端加密；撤销即删                                                                             | relay（链接状态）        |

> 落地：三个 context 跑在同一个 Worker。`accounts` 由 better-auth 实现，账号、会话、设备码和 `EnvironmentLink` 存 D1；`EnvironmentRelay`（每环境一个 DO）只持有连接与隧道，用 JWKS 本地验证账号 JWT，不查库。所有客户端用 Bearer 会话。Web 站点与 Worker 分开托管，Worker 不下发任何前端代码。

> `PresenceSnapshot` 是读模型，不是 context：环境是唯一发布者，云只存密文。字段仅元数据（environmentId、terminalAddress、state、kind、title、turn、reported、updatedAt），**永不含终端字节**。

> 首版由 Companion 运行 Notifications 上下文并保存设备登记与投递记录，Expo 负责转交加密提醒。SIGO-81 起服务端有 notifications 推送网关：挂着账号的 Companion 把受信设备的 token 同步到网关（撤销即删），密封投递交给网关换上 token 转给 Expo；服务没有网关、没挂账号或显式配置了 Expo 直连时仍直连 Expo（切换期保留一个版本）。Inbox 列表、经中继的 Inbox 流和后台提醒都读 Companion 的 Agent 投影（`events.subscribe` 快照加增量，SIGO-71），并套上存在 `notifications.sqlite` 的 Inbox 标记（已读、稍后提醒、静音，SIGO-77；Companion 是唯一写入者，桌面窗口经它读写，ADR-0014）；点开时的核验仍直接读一次 core。云端 PresenceSnapshot 仍是目标。Access 先撤销设备信任，Companion 清理登记，并在重启后核对遗留登记。

> 目标形态（[ADR-0007](./adr/0007-agent-status-inbox.md)）：Inbox 标记、投递去重和请求核对留在环境；推送发送移到服务的 notifications 网关，网关只保存推送 token 并转发密封内容，实时活动由官方网关直连 APNs。自建服务凭官方网关为每个「App 安装 × 环境」签发的推送凭据经官方网关转发。

### 环境侧 · `apps/companion`（一个 Node 进程，两个 context）

| Context         | 聚合                                                                                                                                               | 不变量                                                                                                                                                                                                                            | 依赖                                 |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| **access**      | `TrustedDevice`、`AccessSession`、`AccessPolicy`、`PendingApproval`、`AddDeviceTicket`                                                             | grant 与 ticket 都只兑换一次；grant 的账号必须是环境所链接的账号；批准按公钥指纹；撤销 key 连带撤销全部会话；scope 只能收窄；`AccessPolicy` 只能在本机或受信设备上修改                                                            | relay（/contract 收 BootstrapGrant） |
| **environment** | `Environment`（id、name、version、capabilities、routes[]）；只读目录 `CoreSession`、`Machine`；仓库投影（各 Space 所在检出的分支、落后数、工作树） | id 跨重启不变；路由变更需确认；版本不兼容即停止，不静默降级；只读目录不得驱动本地决策；`Machine` 的布局和终端操作沿用宿主环境的设备授权，目标机不单独审批（[ADR-0021](./adr/0021-machine-target-inherits-host-authorization.md)） | access（鉴权）、hc-transport         |

> 部署：Companion 是一台电脑唯一的环境服务（[ADR-0014](./adr/0014-one-environment-service-per-computer.md)），上表两个 context 和 terminals、layout、Inbox 标记的服务端都只在它里面跑。同一实现有两个宿主：桌面 App 用 utility process 托管（`CompanionHost`），服务器上用 `sigo start` 由 systemd 或 launchd 托管；同一个状态目录同一时刻只允许一个 Companion 运行，命令行的先在运行时桌面直接连它，不再托管第二个（[ADR-0006](./adr/0006-desktop-hosted-companion.md)）。
>
> 客户端按身份分两类：本机工作台以**本机主人**身份连本机 Companion，桌面窗口经 `sigo-local://` 协议由主进程转给 Companion 的回环监听，本机浏览器凭本机凭据直连 `127.0.0.1`；托管 Web 和手机以**受信设备**身份经中继隧道。桌面主进程不持有环境状态，只持有原生壳能力（窗口、标题栏、菜单快捷键截获、托盘、开机自启、深链、系统通知）、Companion 进程生命周期和桌面的账号会话，经窄的 Host 接口交给窗口。

### 两侧共享 · headless（客户端与 companion 共用）

| Context       | 模型                                                                               | 不变量                                                                                                                                                                                                                                                                                                                                                                                            | 依赖                                |
| ------------- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------- |
| **terminals** | **投影** `Terminal`、`InboxEntry`、`Capabilities`；应用服务 `TerminalCommands`     | 状态/turn/父子只来自 core；命令只转发不预测；`live && !foreground` = `awaiting-shell`；`finished` 后不可 attach                                                                                                                                                                                                                                                                                   | environment（连接端口）             |
| **layout**    | `LayoutDocument`（version、spaces[]）；`Space`（`name`、`folder`）/`Tab`/`Pane` 树 | 写入必带 version，冲突即失败；pane 引用失效保留占位；只写标准字段，不塞私有字段；终端用共享的 `herdr.space` / `herdr.tab` 标签标记归属；Space 顺序按检出归组后写回，与 Herdr App 收敛；工作树入口按目标机仓库投影打开已有 Space 或在该检出目录新建，不另存 Space 与工作树的绑定；`hc machine` 的远端 core 作为同一工作台的独立目标，布局与终端按目标读写，重复入口按远端 core id 归并（SIGO-200） | terminals（TerminalAddress 值对象） |

### 依赖图

```
云:     accounts ← relay ← notifications
环境:   relay/contract ← access ← environment
共享:   environment ← terminals ; terminals ← layout
协议:   hc-rpc ← hc-transport ← environment/infrastructure
```

无环。跨信任域只允许 `/contract`。

---

## 3. 状态所有权

| 状态                                                                             | 权威           | 我们的角色   |
| -------------------------------------------------------------------------------- | -------------- | ------------ |
| 账号、计划、配额、账号会话、设备码                                               | 云             | 拥有         |
| EnvironmentLink / Tunnel / Grant                                                 | 云             | 拥有         |
| PushRegistration / Delivery                                                      | 云             | 拥有         |
| PresenceSnapshot                                                                 | 环境发布       | 云端密文投影 |
| TrustedDevice / AccessSession / AccessPolicy / PendingApproval / AddDeviceTicket | 环境           | 拥有         |
| Environment 身份与路由                                                           | 环境           | 拥有         |
| CoreSession / Machine 目录                                                       | herdr-core     | 只读目录     |
| Terminal / Status / Turn / Parent                                                | herdr-core     | 只投影       |
| Inbox 分组、请求是否过期                                                         | herdr-core     | 只投影       |
| InboxMark（已读、稍后提醒、静音）                                                | 环境           | 拥有         |
| 接管记录（哪台受信设备何时经 Sigo 接管、输入）                                   | 环境           | 拥有（有界） |
| 桌面焦点（接力用：最后查看的终端、是否离开）                                     | 环境           | 拥有（瞬态） |
| 终端字节与屏幕                                                                   | herdr-core     | 只转发       |
| spaces / tabs / panes                                                            | 客户端共享文档 | 拥有（CAS）  |

---

## 4. 一致性边界

必须在同一事务/同一临界区：

| 规则                        | 边界                                                                                        |
| --------------------------- | ------------------------------------------------------------------------------------------- |
| 链接创建时校验配额          | relay 内：D1 单条条件插入，配额判断与写 EnvironmentLink 同一语句                            |
| grant / ticket 只能兑换一次 | access 内：记录已用 jti + 建 TrustedDevice + 建 AccessSession（或 PendingApproval）同一事务 |
| 批准待定设备                | access 内：消费 PendingApproval + 建 TrustedDevice + 建 AccessSession 同一事务              |
| 撤销设备 = 撤销其全部会话   | access 内同事务                                                                             |
| 布局写入                    | 客户端：doc.set 的 version CAS                                                              |
| Space 顺序                  | 各客户端按同一归组规则推导；一次写入完整顺序，ID 集合不符即过期（SIGO-198）                 |
| 投递去重                    | notifications：Delivery 唯一键                                                              |

必须最终一致：

| 规则                      | 机制                                                                                                |
| ------------------------- | --------------------------------------------------------------------------------------------------- |
| Terminal 投影与 core 一致 | events.subscribe + seq 对账 + 重连快照                                                              |
| Presence 与 Terminal 一致 | companion 订阅 core 事件后发布；turn 单调，旧 snapshot 丢弃                                         |
| tunnel 状态与链接         | relay 重连后以 environment 上报为准                                                                 |
| 账号删除与环境信任        | 云端解除链接后不再签 grant；环境上已有的 TrustedDevice 由环境自行撤销，用户在本机看到「账号已解除」 |

---

## 5. DDD 自检

| 检查                  | 结论                                                                            |
| --------------------- | ------------------------------------------------------------------------------- |
| 一词一义              | 通过（relay/device/agent/session 已消歧）                                       |
| context ≠ 部署单元    | 通过：relay Worker 承载 3 个 context；companion 承载 2 个                       |
| 聚合有事务边界        | 通过：accounts/relay/access/environment/layout；**terminals 故意无聚合**        |
| 不跨 context 共享实体 | 通过：device 一分为二；layout 只引用 TerminalAddress 值对象                     |
| 依赖无环              | 通过                                                                            |
| 每份状态一个权威      | 通过（第 3 节）                                                                 |
| ACL 明确              | hc-rpc（wire）、layout（外来文档契约）、relay（proof 校验）                     |
| context 规模合理      | 最大的是 environment，含一个自有聚合 + 两个只读目录；接受，但写死「只读不决策」 |
| 命名来自业务语言      | relay/access/terminals/layout 均是；`accounts` 略泛但可接受                     |
| 没有提前抽象          | 没有 billing / audit / files 上下文                                             |

**已知残余风险**

1. `environment` 同时含有自有状态与 core 只读目录 → 规则：只读目录不得参与本地决策，用测试守。
2. `terminals` 可能随需求漂移成聚合 → 规则：禁止任何本地状态写入；投影必须与 core 快照逐字段相等。
3. `layout` 依赖外部 `herdr-app` schema → 规则：文档带 schema 版本 + 未知字段透传，不丢其它客户端数据。
4. `notifications` 的 presence 可能与 terminal 短暂不一致 → 用 turn 单调 + TTL 兜底，UI 以实时 attach 为准。

---

## 6. 术语（冻结）

| 术语                  | 定义                                                                        | 禁用                         |
| --------------------- | --------------------------------------------------------------------------- | ---------------------------- |
| Environment           | 我们管理的运行时：companion + 它连的 core                                   | machine / host / server      |
| Machine               | herdr-core 内部的远端链接，地址前缀                                         | 不要指 Environment           |
| CoreSession           | `HC_SESSION` 指定的 core 实例                                               | 不要叫 session               |
| Account               | Sigo 服务上的用户身份                                                       | 不要叫 user                  |
| AccountSession        | 设备登录账号的会话（better-auth，Bearer）                                   | 永不当 AccessSession 用      |
| AccessSession         | 设备登录环境的授权会话（DPoP 绑定）                                         | 不要叫 session               |
| AccessPolicy          | 环境的新设备策略：直接信任或需批准                                          | 不要存云端                   |
| PendingApproval       | 等待受信设备核对码并批准的新设备                                            | 不要叫 invite                |
| VerificationCode      | 由环境公钥、设备公钥和握手记录（grant 挑战 + 设备承诺的随机数）派生的核对码 | 不要叫 PIN / 配对码          |
| AddDeviceTicket       | 环境本机发出的一次性二维码凭据，兑换即视为已批准                            | 不要叫 invite                |
| DeviceAuthorization   | CLI 设备码登录（RFC 8628）                                                  | 不要与 TrustedDevice 混用    |
| Service               | 提供账号与中继的服务端，官方或自建                                          | 不要叫 server / cloud        |
| AttachSession         | viewer 的瞬态流                                                             | 不要持久化                   |
| Terminal              | core 的终端记录（我们只投影）                                               | 不要叫 agent                 |
| Agent                 | 上报过 OSC 7501 的 Terminal 角色                                            | 不要当实体                   |
| Status / StatusRecord | 根状态与子记录                                                              | 不要本地推导                 |
| Turn                  | 根状态离开 working 的次数                                                   | 不要用时间戳                 |
| Space / Tab / Pane    | 布局文档层级                                                                | 不要叫 workspace             |
| LayoutDocument        | 客户端共享的 `herdr-app` 文档                                               | 不要当 core 状态             |
| TrustedDevice         | 环境信任的公钥设备                                                          | 不要与 PushRegistration 混用 |
| PushRegistration      | 云端推送登记                                                                | 同上                         |
| PresenceSnapshot      | 环境发布、云存密文的元数据                                                  | 不要含终端字节               |
| EnvironmentLink       | 账号与环境的链接                                                            | 不要叫 relay                 |
| TunnelAllocation      | 到达环境的传输资源                                                          | 不是领域实体                 |
| BootstrapGrant        | relay 为账号会话签发、绑定设备公钥、只对一个环境有效的一次性凭据            | 不要叫 token                 |
| Companion             | 环境侧常驻进程                                                              | 不是 context 名              |

---

## 7. 落点与门

```
apps/
  web/ desktop/ mobile/        三壳
  companion/                   access · environment · RelayConnector
  relay/                       accounts · relay · notifications（Worker + DO）

contexts/
  accounts/        cloud    domain application infrastructure server contract
  relay/           cloud    domain application infrastructure server contract
  notifications/   cloud    domain application infrastructure server contract
  access/          env      domain application infrastructure server contract
  environment/     env      domain application infrastructure server headless
  terminals/       shared   domain application infrastructure headless
  layout/          shared   domain application infrastructure headless

packages/
  hc-rpc/ hc-transport/ terminal-emulator/ uikit/ design-tokens/
  i18n-locales/ observability/ runtime-registry/ desktop-bridge/
  client-version/ contract-kit/
```

门：`/contract` 线上形状；`/server` 非渲染运行时（Worker 或 companion），禁 React；`.` headless，零 JSX。

---

## 8. 刻意不做

- 不做 agent 编排 / thread / provider（t3code 的领域）。
- 不建模 holder / PTY / 程序生命周期（core 拥有）。
- 不在客户端重算 status / turn / parent / news / seen。
- 不使用 workspace / project / thread 三个词。
- v1 不做 files / diff / exec，但保留 `terminals` 命令服务接口以便扩展。
- v1 不做 billing；plan 用静态配置，付费等级出现时再加 `billing` 上下文。
- 不做 guest link / peer link / MCP 入口（t3code 有，我们第一阶段不需要）。
- 不做邀请码、局域网配对和手动传链接；局域网低延迟由 WebRTC 直连自动获得。
- 不做密码登录，只用 GitHub、Google、Apple。
