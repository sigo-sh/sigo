# 离线成交提醒：技术方案与实施计划

> ⚠️ **已被取代（2026-10-24，SIGLA-1662）**：钱包 SIWE + 设备证明的 challenge / bindings 协议与 `notification_*` 表已退役，改为 users 会话开通 + 管理凭据、`push_*` 四张表与 Queue 意图投递。现行口径见 [ADR-0174「2026-10-23 修订」](../../adr/0174-offline-fill-notices-product-scope-and-authority-boundary.md) 与 `apps/server/src/routes/notifications/`；本文只作 pilot 历史记录。

状态：已按受限 pilot 实施，2026-10-14；远端启用和真机验收待完成。关联 SIGLA-721 / SIGLA-722。大佬后续明确先用免费数据源实施：初始 testnet、最多 5 个钱包；1000 钱包目标移到后续扩容验证，不先采购 Quicknode。

产品边界以 [ADR-0174](../../adr/0174-offline-fill-notices-product-scope-and-authority-boundary.md) 为准，数据服务选型与费用见 [供应商调研](./PROVIDERS-AND-PRICING.md)。本文保留实施拆分；实际 API、启用步骤与未完成验收以 [ROLLOUT](./ROLLOUT.md) 为准。临时探针、采样、截图和执行日志留在本地，不提交到代码仓库。

## 1. 技术栈与选择理由

| 层 | 首选技术 | 职责与状态 |
| --- | --- | --- |
| 移动端 | TypeScript、React Native 0.86.3、Expo SDK 57 | 沿用当前 App；新增通知平台模块 |
| 原生通知 | `expo-notifications`，按当前 Expo 矩阵 `~57.0.22`（在 SDK 的 `~57.0.17` 兼容范围内） | 权限、token、前台接收与点击；SDK 六判据见下表；两端真机投递待验 |
| 推送服务 | Expo Push Service → APNs / FCM | 两端统一投递入口；Worker 用 `fetch` 调 HTTP API，不为单一发送 API 引入服务端 SDK |
| API | Hono + Cloudflare Workers | 沿用 `apps/server`，承载 challenge、注册、更新、撤订和状态查询 |
| 事件源 | HL 公共 `userFills` + `userFillsByTime` | 一条共享 WS、最多 5 个不同主钱包，REST 补查；免费数据源。Quicknode 留待扩容验证 |
| 监听与合并 | SQLite-backed Durable Objects | 消费事件流，持久化进度与 30 秒待发窗口；按实测吞吐定实例数，不按钱包建 DO |
| 注册及投递存储 | Cloudflare D1，原生 SQL | 设备绑定、一次性 challenge、受限凭据 hash、投递 outbox 和 receipt 状态；新建本功能表，无 ORM |
| 异步投递 | Cloudflare Queues | 接收待投递引用、消费限流和重试；队列消息不带推送 token 或钱包地址 |
| 凭据 | SIWE 钱包证明 + 本次安装专用的随机受限凭据；`expo-secure-store` | 首次证明后持续订阅，不引入每月用户签名或通用账号会话体系 |
| 页面、文案和反馈 | Expo Router、现有 deeplink、Lingui、现有 `notify()` | 复用现有市场落点、语言目录和 toast |
| 验证 | Vitest、现有 Cloudflare Workers test pool、两端 development build 真机 | 分别覆盖纯规则、运行时交接和原生链路 |

此选择利用 DO 的持久状态和调度、D1 的注册查询、Queues 的消费隔离，避免让公开行情流等待推送服务。保留 D1 投递 outbox 解决数据库与 Queue 之间没有共同事务的问题。它是本功能对外投递的队列，不是 context 之间的 domain-event 总线。

出站 WS 的 DO 不能休眠，须计入持续运行费用；Queues 默认至少一次交付，消费必须幂等。来源：[DO WS](https://developers.cloudflare.com/durable-objects/best-practices/websockets/)、[Queues delivery](https://developers.cloudflare.com/queues/reference/delivery-guarantees/)。

### 原生依赖准入与迁移成本

| 判据 | 选择依据与边界 |
| --- | --- |
| New Architecture | 使用 Expo 官方模块，遵循其 [New Architecture 支持声明](https://docs.expo.dev/guides/new-architecture/)，与现有 RN / Expo 技术栈一致 |
| Config plugin | 内置 plugin 已进入 `app.json`，通过 prebuild 与 pods 接入；不维护自有原生通知桥 |
| 双平台 | [通知 API](https://docs.expo.dev/versions/latest/sdk/notifications/) 支持 iOS / Android；权限、channel 与凭据分别配置，平台未通过真机验收就保持关闭 |
| 维护性 | 沿用 Expo 官方 SDK 版本线；当前锁定 57.0.22，不引入第三方 fork；升级依照 Expo 矩阵核对 |
| 进入与退出成本 | 接入涉及 plugin、原生重建、凭据及通知生命周期。替换 SDK 需重接权限、token、接收、点击与注销，估计 2–4 工程日加双平台 QA；仅换投递服务可保留 SDK，替换 token / sender / receipt，估计 1–3 工程日加 QA。这是工程估算，数据源替换另算 |
| 版本矩阵 | `expo@57.0.21` 的 `bundledNativeModules.json` 指定 `~57.0.17`，当前 57.0.22 满足该范围；没有 exclude、脱钉或 fork |

## 2. 事件流与权威边界

```mermaid
flowchart LR
  HL[HL public userFills] --> DO[DO\n去重 / 合并]
  REST[HL public userFillsByTime] --> DO
  DO --> DB[(D1\n绑定 / 投递 outbox)]
  DB --> Q[Cloudflare Queues]
  Q --> SEND[Worker consumer\n复核绑定 / 期限 / 限流]
  SEND --> EXPO[Expo Push Service]
  EXPO --> OS[APNs / FCM]
  OS --> APP[原生 App]
  APP -->|点击后直连读取| HLSTATE[HL 当前金融状态]
  APP --> API[Hono 通知 API]
  API --> DB
```

原公共 `trades` + 公共账户补查方案不能支持 1000 钱包，现按大佬新裁决采用有容量上限的免费 pilot。`userFills` 直接按已授权账户订阅，不需枚举全部市场或从公共 trades 反推账户；同钱包多设备共用一个订阅。普通成交、Spot、HIP-3、Outcome、TWAP、TP/SL 成交、市场强平、backstop 和 ADL 均进入验证矩阵，未见样本不标通过。[HL WS](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/subscriptions)、[HL info](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint)。

数据源替换边界只包含监听、补查与最小成交引用的归一化。业务消费 `{account, coin, occurredAt, eventKey}`，network 由此部署的 testnet 运行时固定；事件键须在 WS、REST 和未来供应商之间一致，不能使用供应商私有 ID。先实现当前 HL adapter，不做多供应商框架或空的 Quicknode 实现。切换时重叠采样、沿用事件年龄与去重记录，按新源能力恢复进度，再切服务端配置；移动端注册/撤订/点击接口保持稳定。

DO 只保留投递需要的事件引用、coin、事件时间与去重信息，不保存用于客户端查询的成交账本。原始流中的价格、数量、方向不进入通知 payload 或投递日志。主钱包查询不自动扩展到子账户。

pilot 配额或吞吐不足时停止接纳新钱包并报告，不静默扩容或丢弃整类成交。后续扩容再比较付费事件源；不得默认采购新服务。

## 3. 注册协议与数据职责

### API 定案

统一前缀 `/api/notifications`；路径名可随实现调整，权限和语义冻结在测试中。

| 方法与路径 | 输入及授权 | 结果 |
| --- | --- | --- |
| `POST /challenge` | owner、installationId、候选绑定 ID、token、两种随机凭据；按 IP/token 限流 | 返回短时、一次性的 SIWE 消息及 challengeId |
| `POST /bindings` | 管理 bearer + challengeId；先 signature，再 deviceProof | 原子消费 challenge，创建当前绑定；请求重试不能创建第二个绑定 |
| `GET /bindings/:id` | 本次安装管理凭据 | 当前开关、绑定代际、token 状态；不提供金融数据 |
| `POST /bindings/:id` | 管理凭据；仅 locale，token 轮换通过新 challenge + previousBindingId | 只更新当前安装既有绑定，不允许借此换 owner |
| `DELETE /bindings/:id` | 该绑定的撤销专用凭据或管理凭据 | 幂等撤销；重复撤销返回成功，旧凭据不能撤新绑定 |

server 使用既有 `methodGate`、CORS、错误响应和时钟注入；所有身份接口禁止共享缓存。production 限流不能只靠单 isolate 内存计数。

SIWE 严格验证消息格式、domain、URI、address、nonce、有效期和预期 chainId，并将注册用途、network、installationId、token/凭据摘要绑定到签名消息。chainId 与实际钱包连接的映射须在两条钱包腿 QA 中确认，不将 HL 环境字符串冒充 EVM chainId。消息只授权通知绑定，不包含 approveAgent 或交易授权。[EIP-4361](https://eips.ethereum.org/EIPS/eip-4361)。

首版采用安装级随机 bearer 凭据，server 只存 hash；另发仅能撤销该绑定的凭据，用于离线退出后重试。凭据不因每月到期而停止订阅；不另建 JWT + refresh-token 通用登录框架。凭据交付、丢响应重试、换新与吊销协议在 P0 做安全验证，再落实现；凭据失效或丢失需重新证明归属，不能退回信任读身份。

钱包签名只证明 owner，不能证明提交者控制该推送 token 对应设备。P0 同时验证安装与接收端的归属证明，跨安装 token 冲突不能仅凭另一钱包签名就覆盖旧绑定；恢复流程必须证明设备控制。API 的 network 必须匹配服务端部署环境，不能信任请求字段自行选择数据库或签名域。

### 数据表草案

| 载体 | 内容 | 不变量 |
| --- | --- | --- |
| D1 `notification_challenges` | nonce、消息/请求摘要、到期、消费 requestId | 一次消费，重放不能建新绑定；到期及时清理 |
| D1 `notification_bindings` | bindingId、installationId、network、master、generation、状态、token、locale、凭据 hashes、启用时间 | 同一环境和安装只有一个当前绑定；经设备归属验证的 token 重绑定撤旧代际；owner 变更需新证明 |
| D1 `notification_deliveries` | 稳定 deliveryId、绑定代际、coin、时间窗、expiresAt、消费 lease、ticket/receipt、状态 | 唯一键防重复建任务；只有当前有效绑定可提交；不留金融数值 |
| DO SQLite | 流配置、处理进度、短期去重键、待合并窗口与导出状态 | 窗口持久化后才推进进度；导出失败可重放 |

Expo token 发送时需原值，不能只存 hash；限制存储访问且禁止日志打印。challenge、短期去重和投递记录有清理任务；投递记录首版最多保留 24 小时供 receipt 与排错，长期只保留聚合计数。D1/DO/Queue 按 testnet、mainnet 隔离；100 美元目标按该功能所有环境总成本核算。

## 4. 事件处理、交接和失败行为

1. **入流**：校验消息 schema、网络和 coin，匹配已启用的钱包。会员缓存只用于筛选，不能代替最终发送授权；注册后增量同步，并补查从 `enabledAt` 起的空隙，不能靠定时刷新漏掉新绑定首笔成交。
2. **去重与合并**：以协议事件标识、账户、网络共同判重，不能只用 `tid` 推断全局唯一。同账户、coin 的首个合格事件开启 30 秒窗口，后续事件不延长截止时间；持续成交进入后续窗口。使用协议 coin 区分现货、perp 和 dex，不按显示 ticker 合并。
3. **持久交接**：DO 先保存窗口；到期用稳定 eventId/绑定代际幂等插入 D1 delivery，成功后才标已导出。D1 pending 行入 Queue 后再记入队；崩溃可再次入队，消费用唯一 deliveryId 和 CAS lease 防并发重复提交。定时任务补扫未入队行，过期直接终止。
4. **发送前复核**：从 D1 主库读取 active、generation、当前 token 与期限。新起的主库读取不能被旧会员缓存或旧 session bookmark 替代。撤订提交后，旧任务与后续重试在下次提交前失效；此前已经开始的外部发送无法与数据库撤订保持跨系统原子性。[D1 replication](https://developers.cloudflare.com/d1/best-practices/read-replication/)。
5. **有效期**：5 分钟从 HL 事件发生时间算。聚合窗口使用仍合格的事件，过期成员先剔除；若均过期则不发。发送时设置剩余 TTL，重试不重置成新的 300 秒。恢复后的事件沿用原始事件身份，不补首次启用以前的历史。
6. **失败分流**：明确未接受的暂时错误在有效期内退避重试；永久错误结束。请求结果不明或 consumer 在发送中崩溃记 `unknown`，首版不盲目重投，计入不确定/可能漏发；拿到 ticket 后只查 receipt，不重新发送。平台本身仍可能重复，固定通知 ID 配合客户端去重及平台合并字段降低可见重复，不承诺 exactly once。
7. **回执**：异步收集 receipt；失效 token 标记停止发送，凭据错误告警。receipt 查询不受事件 5 分钟窗口限制，但超时不能触发过期补发。`ok` 只代表推送平台接受，不代表设备显示。[Expo sending](https://docs.expo.dev/push-notifications/sending-notifications/)。

Queue 消费逐条 ack；每次消费和重试都校验期限，不用 Queue 的保留期代替产品 TTL。发送速率按 Expo project 统一限制并留余量，不能每个 consumer 各自跑一份完整配额。[Queues retries](https://developers.cloudflare.com/queues/configuration/batching-retries/)。

## 5. Mobile 接线与现有复用点

| 位置 | 修改 |
| --- | --- |
| `apps/mobile/src/platform/notifications/`（新增） | 通知生命周期、permission/token、绑定状态、撤订重试、payload 校验、点击与前台接收；API 经过 React Query hook |
| `src/screens/more/NotificationsRoute.tsx` | 从现有 Settings → Notifications 入口进入单个成交提醒开关；只有权限与 server 注册均成功才显示已开启 |
| `src/platform/auth/MobileAccountProvider.tsx` | 身份丢弃前持久化撤订任务和本地停用状态；不依赖 UI 等待网络请求成功 |
| `src/platform/auth/readIdentityContext.ts` 与账户 hook | 首次证明只接受 live master；异步签名/token 响应返回后重新比对绑定代际，避免串账户；短暂外部 provider 断连不能误当成用户主动登出 |
| `src/platform/auth/agentKeyStore.ts` 的平台模式 | 复用已安装的 SecureStore 与安全 options，通知凭据使用独立键，不借用 HL agent-key helper |
| `src/platform/feedback/feedback.tsx` | 前台使用现有 `notify()`，抑制系统横幅和声音；不调用 haptics |
| `src/screens/trade/MarketRedirectScreen.tsx`、`src/platform/market-picker/tradeTarget.ts` | 复用 canonical 市场解析与跳转；无效/旧绑定通知回安全落点，不自动换账户 |
| 原生配置、locale、启动装配 | 添加通知 plugin、静音 Android channel、注册监听与冷启动点击处理；locale 上报当前 App 选择，文案走 Lingui |

两种钱包已有统一 `masterWallet.getEthereumProvider()`；经 `@sigla/account` 包根的 `createViemWalletClient` 获取 client 后签消息。不要把计划写成不存在的 `SessionWallet.signMessage()`。嵌入式与外部钱包均需 testnet 实证。

当前 mobile 的 HL 网络由 bundle 固定，本功能复用已有 API origin 注入，不新增运行时切网 UI；跨环境 payload 拒绝。前台/联网信号复用已有 appForeground 与 React Query onlineManager。注销本机 token、清理已有通知、server 撤订分别处理；离线残留边界沿用 ADR。重装后 SecureStore 与通知 token 的保留情况列入真机验证，不能自动复用旧读身份重开开关。

## 6. 实施步骤与完成门槛

| 阶段 | 所属票 / 依赖 | 交付与通过条件 |
| --- | --- | --- |
| P0 架构 spike | 721 | 以最多 5 钱包的账户流验证初始快照、重连、REST 交叠与补查；特殊成交无样本记未验证。落实容量拒绝、身份与撤订协议、SDK 六判据和迁移边界。1000 钱包/2000 绑定与付费源账单验证后置，不以采购阻塞 pilot。 |
| P1 注册与撤订 | 722；P0 通过 | D1 migration、限流、challenge/签名校验、安装凭据、幂等注册、代际隔离和撤订。测试伪造、过期、重放、并发切账户与丢响应恢复。 |
| P2 监听与投递 | 722；P1 | DO、事件源 ACL、恢复进度、合并、D1 outbox、Queue、Expo sender/receipt、过期与告警。workerd 集成验证每个持久交接的崩溃点，验证重复 Queue 消息与 `unknown` 分支。 |
| P3 原生接线 | 722；P1 契约稳定，可与 P2 并行 | 依赖/plugin/native rebuild、Preferences、签名、SecureStore、token 更新、前后台通知、冷启动点击、退出重试与两种语言。 |
| P4 端到端验收 | 722；P2/P3 | 真机杀进程收通知→正确市场→HL 真值；关闭/登出/切账户后新提交停止；断网退出、重装、token 失效、Android force-stop 与权限拒绝分别留证；篡改 payload 数字不进入金融 UI。平台未验则保持关闭。 |
| P5 发布与回退 | P4 对应平台通过 | 首次仅启用 testnet pilot；主网须另行验证范围与容量，不能只复制开关。服务端先具备能力再发布原生包。回退停止新注册及发送，保留撤订 API 和必要数据；待任务过期再清资源，不先删表破坏旧客户端退出。 |

P0 可以先做只读观测与本地回放；付费资源、部署、真机签名/订单实验需按具体执行范围与仓库规则准备。预算目标不等于采购授权。

721 的架构裁决已 Accepted；722 已按 P1–P3 完成本地实现，P4 真机验收与 P5 远端启用尚未执行。保留两票原生 blocks 关系，721 的完成解除实施前置；722 不因本地测试通过而虚签真机 AC。

## 7. 工程落点、检查与观测

server 业务实现落 `apps/server/src/routes/notifications/`，按 auth/registry/stream/delivery 实际体量拆分；只有通用 CF 适配才进入 `src/platform/`。`src/app.ts` 挂 route，`src/index.ts` 保留既有 fetch 并增加 queue/scheduled 入口与 DO export；`bindings.ts`、两环境 Wrangler 配置、数据库 migration、secrets 示例及部署说明同步变更。HL transport 复用 shared-kernel 的公开入口；需要 context 的协议能力时先开 `/server` 门，不从 context 根 barrel 或深路径取实现。

单测覆盖时间窗、事件身份、过期、payload、状态迁移和凭据边界；workerd 测试覆盖 D1/DO 持久状态及 Queue 消费行为；真机负责 OS 行为。自动化测试代码随实现保留，执行过程产物不入库；真实 Queue 交接、远端重启、平台收发和告警仍须部署后验证。

观测至少包括：流连接/重连、新市场覆盖、事件年龄、待发组、恢复欠账、outbox 年龄、发送尝试/unknown/过期/失效 token、receipt、撤订失败、实际账单。记录 opaque IDs 和原因，不记录钱包签名、安装凭据、推送 token 或完整金融 payload。首版保留发送停用开关；通知故障不影响 HL 查询和交易。

## 8. 尚未证明的关键前提

- 免费账户流与补查在 pilot 下的覆盖、快照边界和恢复；尤其 Outcome、backstop/ADL 尚需样本。
- 真实运行出口、配额竞争及 pilot 断线恢复；1000 钱包、双环境扩容和付费源预算后置验证。
- 安装凭据交付/恢复/撤订协议与两种钱包签名在实际设备上的兼容性。
- 两端后台/杀进程接收、静音、点击、离线注销和重装的实际行为。

上述是需要产出证据的工程门槛。本文给出了具体实施路径，尚未宣称完成验证或具备上线资格。
