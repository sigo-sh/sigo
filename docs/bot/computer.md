# Sigla Bot 云电脑（Computer）

地图：[Bot 云电脑（Computer）系统设计](https://linear.app/forsigner/issue/SIGLA-2154)。本文汇总该 map 全部决策，每节链到定案的 ADR / 决策票；**规则以 ADR 为准**，本文只做汇总、补实现所需的接缝与切片。术语见 [`contexts/bot/CONTEXT.md`](../../contexts/bot/CONTEXT.md)「云电脑」一组（云电脑 / 待机 / 工作区 / 产物 / 分析脚本 / 重置云电脑 / 出网白名单 / 云电脑熔断 / 云电脑封禁 / 接管 / 平台额度）。

🔒 只用 Cloudflare 技术栈（Containers / Sandbox SDK、Workers、DO、R2、KV）。不变量（推翻须新 ADR）：云电脑永不签名、不动资金（ADR-0216 §5）；不持委托 key / KEK / attestation key / 会话 token（ADR-0217 §6）；对外副作用走同一写管线（ADR-0218）。

## 0. 范围与分期

决策：[云电脑第一版能力范围](https://linear.app/forsigner/issue/SIGLA-2160)。

| 阶段 | 内容 | 本文章节 |
|---|---|---|
| **① 首刀：终端 / 文件（聊天）** | 5 个 `computer__*` 工具、只给聊天 Run、线程内联卡只读、产物外置、用户上传 | §1–§9 全部「终端」条目 |
| ② Routine 用终端 / 文件 | 每条 Routine 单独开启、并发上限、花费按区间归类 | §8 |
| ③ 持久浏览器（聊天） | 容器内 headful Chromium + 磁盘 profile、查看器、用户接管、跨会话登录态 | §3.6、§4.2、§9.2–§9.4 |
| ④ Routine 用浏览器 | 只读浏览；要登录即报错 | §8 |
| ⑤ computer use（GUI） | `computer__gui_*`（ADR-0261 把 `desktop` 让给桌面节点），边界等浏览器落地后另开设计票 | — |

不在本文：用户自己的电脑作执行端——见 [`desktop-node.md`](./desktop-node.md)（[桌面节点 map](https://linear.app/forsigner/issue/SIGLA-2213)；与云电脑统称「执行端」，ToolLayer `execution` 下挂 `computer__*` 与 `desktop__*`，ADR-0261）、非 CF 供应商、轻量 web 工具（搜索 + 抓取正文，Worker 内实现，另开票）、用户自有凭据进云电脑（ADR-0256 §6 须另写 ADR）、回测（归 strategy，ADR-0227）。

## 1. 拓扑

决策：[ADR-0254](../adr/0254-bot-computer-per-owner-do-and-standby-lifecycle.md) §2、[ADR-0256](../adr/0256-bot-computer-security-boundary-egress-allowlist-and-taint.md) §1 / §11、[ADR-0257](../adr/0257-bot-computer-tool-surface-and-model-side-shape.md) Consequences；实测：[Sandbox 关键未知项](https://linear.app/forsigner/issue/SIGLA-2158)（[FINDINGS](../spikes/bot-computer-sandbox/FINDINGS.md)）、[接管页同站子域内嵌](https://linear.app/forsigner/issue/SIGLA-2180)（[FINDINGS](../spikes/bot-computer-takeover/FINDINGS.md)）。

```
客户端（web / desktop / mobile）
  │ 线程流（已有）                     │ 查看器实时流（WS）        │ 接管（③起，computer.sigla.pro）
  ▼                                    ▼                           ▼
BotOwner DO（所有者 / Run / 线程 / 平台额度权威）
  │ RPC：exec / 文件 / 导出 / 结算 / reset / destroy
  ▼
BotComputer DO（按所有者 id 命名；机器状态、snapshot id、在用 Run、并发计数、自己的 alarm）
  │ this.ctx.container（scheduling_policy: durable_object，规格 standard-1）
  ▼
容器（/workspace；出网全部经 interceptOutboundHttps）──► 出网 Worker（白名单 / 令牌桶 / 写端点拒绝清单）
  │
  ├─ R2：工作区备份、产物、上传暂存、（③）加密 storageState、浏览器截图
  └─ 镜像仓库：rootfs snapshot（只留最新一份）
```

- **两条通道，同一份进程输出**：Worker 侧同步 RPC 返回截断后的结果给模型；`BotComputer` → 客户端的实时流只给人看（ADR-0257 §4）。**通道选型已定（SIGLA-2197）：复用线程连接**——`BotOwner` 把增量输出打成 `sigla_computer_output { toolCallId, seq, chunk }` 帧，只发给该 bot 在连、会话有效的客户端；鉴权、票据、暂停闸全按线程那一套，不开第二条 WS、不做第二套鉴权。帧是纯展示（不进 transcript / 模型上下文），断线重连不回放，最终态从线程快照里的 tool 结果来。
- **落点**：DO 类装配、bindings、容器配置、出网 Worker 路由在 `apps/bot/src/`；工具契约（名字 / description / zod / 事实表）在 `contexts/execution-target/src/domain/tools/computer/`，执行在 `contexts/execution-target/src/application/computer/`；单价、截断、来源归类、启动参数构建器等纯函数在 `contexts/execution-target/src/domain/`（ADR-0221 §2；SIG-140 起这些都归 `@sigla/execution-target`）。
- **配置**：`wrangler.jsonc` 加 `{ tag: "v3", new_sqlite_classes: ["BotComputer"] }` 与 `containers` 段；下线 / 回滚须另删容器应用（删 Worker 不连带）。
- **接管 origin**（③）：`computer.sigla.pro`，testnet 也挂在 `sigla.pro` 下（同站子域，不另起可注册域名）；查看器 / noVNC 前端由 Worker 静态资源提供，**容器只承载 websocket**（经 DO `getTcpPort(6080).fetch()` 透传给 websockify）。从 DO 访问容器端口一律带 `AbortSignal.timeout`。

## 2. 生命周期

决策：[云电脑的归属与生命周期](https://linear.app/forsigner/issue/SIGLA-2159)（[ADR-0254](../adr/0254-bot-computer-per-owner-do-and-standby-lifecycle.md)）。

- **粒度**：一所有者至多一台，名下 bot 共用工作区；每 bot 默认目录 `/workspace/<botId>` 只是约定。
- **三态**：运行中 / 待机 / 启动中。「没有电脑」不是状态。懒创建（首个 `computer__*` 调用）；最后一次调用结束且无在用 Run 满 5 min → snapshot + R2 工作区备份 → 停实例；只由 `computer__*` 调用唤醒（打开线程、看 / 下载产物、上传都不唤醒）。
- **唤醒恢复顺序**：snapshot 在 30 天内且镜像版本未变 → 从 snapshot 恢复（< 1 s）；否则干净镜像 + R2 恢复 `/workspace`，结果带 `environment.rebuilt`（§3.4）。
- **snapshot 管理**：只留最新一份；新的写成功后删旧的（`rootfs-snapshot-*` 与 `rootfs-set-*` 两个 tag）。
- **并发**：同时在跑的 `computer__*` 调用 ≤ 4（KV `computer.maxConcurrent`），其中 Routine 来源 ≤ 2，超出回 `computer_busy`、不排队（[ADR-0259](../adr/0259-bot-computer-for-routines.md) §6 修订 ADR-0254 §5）。第一版只有聊天，上限 4 即全部。
- **进程回收**：每条命令标记发起的 Run id；Run 结束或取消即杀它起的全部进程（进程环境按 `SIGLA_RUN_ID` 认领，别的 Run 不受影响）。
- **意外中断**：平台停实例 → 在跑命令回 `computer_interrupted`，回到上次待机现场；运行期不做周期性 checkpoint。
- **重置云电脑**：Bot 设置里二次确认 → 销毁实例、删 snapshot 与 R2 工作区备份，产物保留；在跑命令回 `computer_reset`，Run 不中止；写所有者级 `AuditEvent`（§6）。
- **联动**：所有者停用 / 休眠不处理；硬删调 `BotComputer.destroy()`（幂等可重试：实例、snapshot tag、R2 备份与产物、DO 存储）；删单个 bot 不动云电脑文件（确认文案注明「云电脑里的文件不受影响，如需清除请重置云电脑」）。

### 2.1 镜像

承 ADR-0254 §4、ADR-0257 §9（原 map「镜像内容与更新节奏」fog 在此吸收）：

- **内容**：`debian:bookworm-slim` 基底 + Python 3（pandas / numpy / matplotlib / requests）+ Node LTS + 常用 CLI（curl / jq / git / unzip）。不预装下单库或 venue SDK（ADR-0260 §1）。③ 起另加 Chromium + Xvfb + 窗口管理器 + x11vnc + websockify，作为同一镜像的新版本，不分镜像。
- **单一来源**：`contexts/bot` domain 里一份镜像清单常量（版本号 + 预装列表）；`computer__exec` 的 description 由它生成，镜像构建脚本对照它校验，单测断言两者一致。
- **更新节奏**：只随发版变更，不自动跟上游。镜像版本号变即 snapshot 失效，下次唤醒走「干净镜像 + R2」并回 `environment.rebuilt: image_changed`。安全补丁按需发版，不设固定周期。

## 3. 工具面

决策：[云电脑 computer__* 工具清单与模型侧形态](https://linear.app/forsigner/issue/SIGLA-2181)（[ADR-0257](../adr/0257-bot-computer-tool-surface-and-model-side-shape.md)，修订 ADR-0221 §3）。

### 3.1 清单（`computer` 包，全部 `exposure: direct`）

| 工具 | 入参 | 结果 | effect | concurrency |
|---|---|---|---|---|
| `computer__exec` | `command`, `cwd?`（缺省 `/workspace/<botId>`，须在 `/workspace` 下）, `timeoutSec?`（缺省 120，≤ 600） | `{ exitCode, output, durationMs }` | `computer_local` | `parallel` |
| `computer__read_file` | `path`, `offset?`, `limit?`（缺省前 2,000 行） | 带行号文本；二进制回 `{ binary, sizeBytes, mime }` | `read` | `parallel` |
| `computer__write_file` | `path`, `content` | `{ path, sizeBytes }` | `computer_local` | `parallel` |
| `computer__edit_file` | `path`, `oldText`, `newText`, `replaceAll?` | `{ path, sizeBytes, replacements }` | `computer_local` | `parallel` |
| `computer__export_artifact` | `path`, `title?` | `cards: [{ kind: "computer.artifact", artifactId }]` | `computer_local` | `parallel` |

- `computer_local`：只改云电脑内部、外部不可见；推导 `recovery: report`，不建 Approval，`clearableOutput: false`。`computer_effect` 收窄为浏览器对外副作用（③）。
- `exec` 每次独立非交互进程（`bash -lc`，stdin 关）；状态不跨调用；非零退出码不是工具错误；无后台进程、无轮询。
- 可见条件：权益 `bot.computer = 1` 且来源为 `user`，或来源为开了「允许使用云电脑」的 Routine（ADR-0259 §1）。熔断 / 封禁 / 额度耗尽 / 待机**不改可见集**，只在调用时回错误码。
- 预算：计入每 Run 12 次，不单开。

### 3.2 输出进上下文

- 实时流不进模型；命令结束后模型拿一次结果。stdout / stderr 按到达顺序合并。
- 截断上限 16,000 字符：头 25% + 尾 75%，中间 `…[省略 N 字符，完整日志见 <logPath>]…`，外壳 `truncated: { shownChars, totalChars, logPath, shownLines, totalLines }`。前三个是模型侧口径（上下文预算按字符）；后两个是展示口径（卡片按行说「showing X of Y lines」，SIGLA-2197）。
- 完整日志 `/workspace/.sigla/logs/<toolCallId>.log`，轮转留 100 份，计入 5 GB。
- 外壳 `{ asOf, truncated?, cards, environment? }`；所有文本字段（输出、文件内容、路径、文件名）nonce 信封包裹，事实表 `taintSource: true`。

### 3.3 唤醒对模型透明

调用挂起到机器就绪；启动不计入 `timeoutSec`，单设 60 s 上限，超时回 `computer_unavailable`；同时多个调用只起一次机。

### 3.4 错误码（封闭清单，结果回给模型、不中断本轮）

| 码 | 何时 | 出处 |
|---|---|---|
| `computer_unavailable` | 熔断、封禁、CF 起机失败、启动 > 60 s | ADR-0255 §8、ADR-0256 §7 |
| `computer_allowance_exhausted` | 平台额度可用 ≤ 0，或 Routine 日内上限已到；命令未执行 | ADR-0255 §3、ADR-0259 §8 |
| `computer_busy` | 所有者并发已满（总 4 / Routine 2），暂时性 | ADR-0259 §6 |
| `computer_interrupted` | 平台意外停实例 | ADR-0254 §6 |
| `computer_reset` | 所有者重置云电脑 | ADR-0254 §7 |
| `command_timeout` | 超 `timeoutSec`，附已产生输出 | ADR-0257 §3 |
| `path_not_found` | 读 / 改 / 导出路径不存在 | ADR-0257 §4、§8 |
| `edit_conflict` | `oldText` 未出现或多次出现且未给 `replaceAll` | ADR-0257 §1 |
| `disk_full` | 写超工作区 5 GB | ADR-0255 §7 |
| `artifact_rejected` | 导出超大小或类型不在清单 | ADR-0257 §8 |

外加公共码 `invalid_input` / `internal`。`environment: { rebuilt: true, reason: "snapshot_expired" | "image_changed" | "reset" }` 只在本次调用触发重建时出现。

### 3.5 产物与上传

- 导出：复制到 R2、挂当前 Run 助手消息；单文件 ≤ 25 MB、每 Run ≤ 10 个。类型：png / jpg / webp / gif 内联预览（svg 栅格化为 png）；csv / json / md / txt / pdf / xlsx 只下载；html 只下载、永不在 App 内渲染。
- 上传不是工具：composer 附文件 → `/workspace/uploads/<文件名>`（重名追加序号）→ 用户消息带一行「已上传到 `<path>`」。机器待机时先暂存 R2，下次 `computer__*` 调用唤醒时先落盘再执行。大小上限同产物。上传入口提示：「上传的文件会被 bot 读取，并可能出现在对话里，不要上传私钥或密码。」
- 账户上下文：容器启动参数注入 `SIGLA_NETWORK` 与 `SIGLA_ACCOUNT_ADDRESSES`，脚本经白名单直读 HL `POST /info`；不让模型先读 venue tool 再抄进文件。
- 连接数据：脚本经**连接代理**（预装 `sigla connectors` CLI / 模块，每次 exec 注入非凭据的 `SIGLA_EXEC_ID`）只读调用本 bot 已授予的 connector tool，凭据不进容器；不开放自加 MCP、Google 类与计量 connector；每次 exec ≤ 100 次；上下文含不可训练内容时往电脑写入的调用回 `restricted_content`（[ADR-0300](../adr/0300-execution-targets-and-connectors-readonly-proxy-no-local-mcp.md)）。

### 3.6 浏览器 / GUI（③ / ⑤，只留命名空间）

`computer__browser_*`（倾向 `snapshot` 回 a11y 树 + `ref`、`act` 按 `ref` 操作、`screenshot`；对外动作 `computer_effect` 走审批）· `computer__gui_*`。清单与 schema 归各阶段的设计票。已定约束：交回后 bot 必须重新抓快照，接管前的坐标与 `ref` 作废；窄屏下被卸载的组件里未提交状态可能丢（[手机接管画幅实测](https://linear.app/forsigner/issue/SIGLA-2179)）。

## 4. 安全边界

决策：[云电脑的安全边界](https://linear.app/forsigner/issue/SIGLA-2161)（[ADR-0256](../adr/0256-bot-computer-security-boundary-egress-allowlist-and-taint.md)）。

### 4.1 终端 / 文件（①）

- **出网默认拒绝**，白名单按 (host, path, method)，存 KV `BOT_CONFIG.computer`、平台维护：包仓库（npm / PyPI 含 `files.pythonhosted.org` / GitHub raw & codeload / Debian apt，GET / HEAD）· venue 只读（HL `POST /info`；Polymarket gamma / data / CLOB 只读 GET）· 公开行情（CoinGecko / DefiLlama / Binance / OKX / Bybit / Coinbase 公开接口，GET / HEAD）。白名单外 403 + 说明正文。除登记的 (host, path, POST) 外一切写方法拒。读 KV 失败 fail-closed。
- **拒绝清单优先于白名单**：Sigla 自家 API、公共链 RPC、各 venue 写端点（HL `/exchange`、Polymarket 下单 / 撤单…）。
- **输出一律 untrusted**：每个 `computer__*` 结果 nonce 包裹、Run 打 `readUntrusted`；不按是否出网细分。
- **无密钥不变量机器化**：容器启动参数只由 `contexts/bot` 一个构建函数产出，键名限类型化白名单（第一版 = `SIGLA_NETWORK`、`SIGLA_ACCOUNT_ADDRESSES`）；单测断言实际键 ⊆ 白名单、不含任何 Worker secret binding 名。出网层零凭据注入。文件进容器只有 `computer__*` 写入与用户上传两条路。
- **滥用**：出网 Worker 按 (所有者, host) 令牌桶，HL `/info` 单所有者预算远低于 1200 weight / 分钟（数值进 KV）；全平台 kill switch = `computerCircuit`；**云电脑封禁**按所有者，经 admin 端点写 `BotComputer` 存储，生效即销毁实例。
- 运营元数据里出网被拒只记 host，不记 path / query（§6）。

### 4.2 浏览器（③）

- 单独一份出网配置：开放网页 GET 放行；整域拒绝 Sigla 自家、venue 写端点、托管型金融站（CEX / 券商 / 银行 / 钱包类 web app，KV 维护，尽力而为）。
- 对外可见副作用（发帖 / 发消息 / 提交表单 / 上传 / 购买）由 bot 产出 `computer_effect` 意图，进写管线人审，卡上写站点 + 动作。**登录只由用户在接管中完成**，bot 永不输入密码或验证码。
- storageState：每所有者一把 DEK（Worker secret KEK 包裹）加密存 R2，模型与 tool 输出读不到原文；重置 / 硬删一并删；设置里可按站点「忘记登录」。
- **接管令牌**：apps/bot 校验用户会话后签一次性 ticket（绑定所有者 + 当前实例，60 s 内兑换一次）；客户端经 URL 参数兑换为 `computer.sigla.pro` 上的 `HttpOnly; Secure; SameSite=Strict` cookie；交回或空闲 15 min 结束。三端都可接管。用户接管期间亲手输入的内容不算污染。
- **CSP**：App web 的 `frame-src` 加接管 origin（`apps/web/scripts/content-security-policy.mjs`）；接管页 `frame-ancestors` 只放行 App origin。
- 「同一时刻只有一人接管」由 `BotComputer` 会话控制保证，不依赖 VNC `-shared`。

## 5. 计费、配额

决策：[云电脑的成本、配额与计费](https://linear.app/forsigner/issue/SIGLA-2162)（[ADR-0255](../adr/0255-bot-computer-metering-into-platform-allowance.md)，修订 ADR-0239）。

- **一个池子**：「模型额度」更名**平台额度**；托管所有者模型 + 云电脑都扣，BYOK 只云电脑扣（BYOK 所有者也按档位拿每日桶）。
- **计量**：实例运行秒（启动请求发出 → 停机完成，含空闲尾巴与 snapshot 保存）× `standard-1` 最坏单价（内存 + 磁盘预留 + CPU 按 100%，≈ $0.074 / h）；单价常量在 `contexts/bot` domain，全程 BigNumber。按所有者计、不拆 Run。
- **结算**：`BotComputer` 每条命令结束时与入待机时，经 RPC 把自上次结算以来的运行秒报给 `BotOwner`，带区间 id 作幂等键；区间同时带在用 Run 的来源集合（§8）。
- **调用前查**：平台额度可用 > 0，否则 `computer_allowance_exhausted`；允许透支一条命令（≤ 最长命令时长 + 待机尾巴）。托管所有者模型调用照 ADR-0239 §4 停 Run；BYOK Run 继续、只是云电脑不可用。
- **不设第二层时长上限**；命令超时缺省 2 min、上限 10 min。
- **规格统一 `standard-1`**，不作权益。工作区 5 GB。
- **云电脑熔断**：每次结算写指标 `computer_spend`；cron 每 5 min 聚合当日（UTC）总花费，达 KV `computer.dailyBudgetUsd` 写 `computerCircuit`；每次 `computer__*` 调用前现读（≤ 60 s 生效，读失败 / 形状错 fail-closed，缺键放行）；对所有所有者不起新机、回 `computer_unavailable`（已在跑的命令跑完），托管聊天不受影响。
- **billing 改动**：迁移 `bot.model_allowance_daily` → `bot.platform_allowance_daily`（值不变）；新增 flag `bot.computer`（`free` = 1）；`allowance_grants` 语义不变；云电脑用量不进 BILLING_DB。代码 `modelAllowance*` 系列随实现票改名。
- **对外**：同一张「Usage 已用尽 · N 点重置 · 升级」卡，按「云电脑 / 回答」两种场景各一句文案，不显示美元；用量页另显示「今日云电脑运行 N 分钟」。BYOK 下也要能出这张卡。

## 6. 留痕、审计与保留期

决策：[云电脑的留痕、审计与保留期](https://linear.app/forsigner/issue/SIGLA-2182)（[ADR-0258](../adr/0258-bot-computer-trail-audit-and-retention.md)，补 ADR-0218 §8）。

- **线程即留痕**：tool part（输入、截断后输出、退出码、耗时、Run）就是记录；不建 `computer_events` 表，不存全量 / 哈希 / fs diff。浏览器时间轴回放也从 tool part 推出。
- **审计**：`computer_local` 不写 `AuditEvent`；`computer_effect` 按管线自然写；新增所有者级 stage `computer_reset`（记触发 client）与 `computer_banned`（记方向与理由码），`bot_id` 为空，Bot 活动视图要能渲染。
- **运营只看元数据**：调用次数、耗时、退出码、错误码、出网被拒 host、出网字节数、实例运行秒；字段白名单 + 测试断言不带命令文本与输出。运营读不到内容。
- **不做输出脱敏**（四类密钥按构造进不来；通用正则误伤交易哈希）。
- **容量**：`BotOwner` DO 存储告警线缺省 2 GB（KV），只告警不拦截。
- **浏览器（③）**：截图存 R2、tool part 放引用，保留 30 天后删对象并标「截图已过期」；接管期间不录屏、不留痕，线程只记「接管开始 / 交回」。

删除联动总表见 ADR-0258 §8。

## 7. 交易意图回传

决策：[云电脑产出交易意图的回传路径](https://linear.app/forsigner/issue/SIGLA-2183)（[ADR-0260](../adr/0260-bot-computer-write-intent-return-model-mediated.md)）。

- **只经模型**：脚本打印或写文件 → 模型读 `computer__*` 结果 → 调 venue 写 tool → `WriteIntent` → 六段管线。无工作区直通写服务的通道；云电脑里不提供任何下单库或 CLI。`exec` description 写明「云电脑里不能下单，算出的单子交回对话」。
- **无新闸**：用过云电脑的 Run 已是污染 Run，写意图恒 `needs_approval`。
- **来源标注**：写服务按「本 Run 调用过 `computer__*`」由服务端记 `executionTargets: ("computer" | "desktop")[]`（ADR-0261 §9 取代原 `computerInvolved`；不进 `intentHash`）；审批卡加一行「本次对话用过云电脑，参数可能来自脚本输出，请逐项核对」；意图创建 `AuditEvent` 带同一字段。
- **`hl__place_orders`**（云电脑与普通聊天都可用，`exposure: deferred`）：2–10 笔（KV 可调）、同 network 同账户同 `marketType`、不带 tp / sl（混合 perp + spot HL 整批拒，SIGLA-2194）。整批一个意图、一张表格审批卡（逐笔 + 合计 notional），整批批准 / 拒绝；闸逐笔判、取最严，当日累计按合计，action 预算按笔数；执行一个 HL `order` action（grouping `na`），cloid = `approvalId` + 序号派生，执行账本每笔一行，回执逐笔并写明「可能部分成功」。签名活路径须 testnet QA（web / mobile 各自验）。
- **分析脚本 ≠ 策略脚本**：互不引用；迁移 = 模型用 `strategy__*` 重写成 DSL，照常过回测与实盘门槛。

## 8. Routine

决策：[Routine 使用云电脑的开放条件](https://linear.app/forsigner/issue/SIGLA-2184)（[ADR-0259](../adr/0259-bot-computer-for-routines.md)）。阶段 ② / ④。

- Routine 新字段「允许使用云电脑」，默认关，写在创建 / 修改确认卡上；模型提 Routine 可带上它；官方模板都不开；无全局总开关。
- 与「允许自动下单」可同开：用了云电脑的那次触发下单转审批并推送，确认卡加一句说明。
- **检查永远不碰云电脑**；「定时跑我的脚本、命中才叫 bot」归策略脚本。
- Routine Run 缺省 `cwd` = `/workspace/<botId>/routines/<routineId>/`；并发 Routine ≤ 2（§2）。
- 只做同步命令；跨触发的进度靠 Routine 自己目录下的文件。
- **花费归类**：结算区间内有任何 `user` 来源 Run → 算聊天；只有 `routine` → 算 Routine；Routine 尾巴算 Routine。Routine 来源调用前另查「Routine 日内上限（缺省 50%）未到」，否则 `computer_allowance_exhausted`。
- 浏览器（④）：可浏览、读取；要登录或登录态失效即回结构化错误（码名由浏览器工具面定），同一次触发不重试。
- 展示与聊天完全一样，不另做 Routine 面板。

## 9. 三端 UI 结构

决策：[原型：三端实时画面与接管体验](https://linear.app/forsigner/issue/SIGLA-2163)（[原型](https://claude.ai/artifact/2LZwT8tjJowyrZ8HQwy4PT)，分支 `prototype/sigla-2163-computer-viewer`）、[手机接管画幅实测](https://linear.app/forsigner/issue/SIGLA-2179)、[接管页同站子域内嵌实测](https://linear.app/forsigner/issue/SIGLA-2180)。

本节定**结构与行为**；视觉稿须在 Sigla Design canvas 定稿（交大佬 design-edit，ADR-0190 / 0194），实现票钉住 artboard 后照稿。web 走 `@sigla/uikit` / `@sigla/widgets`，mobile 走 `apps/mobile/src/ui`。

### 9.1 线程内联卡（① 唯一 UI 面）

bot 消息里的一张卡，三端结构一致（含交易页侧栏 Bot tab 的单列宽）：

- **终端卡**：命令行（`$ <command>`，过长省略）+ 实时尾部输出（等宽、固定 8 行、贴底自动滚动；SIGLA-2197，经线程 WS 的 `sigla_computer_output` 旁路帧）+ 状态（运行中耗时走字 / 退出码 / 超时 / 中断）+ 耗时 + **Stop**（取消所在 Run，即杀进程，ADR-0254 §5）。结束后折叠为一行摘要，可展开看截断后的输出（截断说明按行：「showing X of Y lines」）。
- **文件卡**：`write_file` / `edit_file` 渲染为路径 + diff（结构化入参，ADR-0257 §1）；`read_file` 只显示路径与行范围。
- **产物卡**（`computer.artifact`）：图片内联预览；其他类型显示文件名 / 大小 / 下载按钮；html 只下载。
- **状态行**：待机只显示一行灰字，不当错误；启动中只在冷启动 > ~2 s 时出文案（待机恢复 < 1 s 不闪）；`environment.rebuilt` 时显示「环境已重建，文件仍在」一行。
- **错误对外三种**：Computer unavailable（熔断 / 容量 / 封禁合并，`computer_busy` 也归这里并标「稍后重试」）· Usage limit（§5 那张卡）· 意外停机说明（回到上次待机现场）。
- **composer 上传**：附件按钮 → 上传进工作区；带 §3.5 的提示文案。
- 卡片 kind 登记进 `CARD_KINDS`，解码器在 `contexts/bot` `.` 门，壳维护 `kind → 组件`。

### 9.2 查看器（③ 起）

- 一个组件、两种位置：宽屏（bot 独立页）点 ⤢ 停靠右侧；交易页侧栏与手机用全屏 sheet。不常驻。
- Terminal / Browser / Files 三个 tab；底部时间轴回放（从 tool part 推出，§6）+「Live」回到实时。
- 审批卡**恒在线程里**，不进查看器；查看器只高亮产生该意图的那一帧。

### 9.3 接管控制条（③）

- Watching →「Take control」→ 接管中 →「交回」；接管在查看器内完成，不开新标签 / 独立窗口。
- 承载：web = iframe（同站子域）；desktop = 主进程 `WebContentsView` 叠放在查看器区域，渲染层经 preload 同步位置与尺寸（`app://` 内 iframe 判为跨站，不可用）；mobile = 原生 WebView 顶层加载接管 URL。
- 画幅：web / desktop 保持远端 1280×800；**仅手机接管**时远端窗口切 430×932，交回切回 1280×800（切尺寸不重载页面）。
- **显式「键盘」按钮**（iOS 点画面不弹软键盘）。**文字输入**：控制条带原生输入框，用户整段输入后发送，经 `BotComputer` 控制通道注入远端（X11 `xdotool type`；浏览器场景可用 CDP `Input.insertText`），以支持中文输入法组字；按键级 VNC 输入保留给快捷键与特殊键。
- 空闲 15 min 自动结束接管；交回后线程追加「交回」一条，bot 重新抓快照。

### 9.4 云电脑审批卡

- 复用写管线审批卡（`Approval` 驱动，按意图结构渲染）。增加：
  - 来源提示行「本次对话用过云电脑，参数可能来自脚本输出，请逐项核对」（`executionTargets`，与 untrusted 来源域名一行并列）；
  - `hl__place_orders` 的表格形态（逐笔 + 合计 notional，整批批准 / 拒绝，回执逐笔）；
  - ③ 的 `computer_effect` 卡：站点 + 动作，查看器联动高亮对应帧。

### 9.5 设置与用量

- Bot 设置「云电脑」区：状态（运行中 / 待机 / 无）、**重置云电脑**（二次确认，文案说明产物保留）、③ 起按站点「忘记登录」。
- 删除 bot 确认文案加「云电脑里的文件不受影响，如需清除请重置云电脑」。
- 用量页加「今日云电脑运行 N 分钟」。
- Bot 活动视图渲染 `computer_reset` / `computer_banned`。

### 9.6 需落 canvas 的稿（交大佬）

终端内联卡（运行中 / 完成折叠 / 错误三态）· 文件 diff 卡 · 产物卡 · 状态行（待机 / 启动中 / 已重建）· composer 上传 · 设置「云电脑」区 · Usage 卡云电脑文案 · 审批卡来源行与批量表格（① 即需要）；查看器两种位置、接管控制条（含键盘按钮与原生输入框）、`computer_effect` 审批卡（③）。

## 10. 配置键（KV `BOT_CONFIG.computer`）

代码缺省 + KV 覆盖，校验不过 fail-closed 用缺省。

| 键（语义） | 缺省 | 出处 |
|---|---|---|
| 规格 | `standard-1` | ADR-0255 §5 |
| 空闲入待机阈值 | 5 min | ADR-0254 §3 |
| 命令超时缺省 / 上限 | 120 s / 600 s | ADR-0255 §4 |
| 启动上限 | 60 s | ADR-0257 §7 |
| 输出截断上限 | 16,000 字符 | ADR-0257 §4 |
| 工作区上限 | 5 GB | ADR-0255 §7 |
| 产物单文件 / 每 Run | 25 MB / 10 | ADR-0257 §8 |
| 并发总数 `maxConcurrent` / Routine | 4 / 2 | ADR-0259 §6 || 出网白名单 / 拒绝清单 | §4.1 | ADR-0256 §1–§3 |
| 出网令牌桶（按所有者, host） | 实现票定 | ADR-0256 §7 |
| 日预算 `dailyBudgetUsd` | `"30"`（运营可调，`"0"` = 只关云电脑） | ADR-0255 §8 |
| `BotOwner` DO 存储告警线 `ownerStorageWarnMb` | 2 GB | ADR-0258 §6 |
| `hl__place_orders` 笔数上限 `placeOrdersMax` | 10（可调 2–20；下限 2 固定） | ADR-0260 §3 |

熔断状态 `computerCircuit` 是 KV 顶层运营键，不在此对象里。

## 11. 实现期待验（不阻塞设计，阻塞对应切片）

| 项 | 阻塞 | 来源 |
|---|---|---|
| DirectoryBackup → R2 往返耗时与大小上限 | ① 首个 spike | ADR-0254 Consequences |
| snapshot 价格、是否计入 50 GB 镜像上限（找 CF 支持） | 规模化前 | [SIGLA-2173](https://linear.app/forsigner/issue/SIGLA-2173) |
| CF 并发提额、6 h 上限下中断频率、`agents/harness/container` 可否作底座 | 规模化前 | map fog |
| 云端 Chromium 内 SSO（Google 登录报 `Input2SSO: Unsupported provider`）、登录态在数据中心 IP 的天级有效期 | ③ | [SIGLA-2174](https://linear.app/forsigner/issue/SIGLA-2174) |
| RN `react-native-webview` / Android WebView 接管、iPhone 真机手感、原生输入框注入中文 | ③ | [SIGLA-2179](https://linear.app/forsigner/issue/SIGLA-2179)、[SIGLA-2180](https://linear.app/forsigner/issue/SIGLA-2180) |
| X11 窗口改尺寸（xrandr / 窗口管理器）与 Playwright 视口实测是否一致 | ③ | SIGLA-2179 |

## 12. 曳光弹切片建议（首刀 ①）

供 `/to-tickets` 拆票；每片端到端可演示。

1. **单机 exec 曳光弹**：`BotComputer` DO + 容器配置 + migration；`computer__exec` 同步跑、截断、nonce 包裹、Run 污染；懒创建；权益 `bot.computer` 门；web 终端内联卡（最简）。出网先全拒。
2. **出网 Worker**：白名单 / 拒绝清单 / 令牌桶 / KV 读取 fail-closed；启动参数构建器 + 无密钥单测；`SIGLA_NETWORK` / `SIGLA_ACCOUNT_ADDRESSES`。
3. **待机与恢复**：5 min 空闲 → snapshot + R2 备份（先做 DirectoryBackup spike）；唤醒恢复顺序；`environment.rebuilt`；snapshot 旧 tag 清理；`computer_interrupted`。
4. **文件工具 + 日志**：`read_file` / `write_file` / `edit_file`；完整日志与轮转；`disk_full`；文件 diff 卡。
5. **计费**：平台额度改名（billing 迁移 + 代码改名）；运行秒结算 + 幂等；调用前查额度；Usage 卡云电脑文案；用量页分钟数；`computer_spend` 指标 + `computerCircuit` 熔断。
6. **产物与上传**：`export_artifact` + R2 + 产物卡；composer 上传（含待机暂存）。
7. **生命周期边缘**：并发上限 `computer_busy`；Run 取消杀进程（Stop）；重置云电脑（设置 + `computer_reset` 审计）；硬删 `destroy()`；云电脑封禁 admin 端点 + `computer_banned`；运营元数据白名单。
8. **意图回传**：`executionTargets` 来源行；`hl__place_orders`（批量闸、表格卡、逐笔回执，testnet QA）。
9. **mobile 壳**：内联卡 / 产物卡 / 上传 / 设置，对齐 web。

之后：② Routine 终端（ADR-0259 §1、§5–§8）→ ③ 持久浏览器（另开设计票定 `computer__browser_*` 清单与 schema）→ ④ → ⑤。
