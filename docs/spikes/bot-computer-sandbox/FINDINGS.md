# Cloudflare Sandbox 关键未知项实测（SIGLA-2158）

- 日期：2026-11-08（UTC 约 12:55 – 14:45）。DO 放置在 NRT，出网 colo 为 KIX。只跑了这一个时段、这一个地区。
- 父 map：SIGLA-2154「Bot 云电脑（Computer）系统设计」。清单出自「调研：Cloudflare 云电脑能力摸底」（SIGLA-2157，分支 `research/bot-computer-cloudflare` 的 `docs/research/bot-computer/cloudflare-capabilities.md`「待 spike 清单」）。
- 范围（大佬裁定）：只测挡住「云电脑的归属与生命周期」「云电脑第一版能力范围」两张决策票的 5 项，即清单 ①②③④⑧。GUI 两路线、Browser Run 登录态、反爬、Live View 嵌入、并发提额、`agents/harness/container` 不在本轮。
- 环境：账户 Sigla；临时 Worker `sigla-spike-computer`（已删，见文末）；wrangler 4.148.0（与 `apps/bot` 相同）；compat date `2026-07-20`（与 `apps/bot` 相同）；`scheduling_policy: "durable_object"`。
- 镜像：`cloudflare/debian-trixie`（官方托管）；`browser` = `debian:trixie-slim` + Chromium + CJK 字体 + git/python/node，1.23 GB；`desktop` = `browser` + Xvfb/fluxbox/x11vnc/noVNC，1.39 GB。
- spike 代码按票面不进主干；证据在 `results/`，已检查不含 token / secret。

## 结论

| # | 问题 | 结论 |
| --- | --- | --- |
| ① | 现有所有者 DO 类能直接挂容器吗 | **能，不需要 DO migration**。v1 只有 DO 并写入数据，v2 给同一个类加 `containers` 后数据还在、`ctx.container` 可用。compat `2026-07-20` 不挡；wrangler 4.148.0 支持。本地 `wrangler dev` 全部能跑 |
| ② | 冷启动多久 | **双峰**：宿主机已缓存镜像时首个 `exec` 在 0.1–0.6 s 内成功；没缓存时要拉镜像，1.2–1.4 GB 镜像需 7–35 s。Chromium 本身在 `standard-1` 上还要 2.7–6.2 s 才能起来 |
| ③ | Snapshot 多快、多大、多贵 | **只存增量**（35 KB 起），空闲时保存 3.4–4 s；1/5/10 GB 增量分别 14/31/53 s。restore 后 0.5–0.9 s 就能 exec，数据**懒加载**，全读一遍约 550 MB/s。数据校验一致。**官方价目仍未列 snapshot 价格**；snapshot 存在账户镜像仓库里，能删；仓库超过 50 GB 后推送 / snapshot / 部署都照常成功，是否计入上限无法观测（见 §6） |
| ④ | 长任务能保活多久 | **alarm 每分钟续命有效**：57 分钟零断档，期间重新部署、DO 被逐出都没打断容器。不续命的对照组在超时后停机，容器内进程不算活动。6 h 上限和平台中断频率要跑几天才测得出，本轮未测 |
| ⑧ | 出网白名单 + 凭据注入可行吗 | **可行**。`enableInternet:false` + `interceptOutboundHttps("*")` + `interceptAllOutboundHttp()` 共占 4 个条目，白名单逻辑放在 Worker 里，128 条上限不成问题。npm / pip / git(https) / apt(http) 都能用，非白名单返回 403，注入的 header 到达上游而容器内看不到 secret。**坑：CA 证书在注册拦截时才出现，entrypoint 里装不到** |

## 1. 所有者 DO 直接挂容器（清单 ①）

步骤：

1. 部署 v1：`SpikeOwner` 只是 SQLite DO（`new_sqlite_classes`），没有 `containers`。向 `owner-a`、`owner-b` 写入 `seed`（`results/01-v1-seed.txt`，`hasContainer:false`）。
2. 部署 v2：`migrations` 不变，只追加 `containers: [{ class_name: "SpikeOwner", scheduling_policy: "durable_object", images: {...} }]`。部署成功（`results/02-v2-deploy.log`）。
3. 读 `owner-a/b`：`seed` 原样还在，`hasContainer:true`，`images: ["browser","desktop"]`（`results/03-v2-state.txt`）。

其他发现：

- compat date `2026-07-20` 下 `ctx.container`、snapshot、intercept 全部可用，不必为了容器把 `apps/bot` 的 compat date 推过 `2026-10-01`。唯一差异是文档写的 `monitor()` 防驱逐行为（本轮没用 `monitor()`，未测）。
- 运行中重新部署 Worker（13:37）不影响已运行的容器，见 §4。
- 本地 `wrangler dev`（Docker Desktop，arm64 Mac）：托管镜像 `cloudflare/debian-trixie` 首次拉取 22 s，具名镜像、`snapshotContainer()`（本地模拟，32 ms）、`interceptOutboundHttps` 都能跑。本地会额外拉一个 `cloudflare/proxy-everything` 容器做出网代理。
- 🔴 **wrangler 部署容器的鉴权坑**：wrangler 用 `CLOUDFLARE_API_TOKEN` 时，仍会按本地 `~/Library/Preferences/.wrangler/config/default.toml` 里旧 OAuth 的 scope 列表做本地校验，报 `You need 'containers:write'`，即使 token 本身有这个权限。解法：给 wrangler 一个空的 `XDG_CONFIG_HOME`，或重新 `wrangler login`。CI 用 API token 时要确认 token 带 Containers 写权限。
- 首次部署推 1.2–1.4 GB 镜像用了 505 s（本机上传带宽所限），镜像不变的重新部署 17 s。
- vitest-pool-workers 下的行为：**未测**（本检出没装该包）。留给实现票，最坏情况是容器路径只走 `wrangler dev` 集成测试。

## 2. 冷启动（清单 ②）

方法：每次先 `destroy()`，再 `start()`，然后 `exec(["sh","-c","cat /proc/uptime"])`，以它成功的时刻作为就绪。`exec()` 会等待正在启动的容器（[文档](https://developers.cloudflare.com/containers/api/durable-object-container/#exec)），所以这就是「能跑第一条命令」的耗时。时间在 DO 内计量。每格 8 次，「同名」= 同一个 DO 反复启停，「新名」= 每次换一个 DO 名（`results/04-coldstart-*.json`）。

| 镜像 / 规格 | 同名 p50 | 同名 max | 新名 p50 | 新名 max |
| --- | --- | --- | --- | --- |
| `debian-trixie` / standard-1 | 126 ms | 196 ms | 174 ms | 250 ms |
| `browser` 1.23 GB / standard-1 | 250 ms | 409 ms | 228 ms | **23.9 s** |
| `desktop` 1.39 GB / standard-2 | 339 ms | **34.7 s** | 440 ms | **31.2 s** |

- 慢样本都是「宿主机没有这个镜像」：首次在某台宿主机上启动时要拉镜像，1.2–1.4 GB 需要 7–35 s（单测第一次 `browser` 也是 20.5 s）。镜像在宿主机上缓存后都在 0.6 s 以内。DO 名字对结果没有影响，决定因素是落到哪台宿主机。
- `/proc/uptime` 常见几千秒，说明容器落在**预热的 VM** 上，start 本身几乎不花时间。
- Chromium headless 在 `standard-1`（0.5 vCPU）上 `--dump-dom about:blank` 需要 2.7 / 5.7 / 6.2 s（`results/05-chromium-launch.txt`）。容器能跑命令 ≠ 浏览器能用，浏览器类能力的「就绪」要另外加几秒，或者用更大规格。
- 设计含义：镜像越小，冷启动的长尾越短；冷启动长尾由镜像大小决定，没法靠 DO 设计消除。可以考虑把重的组件（Chromium、桌面）拆成单独的具名镜像，按能力选择。

## 3. Snapshot（清单 ③）

方法：`standard-4`，写入 N GB 随机数据（不可压缩）并记录 sha256 → `snapshotContainer()` → `destroy` → `start({containerSnapshot})` → 校验 sha256（`results/06-snapshot.txt`、`results/07-snapshot-small.txt`）。

| 增量数据 | snapshot `size` | 保存耗时 | restore 到能 exec | 全量读回（sha256） |
| --- | --- | --- | --- | --- |
| 几个小文件 + 空 git 仓库 | 35,556 B | 3.4 / 3.6 / 4.0 s | 0.69 s | — |
| 1 GB | 1.07 GB | 14.3 s | 0.53 s | 3.3 s |
| 5 GB | 5.37 GB | 31.0 s | 0.66 s | 8.5 s |
| 10 GB | 10.74 GB | 52.8 s | 0.69 s | 18.9 s |

- `size` 只计算写在镜像之上的增量，镜像本身不算。
- restore 后不到 1 s 就能跑命令，数据在读取时才拉取（懒加载，约 550 MB/s）。对「打开电脑」的体感，restore 的耗时和数据量基本无关；第一次读大文件时会慢。
- 三个 sha256 全部一致。
- 保存期间容器照常可用（官方说明，见 [Save a sandbox automatically](https://developers.cloudflare.com/sandbox/files/save-a-sandbox-automatically/)）。小增量 3–4 s 的保存时间足以用在「空闲时保存再停机」。
- **价格**：[Containers Pricing](https://developers.cloudflare.com/containers/platform/pricing/) 仍然没有 snapshot 项，[Limits](https://developers.cloudflare.com/containers/platform/limits/) 只写了 20 GB 上限和 30 天 TTL。本轮没有方法测出计费，要在账单出来后看（本轮约 16 GB 的 snapshot 会在 30 天后自动过期，没有删除 API）。成本模型里先当作未知项，用 R2（$0.015/GB·月）作为参考上限。
- 每次保存都是新 snapshot。Worker 侧的 `ctx.container` 没有 list / delete API，DO 必须自己记 snapshot id。
- 🔴 **snapshot 存在账户的镜像仓库里**：清理时 `wrangler containers images list` 列出 6 个 `rootfs-snapshot-<id>` 标签（正好是本轮做的 6 次 snapshot），另有 6 个 `rootfs-set-<id>`，都挂在 `browser` 镜像的仓库下（`results/12-registry-before-cleanup.txt`）。它们**可以用 `wrangler containers images delete` 删掉**，所以旧 snapshot 不一定只能等过期，可以走镜像仓库 API 清理。
- 由此推出一个**待官方确认**的风险：账户的[镜像存储上限是 50 GB](https://developers.cloudflare.com/containers/platform/limits/)。如果 snapshot 计入这 50 GB，那么「每用户一个 snapshot」在几十个用户时就会撞到上限，需要申请提额或改用 DirectoryBackup → R2。文档没有说明，本轮也没去撞上限。后续实测见 §6：超过 50 GB 不拦，是否计入看不到。

## 4. 长任务保活（清单 ④）

方法：两台 `debian-trixie` / lite 容器，`enableInternet:false`，容器内用 `nohup` 起后台循环，每 15 s 往 `/tmp/hb` 追加一行时间戳。`setInactivityTimeout(120_000)`，即 DO 不活跃 2 分钟后停机。期间**不发任何请求**（请求本身算活动，会污染结果），只在最后读一次（`results/09-longrun.txt`、`results/09b-longrun-alarm.txt`）。

| 组 | 做法 | 结果 |
| --- | --- | --- |
| 对照 | 无 alarm | 13:35 启动，13:45 查询时**已停机**。容器里的进程一直在写心跳，仍然挡不住停机，印证[文档](https://developers.cloudflare.com/sandbox/concepts/lifetime/#activity-keeps-an-instance-running)「容器内代码不算活动」 |
| 续命 | DO alarm 每 60 s 触发一次，在 alarm 里重设 `setInactivityTimeout` | 13:35:25 → 14:32:41 **连续 57 分钟**。心跳 230 行，按 15 s 间隔理论值正好 230 行，**零断档**。alarm 触发 57 次 |

- 13:37 中途重新部署了一次 Worker，心跳没有断，说明**部署不打断运行中的容器**，与[文档](https://developers.cloudflare.com/sandbox/concepts/lifetime/#deploys-keep-instances-running)一致。
- 最后读取时 DO 的 constructor 刚刚重新执行（`ctorReapplied` 14:32:45），说明 DO 在两次 alarm 之间被逐出过内存；容器不受影响，constructor 里重设超时的写法有效。
- 结论：**「alarm 每分钟续命 + 短超时」可以保活长任务**，并且 alarm 一停，容器最多在超时时长后自己停机，不会无限挂着计费。
- **没测到的**：6 小时上限下的行为、平台事件（宿主机重启）导致中断的频率，以及中断后从 checkpoint 恢复。这些要跑几天才看得到，本轮不做。设计上按「容器随时可能消失，靠 snapshot checkpoint 恢复」处理（文档已明说[不保证运行时长](https://developers.cloudflare.com/sandbox/concepts/lifetime/#what-stops-an-instance)）。

## 5. 出网白名单 + 凭据注入（清单 ⑧）

配置：`start({ enableInternet: false })`，然后 `interceptOutboundHttps("*", EGRESS)` + `interceptAllOutboundHttp(EGRESS)`（注册耗时 19 ms）。`EGRESS` 是同一个 Worker 的 `WorkerEntrypoint`：按 hostname 白名单放行，白名单外返回 403，对 `httpbin.org` 注入 `x-spike-secret`（`results/08-egress.txt`、`results/08b-egress-trusted.txt`）。

| 探针 | 结果 |
| --- | --- |
| `curl https://httpbin.org/headers` | 200，上游收到 `X-Spike-Secret`；容器内的文件和环境变量里都搜不到该值 |
| `curl https://example.com`（不在白名单） | 403（Worker 返回）；`http://example.com` 同样 403 |
| `curl https://1.1.1.1`（裸 IP） | 失败（与[文档](https://developers.cloudflare.com/containers/api/durable-object-container/#interceptoutboundhttps)一致） |
| TCP 22 到 github.com | 连不上，非 HTTP 出网被完全关掉 |
| `npm i left-pad` | 1.3 s 成功（需要 `NODE_EXTRA_CA_CERTS`） |
| `pip install six`（venv） | 0.8 s 成功（需要 `REQUESTS_CA_BUNDLE`） |
| `git clone --depth 1 https://github.com/...` | 0.7 s 成功 |
| `apt-get update`（http） | 成功，10 MB / 30 s（偏慢） |

- 🔴 **CA 证书的时序坑**：`/etc/cloudflare/certs/cloudflare-containers-ca.crt` 在**注册 HTTPS 拦截时**才写入容器（文件时间等于注册时刻），entrypoint 运行时还不存在。所以「entrypoint 里 `update-ca-certificates`」不起作用，必须在注册拦截之后再执行一次 `exec` 装证书。不装的话，curl / git / npm / pip 全都报自签名证书错误。
- Node 和 pip 不读系统证书库，要分别设置 `NODE_EXTRA_CA_CERTS`、`REQUESTS_CA_BUNDLE`（或 `PIP_CERT`），可以在镜像里预先设好。
- 上游看到的是 Cloudflare 出口，请求头带 `Cf-Worker: <子域>.workers.dev`。站点能识别出这是 Workers 流量，与 Browser Run 的「恒为 bot 标识」是同一类问题。
- 128 条拦截上限：用 `*` 统一拦截后，白名单在 Worker 里按 hostname 判断，条目数恒为 4，规则可以随时在 Worker 侧调整，不用重启容器。
- 「运行中不能删除拦截」不受影响：策略变化放在 Worker 里，不需要改拦截规则。

## 清理

- `wrangler delete --name sigla-spike-computer`：Worker 已删。
- 🔴 **删 Worker 不会连带删容器应用**：删完之后 `wrangler containers list` 里 `sigla-spike-computer-spikeowner` 仍然是 `active`，还有 1 个运行中的实例（出网测试那台没有停）。要另外执行 `wrangler containers delete <id>`，删完列表为空。实现时的下线 / 回滚流程要包含这一步，否则实例会继续计费。
- `wrangler containers images delete` 删掉了 14 个标签（2 个镜像 + 6 个 snapshot + 6 个 rootfs-set），`images list` 里已经没有 spike 相关条目。
- 本地 Docker 镜像已删。
- 部署凭据：用的是 `cf` CLI 的 `default` profile 的 OAuth token（带 `containers.write`），通过隔离的 `XDG_CONFIG_HOME` 交给 wrangler，没有改动本机 wrangler 配置。

## 6. Snapshot 与 50 GB 镜像存储上限（SIGLA-2173）

2026-11-08 补测，证据见 `results/13-snapshot-registry-quota.txt`。方法：`standard-4` 写入 18 GiB 随机数据后做 snapshot，做 3 个，仓库合计约 58 GB。然后推新镜像、再做 snapshot、改镜像后重新部署，看会不会被上限挡住。

| 问题 | 结论 |
| --- | --- |
| 按增量还是全量计 | **按增量**。每个 snapshot 在仓库里只有 1 层 `application/vnd.cloudchamber.btrfs-send-stream.v1`，大小等于 `snapshotContainer()` 返回的 `size`（1,688 B / 19.33 GB），不引用 base 镜像的层。`rootfs-set-*` 和 `rootfs-snapshot-*` 指向同一个 manifest digest，不会重复存储 |
| 超过 50 GB 会被拦吗 | **不会**。仓库合计约 58 GB 时，`wrangler containers push`、`snapshotContainer()`、改镜像后的 `wrangler deploy` 全部成功，没有 quota 相关报错 |
| 是否计入 50 GB | **无法观测**。`/containers/me` 的 limits 里没有 image storage 字段，`images list` 不给大小，dashboard（Containers 概览、应用详情、Billing usage）也没有镜像存储用量。超限不拦，所以无法区分是「不计入」还是「计入但不强制」 |
| 上限能提到多少 | 文档只写「所有上限都是默认值，可以提」，需要找账户团队或 Cloudflare 支持，没写上限是多少 |

- 设计含义：50 GB 目前**不会挡住**「每用户一个 snapshot」，但也不能当作有保证。Cloudflare 随时可能开始强制，且 snapshot 价格至今未公布。设计上要：DO 自己记 snapshot id，旧 snapshot 主动删（`images delete` 两个 tag），按用户增量大小做配额；规模化之前向 Cloudflare 支持确认计入口径和提额上限。
- 删除 snapshot 走镜像仓库 API（`wrangler containers images delete <repo>:rootfs-snapshot-<digest>` 和对应的 `rootfs-set-<digest>`）。仓库 tag 与 snapshot id 的对应关系只在 manifest 注解 `io.cloudflare.cloudchamber.snapshot_id` 里，要读 manifest 才能找到。
- 旁支观察：4 台 `standard-4` 并发写入 18 GiB，约 50 s 后全部停机，实例状态 `inactive`，没有给原因；单台依次写入正常（约 180 MB/s）。原因未查，设计时要留意大量写盘时平台可能停掉实例。
- 清理：Worker、容器应用、14 个镜像 tag 已删，`containers list` 和 `images list` 都为空。
