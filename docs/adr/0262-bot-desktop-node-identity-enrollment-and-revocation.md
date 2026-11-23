---
status: accepted
date: 2026-11-10
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# 0262. 桌面节点的身份：本机密钥对接入、授权以本机为准、撤销即断、登出即移除

Date: 2026-11-10

## Status

Accepted（2026-11-10，SIGLA-2220 设计会话；四个根决策由大佬逐项拍板，其余细节按这四条推出）。所属 map：SIGLA-2213「Bot 桌面节点（你的电脑）系统设计」。

承 ADR-0206（撤销后空闲连接也要断，且要有可验证的时限）、ADR-0207（电脑的设备会话只能经扫码配对产生）、ADR-0210 §4（main 用 `safeStorage` 存 agent 私钥，执行器拿不到）、ADR-0249（refresh token 轮换带重用检测，电脑会话寿命 30 天）、ADR-0261（`nodeId`、节点名、候选与可见集）。不修订它们。术语见 `contexts/bot/CONTEXT.md`「桌面节点」「接入」。

依据：SIGLA-2219 调研（分支 `research/desktop-node-do-channel`，`docs/research/desktop-node-do-channel.md` §4.5–4.6）、SIGLA-2215 调研（分支 `research/desktop-node-keychain-isolation`）。

## Context

- 桌面执行器要主动连所有者 DO（SIGLA-2219：沿用 `/ws-ticket` → `/ws`，Hibernation，另开 handler 与 tag）。它需要一个身份。
- 电脑的设备会话 token 不能给执行器：
  - map 已定执行器碰不到交易会话凭据；users 会话能打开 bot 的全部用户面（`/ws-ticket`、`/delegations` 等）。
  - refresh token 每用一次就轮换并做重用检测（ADR-0249 §2），两个进程共用会被判被盗、整条会话被撤。
- server 与 bot 只有 bot → server 单向 service binding，users 会话被撤销时 server 通知不到 bot。现有聊天连接靠「15 s alarm + 每条连接一次 D1 续租」发现撤销。桌面节点全天在线，照搬这套每台每天约 5,760 次 alarm 加 5,760 次 D1 写。
- 授权范围（站点 / 目录 / 命令规则）决定执行器在用户本机能读什么、能跑什么。范围放在哪一端，决定了服务端或手机被攻破时能不能远程扩大本机权限。

## Decision

### 1. 凭据：执行器本机生成密钥对，连接时挑战签名

- 执行器在本机生成一把 Ed25519 密钥对，叫**节点密钥**。私钥存执行器自己的 Keychain 条目（创建者是执行器进程，ACL 只信它），不和 main 的 `safeStorage` 共享，也不经过渲染层。DO 只存公钥。
- 换 ticket 时执行器签 `{ nodeId, ts, nonce }`，DO 验签、查节点行仍有效、`ts` 在 ±60 s 内、`nonce` 未用过，再复验父会话（§4），通过才签发一次性 ticket，之后走 `/ws?node=<nodeId>&ticket=`。路由在 Worker 层先验 MAC 再 `getByName`，同聊天连接（SIGLA-2219 R2）。
- 节点密钥本身不过期。它的寿命 = 父会话的寿命（§5）+ 未被撤销。
- 不用 DO 签发的 bearer token：被抄走就能冒充到撤销为止，而签名私钥不出本机，服务端存储泄露也冒充不了。
- **[待 spike]** 私钥能否放 Secure Enclave（不可导出）。它要 data protection keychain 与 `keychain-access-groups` entitlement，和 Electron helper 的签名方式要一起实测。测通就用，测不通就用普通 Keychain 条目，不阻塞首刀。

### 2. 接入：本机发起、main 转交一次性接入码

**接入**指把一台电脑登记成桌面节点，从用户在这台电脑上打开「允许 Bot 使用这台电脑」开始，到 DO 记下节点公钥结束。

1. 用户在桌面 App 里打开开关。渲染层用当前的设备会话调 bot `POST /desktop-nodes/enroll`。会话必须是 `client = desktop`，否则拒。
2. DO 建节点行（`nodeId`、名字、`parentSessionId`、状态 `enrolling`），返回一次性**接入码**（60 s，用一次即废）。名字默认取 macOS 电脑名，所有者内重名时追加序号（ADR-0261 §4）。
3. 渲染层把接入码交给 main，main 经 `MessagePort` 转给执行器。执行器生成节点密钥，带接入码与公钥调 `POST /desktop-nodes/claim`。DO 核对接入码、写公钥、状态改为 `active`。
4. 同一个 `nodeId` 一次只认一条连接：新连接进来时 DO 关掉旧的（SIGLA-2219 §4.1）。

渲染层能拿到接入码，但它本来就持有可以发起接入的会话，接入码没有给它更多能力。

### 3. 授权：本机是权威，放宽只在本机，收紧任意端

- 开关、档位（A / B / C）和具体范围（站点、目录、命令规则）都由这台电脑的 **main 进程**保存在 userData 里。执行器的 B / C 档硬拦 userData（SIGLA-2215），所以执行器改不了自己的授权。执行器每次执行都按 main 交给它的这份授权判定。
- DO 存一份**镜像**，只用来算工具可见集与候选（ADR-0261 §4–5），并在三端显示。镜像由执行器在建连的 `hello` 帧和授权变化时上报，用节点密钥的连接送达。镜像不参与本机判定：镜像被改，最多让模型多看到或少看到几个工具，执行器照样按本机授权拒。
- **放宽**（打开开关、加档、加站点 / 目录 / 规则）只能在这台电脑上操作。目录本来就要在本机选，A 档的站点也由本机的 Chrome 扩展强制（SIGLA-2216）。
- **收紧**（关开关、移除这台电脑）三端都能做：
  - **移除这台电脑**：DO 当场把节点行置为 `revoked`，`getWebSockets("node:<id>")` 逐条 `close(4005, "NODE_REMOVED")`，该节点名下 `dispatched` / `running` 的执行账本行按 SIGLA-2219 §4.4 结掉（不重发，落 `unresolved`），然后删除节点行。执行器收到 4005 或下次换 ticket 拿到 401 后，main 删掉节点密钥与本机授权。
  - **远程关开关**：DO 在镜像上记 `disabledRemotely`，立即断开连接（同上，关闭码用 `4006 nodeDisabled`，执行器据此不重连），并把节点从候选里去掉。电脑在线时 main 当场关掉本机开关；电脑离线时，下次建连 DO 在握手里先回这条，main 关掉本机开关后才算连上。远程不能再把它打开。
  - **本机关开关**、托盘点「停止」：main 立即结束执行器进程，在跑的动作在 DO 侧按断线处理（不重发）；开关关掉时同时通知 DO 更新镜像。
- 不让 DO 当权威再下发到本机：那样服务端或手机会话被攻破就能远程扩大本机的可读范围，而桌面节点的价值正是读本机的登录态和文件。

### 4. 父会话结束后的断连：下发前复验 + 5 分钟巡检

用户在 Bot 设置里移除电脑或关开关，按 §3 当场断开。下面说的是电脑的**设备会话**结束（本机登出、手机设备管理远程退出、会话被判被盗、30 天到期），server 通知不到 bot 的情况：

- **换 ticket 时复验**父会话（`verifySessionReference`）。会话已失效就拒，并按 §5 移除节点。
- **每次下发动作前复验**父会话。已失效的会话收不到任何动作，这一条保证撤销后不会再有本机动作发生。
- **低频巡检**：只要所有者 DO 上有执行端连接，就用 SDK scheduler 每 5 分钟跑一次，把名下全部执行端连接的父会话**一次批量**复验，失效的按 §5 处理。不进聊天连接的 15 s 租约表，不写 D1 续租。
- 执行端连接的断连时限因此是 **≤ 5 分钟**，这是 ADR-0206「可验证的断连时限」在执行端连接上的取值。期间连接空着，收不到动作。成本约每台每天 288 次 alarm，没有 D1 写。
- 聊天连接的 15 s 机制不变。

### 5. 设备会话结束即移除节点

- 父会话结束（§4 列的四种来源任一）= 节点被移除：节点行删除、连接断开、执行账本按 §3 结掉；电脑上 main 删掉节点密钥和本机授权。
- 重新登录后要在这台电脑上重新打开开关，走一遍接入。同一台 Mac 换另一个用户登录，不会继承前一人的授权。
- 续期（ADR-0207 的 `renew`）不换会话，节点不受影响。
- 桌面节点与设备 agent 无关：节点永不签名，接入、撤销都不碰设备 agent；撤销设备 agent 的链上动作仍只走手机（ADR-0207）。
- 不按「(所有者, 安装) 持久、新会话自动重绑」做：省下的只是重开一次开关，换来的是授权跨登录、跨用户残留的风险。

### 6. 存放与关闭码

- 节点行住所有者 DO SQLite：`nodeId`、名字、`parentSessionId`、公钥、状态（`enrolling` / `active` / `revoked`）、授权镜像、`disabledRemotely`、`lastSeenAt`、创建时间。不进 `USER_DB`：执行端是 bot 的执行资源，而且 `USER_DB` 不绑 bot。
- 每条连接的 attachment 存 `nodeId` 与公钥指纹（SIGLA-2219 C4，≤ 16 KB）。
- 关闭码：在 `chatProtocol.ts` 的码表里新增 `4005 nodeRemoved`（移除，或父会话失效）与 `4006 nodeDisabled`（远程关开关）。不复用 `4003 accessRevoked`：它现在表示平台暂停，暂停解除后应当重连。执行器收到 4005 / 4006 **不自动重连**，提示用户在本机处理；其他断开（发版、网络、睡眠、平台暂停）照 SIGLA-2219 §4.3 退避重连。
- 接入、移除、远程关开关写所有者级审计，形状归 map 的「留痕与审计」。

## Consequences

- `apps/bot` 新增三条路由：`POST /desktop-nodes/enroll`（会话鉴权）、`POST /desktop-nodes/claim`（接入码）、换 ticket 的节点签名入口；`BotRouter` 加 `?node=` 分支与 `node:<id>` tag；scheduler 加 5 分钟执行端巡检；`chatProtocol.ts` 加 `4005` / `4006`。
- `contexts/bot` 新增节点实体与授权镜像值对象，以及接入、移除、远程关开关三个用例。
- `apps/desktop`：main 保存授权并负责转交接入码、结束执行器；执行器管理节点密钥。SIGLA-2215 的 fuse 加固与启动自检是这套身份成立的前提，进程隔离方案的定案票要把它列为验收项。
- Bot 设置（三端）可以列出节点、移除、远程关开关，但没有「加授权」入口，只显示镜像。
- 已撤销的父会话最长还会留一条空连接 5 分钟。

## Rejected

- **执行器复用电脑的设备会话 token**：见 Context。
- **DO 签发 bearer token**：见 §1。
- **DO 是授权权威、下发到本机**：见 §3。
- **沿用聊天连接的 15 s 租约**：每台每天约 5,760 次 alarm 加 5,760 次 D1 写，而下发前复验已经保证撤销后不会再有动作；多出的只是空连接早断几分钟。
- **给 server 加通知 bot 的 service binding**：打破 bot → server 单向的现有边界，要新 ADR，换来的只是把 ≤ 5 分钟缩到秒级。
- **节点按 (所有者, 安装) 持久、新会话自动重绑**：见 §5。
