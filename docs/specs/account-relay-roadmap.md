# 账号 + 中继：分阶段路线（草案，待大佬确认）

决策见 [ADR-0002](../adr/0002-accounts-and-relay-replace-invites.md)，词汇见 [GLOSSARY.md](../../GLOSSARY.md) 和 [领域模型 v3](../domain-model.md)，外部事实见 [better-auth 调研](../research/better-auth-cloudflare.md)。每个阶段结束时 `pnpm check` 都要通过，main 上不留半成品配对路径。

## 阶段 1：云账号服务

- **目标**：中继 Worker 里能跑 better-auth，Web 能登录、退出、删除账号。
- **范围**：
  - 落地 `contexts/accounts`：better-auth 经 `drizzleAdapter` 接入 D1，表用 auth CLI `generate` 生成到 accounts 的 Drizzle schema，迁移走 `db:generate` / `wrangler d1 migrations apply`（[ADR-0003](../adr/0003-drizzle-on-d1.md)）。`environment_links.account_id` 改为外键。
  - 登录方式：GitHub、Google 和 Apple（Apple 的 Web 回调与原生 idToken 两种）。
  - 插件：Bearer、JWT/JWKS、`deviceAuthorization`；限流按 `cf-connecting-ip`。
  - 服务元数据接口 `/.well-known/herdbeat`。
  - 删除账号，含 Apple token 撤销。
  - Web 登录页（`WebPair` 画板），先做服务切换入口的界面。
- **依赖**：无。
- **验收**：
  - 用 wrangler dev 起本地 Worker，契约测试覆盖：会话签发与过期、JWKS 验签、设备码完整轮询、限流分桶、删号连带删除。
  - 真实 GitHub 和 Google 登录各手测一次，记录证据。
  - Apple 登录与撤销放到阶段 3 用真机验收；本阶段如实标为「未验证」。

## 阶段 2：环境挂账号、代签 grant、Web 切换

- **目标**：Web 登录后，在「我的电脑」里看到环境，经中继打开终端，全程不需要邀请码或手动传链接。
- **范围**：
  - Companion 增加 `herdbeat login`（设备码）并登记 `EnvironmentLink`。连中继改用环境私钥签名挑战。
  - 中继的 Durable Object 从按账号划分改为按环境划分（`EnvironmentRelay`）。
  - 签发 `BootstrapGrant`；Access 兑换 grant，并实现 `AccessPolicy`、`PendingApproval` 和核对码。
  - 「新设备已连接」事件；CLI `herdbeat devices` 支持列出、批准和撤销。
  - Web 的「我的电脑」页（`WebEnvironments` 画板）、等待批准页、设备列表。
  - 新增本地 grant 签发夹具，迁移 observe、pairing、notifications 三个 spec。
  - 删除 `HERDBEAT_ACCOUNTS`、discovery/connector 密钥和 `relay-link`。
  - 同步 README 跨网一节，以及 deploy、web、e2e 三个 skill。
- **依赖**：阶段 1。
- **验收**：
  - Playwright 场景：隔离 core + 本地 Worker + 夹具账号，跑通「登录 → 看到环境 → 打开终端 → 接管 → 探针字节和 PTY 尺寸正确」。
  - 安全反例逐项要有红绿证明：同一 grant 重放被拒；grant 的 `aud` 指向别的环境被拒；`cnf` 与设备密钥不符被拒；其他账号申请 grant 被拒。
  - 批准模式：核对码两侧一致、过期失效、拒绝后无法访问。
  - 撤销设备后，该设备的会话立即断开。
  - 中继重启后，环境自动重连。

## 阶段 3：手机接入账号与中继，删除邀请码

- **目标**：手机登录后自动看到电脑，跨网查看和接管终端；仓库里不再有邀请码。
- **范围**：
  - 用 `@better-auth/expo` 登录：GitHub 走浏览器；Google、Apple 走原生 idToken。
  - 手机端中继客户端，直接复用未改动的 `relay-tunnel` 握手代码，加密用 `react-native-quick-crypto`。原型已在 iOS 模拟器的 Hermes 上和真实 Companion 互通，Release 构建握手中位数 1.19 ms，见分支 `prototype/rn-crypto` 的 `docs/research/rn-relay-crypto.md`。还没验证 Android 和真机。
  - 设备密钥要放进硬件安全模块（Secure Enclave / Keystore），需要新增原生模块；握手本身只用临时密钥。
  - 手机端「还没有电脑」、等待批准、设置页的服务切换；受信手机可以批准其他新设备。
  - 设备码登录可在手机上确认（`IOSStateNoMachine` 画板）。
  - App 内删除账号。
  - 删除 `PairingInvite`、`invite` 命令、Companion 本机 Web 配对界面和 HTTPS 反代直连说明；同步 mobile skill。
- **依赖**：阶段 2。
- **验收**：按 mobile skill，在 iOS 和 Android 模拟器以及真机上验收：跨网登录、接管、中文输入、旋转、锁屏恢复。Apple 登录和删号撤销只在 iOS 真机验收。`grep` 确认仓库中已没有 `invite`、`relay-link`、`HERDBEAT_ACCOUNTS`。

## 阶段 4：桌面内置 Companion、设备管理、扫码添加

- **目标**：装上桌面 App 并登录就自动挂到账号；不登录也能看本机终端；「添加手机」扫码一步完成登录和信任。
- **范围**：
  - Electron 托管 Companion（utility process 或子进程，到时再定）。
  - 用 `@better-auth/electron` 登录。
  - 「账号与设备」页（`DeskDevices` 画板）：新设备提示、批准、撤销、「新设备需批准」开关、配额显示。
  - `AddDeviceTicket` 二维码（`DeskAddPhone` 画板），手机端扫码页（`IOSPair` 画板）。
- **依赖**：阶段 2；扫码还依赖阶段 3。
- **验收**：
  - 按 desktop skill：断网且不登录时本机终端仍可用；登录后 Web 和手机能看到这台电脑。
  - 扫码：手机端一步完成登录和信任；二维码只能用一次，5 分钟后失效。
  - 开启「需批准」后，扫码仍然免核对码，但账号登录的新设备必须核对码。

## 阶段 5：自建一体包

- **目标**：用户一键把自己的服务部署到 Cloudflare，App 切换到自建服务后体验与官方一致。
- **范围**：
  - Deploy to Cloudflare 按钮和 wrangler 模板，含 D1 与 DO 的绑定。
  - 自建部署文档：如何注册 GitHub 和 Google 的 OAuth App。
  - 验证自建服务能否校验官方 App 的 Apple/Google 原生 idToken。
  - 各端的服务切换。
  - 评估 Docker 版。
- **依赖**：阶段 1–3。
- **验收**：在一个全新 Cloudflare 账号上从零部署；Web 和手机切到自建服务后，跑通阶段 2 和阶段 3 的主流程；按 deploy skill 做上线核验和回退。

## 阶段 6：WebRTC 直连

- **目标**：在能打通直连的网络上自动走直连，打不通时透明回退到中继，用户感知不到。
- **范围**：ICE、STUN/TURN 的选型，以及经中继交换信令；端到端加密层不变。
- **依赖**：阶段 3；排期前先拿出阶段 2–3 的实测中继延迟。
- **验收**：在局域网、跨网和对称 NAT 三种网络下测延迟和回退；途中断开直连不丢输入。

## 不在本路线

- 自建服务的推送经官方网关转发（属于 notifications 线）。
- Agent 状态、Inbox、快速回复（设计稿其他线）。
