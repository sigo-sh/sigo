---
status: accepted
---

# 账号与中继取代邀请码

> 第 8 条中「删除 Companion 本机 Web 界面」的部分与「桌面直接发现本机 core 的路径」一句已被 [ADR-0014](./0014-one-environment-service-per-computer.md) 取代：Companion 重新提供本机工作台页面，靠回环监听加本机凭据，不恢复配对；桌面经 Companion 以本机主人身份查看本机，不登录照样能用。其余各条仍有效。

用户反馈手机上手要走 SSH、Tailscale、反向代理和邀请码，太难用。因此跨设备连接统一改为「better-auth 账号 + 端到端加密中继」：登录同一账号就能看到自己的电脑，由中继代签一次性 `BootstrapGrant` 取代邀请码。账号和环境仍是两个信任域，最终的信任与撤销权留在环境。这样上手体验接近 t3code，安全底线不变：账号被盗时，只要开着「新设备需批准」，攻击者照样进不了环境。设计稿见 [docs/design/README.md](../design/README.md) 的「连接与账号」一节，外部事实核实见 [better-auth 调研](../research/better-auth-cloudflare.md)。

## 决定

1. **部署**：better-auth 与中继放在同一个 Cloudflare Worker。账号、会话、设备码和 `EnvironmentLink` 存在 D1（经 Drizzle 访问，见 [ADR-0003](./0003-drizzle-on-d1.md)）；每个环境对应一个 `EnvironmentRelay` Durable Object，只管连接与隧道，用 JWKS 在本地验证账号 JWT。所有客户端（Web、桌面、手机、CLI）都用 Bearer 会话，不用跨源 cookie。Web 站点与 Worker 分开托管，Worker 不下发前端代码：否则中继一旦被攻破，就能换掉持有设备密钥的脚本。
2. **信任域**：账号会话永远不能直接当 `AccessSession` 用。账号只能换取 `BootstrapGrant`（JWT，`typ` 专用，60 秒有效，`aud` 为某个 environmentId，`cnf` 绑定设备公钥指纹，带 `jti`）。环境用所链接服务的 JWKS 验签后，按本机的 `AccessPolicy` 决定是否信任。`AccessPolicy` 和撤销记录都只存在环境里，云端改不了。
3. **环境挂账号**：桌面 App 登录或 `sigo login`（设备码）之后，Companion 用环境身份密钥登记 `EnvironmentLink`。之后它连中继时，用环境私钥签名挑战来证明身份。`SIGO_ACCOUNTS`、discovery/connector 共享密钥和 `relay-link` 全部删除。
4. **代签流程**：
   1. 设备用自己的不可导出密钥（iOS/Android 安全存储，浏览器 IndexedDB 不可导出 P-256）和账号会话申请 grant。
   2. 中继确认会话账号就是 `EnvironmentLink` 的所属账号后签发 grant。
   3. 设备经中继与环境完成端到端握手，在加密通道里出示 grant 和持钥证明。
   4. Access 在同一事务里记下已用的 `jti`，并建立 `TrustedDevice` 与 `AccessSession`，或者建立 `PendingApproval`。

   之后这台设备凭自己的密钥直接登录环境，不再需要 grant。

5. **新设备**：默认同一账号直接信任，环境推送「新设备已连接」，用户可以选「是我」或「不是我，撤销」。开启「新设备需批准」后，新设备和批准方都显示核对码，码由环境公钥、设备公钥和握手记录派生（SAS），本机或任意受信设备都能批准，10 分钟内有效。核对码既能拦住伪造的 grant，也能拦住冒充环境公钥的中间人。
6. **扫码**：桌面「添加手机」生成的二维码由环境签发，内容是 `AddDeviceTicket`（5 分钟、一次性）、服务地址、环境公钥指纹，以及一次性账号登录交接凭据。手机确认「登录并连接」后，同时拿到账号会话和设备信任。扫码时用户就在电脑前，所以即使开着「需批准」也不用再核对码；而且环境公钥是从二维码直接拿到的，这条路径天然防中间人。
7. **自建**：自建就是同一个 Worker 一键部署到用户自己的 Cloudflare 账号（D1 + DO）。App 登录页可在「官方 / 自定义服务」之间切换，按 `/.well-known/sigo` 读取服务元数据。账号和环境都只属于一个服务。Docker 版放到后续。
8. **迁移**：不长期并存。Web 先切到账号路径，同时删除 `SIGO_ACCOUNTS` 和 `relay-link`；手机切到账号与中继的同一阶段，删除邀请码、`PairingInvite` 和 Companion 本机 Web 配对界面，测试改用本地 grant 签发夹具。桌面直接发现本机 core 的路径不经过 Access，保留，以保证不登录也能用。
9. **直连**：WebRTC 直连放在最后一期，前提是中继路径在三端打通并实测过延迟。直连只换承载通道，端到端加密层和领域模型都不变；局域网内的低延迟也由它自动获得，不另做局域网配对。

## 考虑过的方案

- **账号会话直接作为环境登录**（不经 grant）：最省事，但账号服务一旦被攻破就等于所有环境都被攻破，而且用户没有办法自保。否决。
- **better-auth 单独部署，或放进 Durable Object**：官方没有 DO SQLite 适配器；单独部署会让自建变成两个部署单元。否决。
- **跨子域 cookie**：要求 Web 和服务共享父域，自建用户很难满足；手机和 CLI 本来就要用 Bearer。否决。
- **新设备默认需批准**：更安全，但违背「登录即见我的电脑」的体验目标。现在的做法是把它做成环境侧的开关，由用户自己选。
- **邀请码与账号长期并存**：两套配对会让 Access、测试和 skill 的维护成本翻倍。否决。

## 后果

- 默认模式下，环境信任它所链接的服务。服务被攻破时，攻击者可以签发 grant，也可以替换环境公钥做中间人。用户能看到「新设备已连接」并撤销；需要更强保证时，开启「新设备需批准」或改用扫码。
- iOS 提供 GitHub/Google 登录，所以按审核指南 4.8 必须同时提供 Sign in with Apple；按 5.1.1(v) 还要支持在 App 内删除账号，并调用 Apple 接口撤销 token。better-auth 没有实现后者，需要自己补。
- 自建服务能验过官方 App 的 Apple/Google 原生 idToken（`aud` 是公开的 bundle id 或 client id），但客户端提交的 nonce 挡不住跨服务重放，所以原生一键登录只对官方服务开放，自建服务走浏览器 OAuth（结论与依据见 [自建服务](../self-host.md)，未实机验证）。GitHub/Google 登录需要自建者自己注册 OAuth App。
- 核对码只有 40 位，派生输入不能让中间人在看到对方输入后再挑选。最初（SIGO-44）的握手记录只取环境签发的 grant 挑战，而取挑战不需要鉴权：被攻破的服务可以先拿到真挑战，再在挑战有效期内离线换设备钥去碰码。SIGO-35 复审后改为承诺方案（2026-11-25 追加）：设备锁定环境公钥后先生成随机数，取 grant 挑战时交出「设备公钥 + 随机数」的承诺，兑换时揭示随机数；码由环境公钥、设备公钥、grant 挑战和该随机数派生（`verificationCodeMessage`）。挑战发出时设备侧输入已被钉住，设备揭示随机数前中间人也已交出自己的挑战，两侧都只剩 2^-40 的一次性机会。
- 中继能看到环境 ID、在线状态、流量大小和时序，看不到终端内容。
- 推送经官方网关转发、agent 状态等问题不在本 ADR 范围内。
