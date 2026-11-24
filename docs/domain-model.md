# Herdbeat 领域模型（评审稿 v2 · 冻结候选）

> 判据：语言一致、状态权威单一、依赖单向、聚合有事务边界。
> v2 相对 v1 的变化：`relay` 回到上下文层；`device` 一分为二；`presence` 降为读模型；
> `terminals` 明确为投影而非聚合；补充部署映射与一致性边界。

---

## 0. 先消歧三个词

### relay

| 用法 | 指什么 | 位置 |
|---|---|---|
| 部署单元 | Cloudflare Worker + DO | `apps/relay` |
| bounded context | 环境链接、隧道、一次性凭据 | `contexts/relay` |
| 基础设施组件 | companion 里那条出站长连接 | `environment/infrastructure/RelayConnector` |

三者同名不同层，代码里必须用全名：`RelayWorker` / `relay.EnvironmentLink` / `RelayConnector`。

### device

一台物理设备在两个上下文里是**两个不同的模型**，只靠 `deviceId` 关联，绝不共享实体：

| 上下文 | 模型 | 含义 | 权威 |
|---|---|---|---|
| `access`（环境） | **TrustedDevice** | 被环境批准的公钥指纹、名称、撤销状态 | 环境 |
| `notifications`（云） | **PushRegistration** | APNs/FCM token、通知规则、最近活跃 | 云 |

理由：环境的信任撤销与云端的推送登记生命周期不同，混成一个实体必然出现「云端删设备 = 环境失联」的假不变量。

### agent

`Agent` 不是实体，是 `Terminal` 的角色：前台程序通过 OSC 7501 上报过状态。判断依据是 core 的 `reported` 字段，不是客户端推断。

---

## 1. 权威源事实（读源码得出）

### herdr-core

| 概念 | 事实 | 建模含义 |
|---|---|---|
| Core / CoreSession | 一进程一状态；`HC_SESSION` 可同机多套 | Environment 下可有多个 CoreSession |
| Terminal | `state` 仅 `live` / `finished`；`reason` 8 种枚举 | 状态机归 core |
| Kept | `keep` 丢失后仍 `live`，`foreground=null`，attach/send `unavailable` 直到 `restarted` | 需要 `Capabilities`，不能拿 state 当开关 |
| Status | 根记录 + ≤256 子记录；`clear` 连带子记录；根离开 `working` 时 `turn+1`；`reported` 不回落 | 客户端禁止推导 |
| Parent/children | `parent` 启动固定；`notify`/`die_with_parent`/`rm`/`news`/`seen`/`noted` 全在 core | 父子是 core 关系 |
| Viewer | observe/active；最后 active 定尺寸；credit 256 KiB；落后 4 MiB 重绘；能力协商 | 瞬态协议会话 |
| Machine | core 对另一个 core 的链接，地址 `box/t7` | 不是我们的 Environment |
| Document | 任意 JSON ≤1 MiB，version CAS；`herdr-app` 存布局 | 布局是客户端共享文档 |
| Template | command / ready / submit / stop / paste_gap_ms | 启动策略 |

### t3code

- 两个信任域：云账号/relay 与 environment session；relay token 永不是 environment 登录。
- Environment = 一台机器上的 server + 它拥有的状态，身份跨重启不变。
- Orchestration 是它的领域，因为 agent 生命周期归它；**我们不照搬**，herdr-core 才是生命周期权威。

---

## 2. 最终上下文（7 个）

### 云侧 · `apps/relay`（一个 Worker，三个 context）

| Context | 聚合 / 读模型 | 不变量 | 依赖 |
|---|---|---|---|
| **accounts** | `Account`（plan、environmentQuota） | 一个 environment 只属一个 account；降级不解除已有链接，只阻止新增 | — |
| **relay** | `EnvironmentLink`、`TunnelAllocation`、`BootstrapGrant` | environmentId 不可换 key 重链；grant 一次性且绑定 DPoP 公钥；relay 不持有 access session | accounts（读配额） |
| **notifications** | `PushRegistration`、`Delivery`；读模型 `PresenceSnapshot` | 同一 (environment, terminal, turn, state) 只投递一次；payload 端到端加密；撤销即删 | relay（链接状态） |

> `PresenceSnapshot` 是读模型，不是 context：环境是唯一发布者，云只存密文。字段仅元数据（environmentId、terminalAddress、state、kind、title、turn、reported、updatedAt），**永不含终端字节**。

> 首版由 Companion 运行 Notifications 上下文并保存设备登记与投递记录，Expo 负责转交加密提醒。待处理列表和点开时的核验直接读取环境。后台提醒使用定期快照，云端 PresenceSnapshot 与 core 事件投影仍是目标。Access 先撤销设备信任，Companion 清理登记，并在重启后核对遗留登记。

### 环境侧 · `apps/companion`（一个 Node 进程，两个 context）

| Context | 聚合 | 不变量 | 依赖 |
|---|---|---|---|
| **access** | `TrustedDevice`、`PairingInvite`、`AccessSession` | 配对凭据一次性；批准按公钥指纹；撤销 key 连带撤销全部会话；scope 只能收窄 | relay（/contract 收 BootstrapGrant） |
| **environment** | `Environment`（id、name、version、capabilities、routes[]）；只读目录 `CoreSession`、`Machine` | id 跨重启不变；路由变更需确认；版本不兼容即停止，不静默降级；只读目录不得驱动本地决策 | access（鉴权）、hc-transport |

### 两侧共享 · headless（客户端与 companion 共用）

| Context | 模型 | 不变量 | 依赖 |
|---|---|---|---|
| **terminals** | **投影** `Terminal`、`InboxEntry`、`Capabilities`；应用服务 `TerminalCommands` | 状态/turn/父子只来自 core；命令只转发不预测；`live && !foreground` = `awaiting-shell`；`finished` 后不可 attach | environment（连接端口） |
| **layout** | `LayoutDocument`（version、spaces[]）；`Space`/`Tab`/`Pane` 树 | 写入必带 version，冲突即失败；pane 引用失效保留占位；只写标准字段，不塞私有字段 | terminals（TerminalAddress 值对象） |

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

| 状态 | 权威 | 我们的角色 |
|---|---|---|
| 账号、计划、配额 | 云 | 拥有 |
| EnvironmentLink / Tunnel / Grant | 云 | 拥有 |
| PushRegistration / Delivery | 云 | 拥有 |
| PresenceSnapshot | 环境发布 | 云端密文投影 |
| TrustedDevice / Pairing / AccessSession | 环境 | 拥有 |
| Environment 身份与路由 | 环境 | 拥有 |
| CoreSession / Machine 目录 | herdr-core | 只读目录 |
| Terminal / Status / Turn / Parent | herdr-core | 只投影 |
| 终端字节与屏幕 | herdr-core | 只转发 |
| spaces / tabs / panes | 客户端共享文档 | 拥有（CAS） |

---

## 4. 一致性边界

必须在同一事务/同一临界区：

| 规则 | 边界 |
|---|---|
| 链接创建时校验配额 | relay 内：读 accounts 配额 + 写 EnvironmentLink 同一 Durable Object |
| grant 只能兑换一次 | access 内：兑换 + 建 AccessSession 同一事务 |
| 撤销设备 = 撤销其全部会话 | access 内同事务 |
| 布局写入 | 客户端：doc.set 的 version CAS |
| 投递去重 | notifications：Delivery 唯一键 |

必须最终一致：

| 规则 | 机制 |
|---|---|
| Terminal 投影与 core 一致 | events.subscribe + seq 对账 + 重连快照 |
| Presence 与 Terminal 一致 | companion 订阅 core 事件后发布；turn 单调，旧 snapshot 丢弃 |
| tunnel 状态与链接 | relay 重连后以 environment 上报为准 |

---

## 5. DDD 自检

| 检查 | 结论 |
|---|---|
| 一词一义 | 通过（relay/device/agent/session 已消歧） |
| context ≠ 部署单元 | 通过：relay Worker 承载 3 个 context；companion 承载 2 个 |
| 聚合有事务边界 | 通过：accounts/relay/access/environment/layout；**terminals 故意无聚合** |
| 不跨 context 共享实体 | 通过：device 一分为二；layout 只引用 TerminalAddress 值对象 |
| 依赖无环 | 通过 |
| 每份状态一个权威 | 通过（第 3 节） |
| ACL 明确 | hc-rpc（wire）、layout（外来文档契约）、relay（proof 校验） |
| context 规模合理 | 最大的是 environment，含一个自有聚合 + 两个只读目录；接受，但写死「只读不决策」 |
| 命名来自业务语言 | relay/access/terminals/layout 均是；`accounts` 略泛但可接受 |
| 没有提前抽象 | 没有 billing / audit / files 上下文 |

**已知残余风险**

1. `environment` 同时含有自有状态与 core 只读目录 → 规则：只读目录不得参与本地决策，用测试守。
2. `terminals` 可能随需求漂移成聚合 → 规则：禁止任何本地状态写入；投影必须与 core 快照逐字段相等。
3. `layout` 依赖外部 `herdr-app` schema → 规则：文档带 schema 版本 + 未知字段透传，不丢其它客户端数据。
4. `notifications` 的 presence 可能与 terminal 短暂不一致 → 用 turn 单调 + TTL 兜底，UI 以实时 attach 为准。

---

## 6. 术语（冻结）

| 术语 | 定义 | 禁用 |
|---|---|---|
| Environment | 我们管理的运行时：companion + 它连的 core | machine / host / server |
| Machine | herdr-core 内部的远端链接，地址前缀 | 不要指 Environment |
| CoreSession | `HC_SESSION` 指定的 core 实例 | 不要叫 session |
| AccessSession | 设备登录环境的授权会话（DPoP 绑定） | 不要叫 session |
| AttachSession | viewer 的瞬态流 | 不要持久化 |
| Terminal | core 的终端记录（我们只投影） | 不要叫 agent |
| Agent | 上报过 OSC 7501 的 Terminal 角色 | 不要当实体 |
| Status / StatusRecord | 根状态与子记录 | 不要本地推导 |
| Turn | 根状态离开 working 的次数 | 不要用时间戳 |
| Space / Tab / Pane | 布局文档层级 | 不要叫 workspace |
| LayoutDocument | 客户端共享的 `herdr-app` 文档 | 不要当 core 状态 |
| TrustedDevice | 环境信任的公钥设备 | 不要与 PushRegistration 混用 |
| PushRegistration | 云端推送登记 | 同上 |
| PresenceSnapshot | 环境发布、云存密文的元数据 | 不要含终端字节 |
| EnvironmentLink | 账号与环境的链接 | 不要叫 relay |
| TunnelAllocation | 到达环境的传输资源 | 不是领域实体 |
| BootstrapGrant | relay 签发的一次性凭据 | 不要叫 token |
| Companion | 环境侧常驻进程 | 不是 context 名 |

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

---

## 9. 写 ADR 的顺序

1. ADR-0001 骨架：从 sigla 克隆的保留项与删除项
2. ADR-0002 两个信任域与 7 个上下文（本文）
3. ADR-0003 身份自建：Better Auth + DPoP + 设备批准
4. ADR-0004 Ghostty VT 三端
5. ADR-0005 Terminals 是投影，不是聚合写入方
6. ADR-0006 Layout 文档契约与 CAS（含外部 schema 兼容）
7. ADR-0007 Relay 控制面：link / tunnel / grant，不碰数据面
