# 云电脑真容器适配器 staging 冒烟（SIGLA-2192）

- 日期：2026-11-09（UTC 约 11:05 – 11:35）。只跑了这一个时段，DO 放置与 SIGLA-2158 相同（NRT）。
- 父票：SIGLA-2191「云电脑第一版（阶段 ①：终端 / 文件，只给聊天 Run）」。规则以 ADR-0254 ~ 0260 为准，汇总见 [`docs/bot/computer.md`](../../bot/computer.md)。SIGLA-2158（[FINDINGS](../bot-computer-sandbox/FINDINGS.md)）已经证实挂容器、冷启动、snapshot、alarm 续命和出网拦截，本票补首片 `ComputerMachine` 生产实现（包住 `ctx.container`）直接依赖、但还没实测过的项。
- 环境：账户 Sigla；临时 Worker `sigla-spike-computer-adapter`（已删，见 §6）；wrangler 4.148.0、compat date `2026-07-20`，与 `apps/bot` 相同；`scheduling_policy: "durable_object"`；规格 `lite`。
- 镜像：`debian:trixie-slim` + `bash procps ca-certificates curl file nodejs python3 python3-requests util-linux tini`，Dockerfile 里 `ENV NODE_EXTRA_CA_CERTS / REQUESTS_CA_BUNDLE`，用来测「镜像预设」。
- spike 代码按票面不进主干；证据在 `results/`，已脱敏（账户 id、workers.dev 子域；token 没有写进任何文件）。
- API 依据：[Durable Object Container API](https://developers.cloudflare.com/containers/api/durable-object-container/)（下称「容器 API」）。

## 结论

| AC | 结论 |
| --- | --- |
| exec 增量输出 | **能流式拿到**。`exec()` 返回的 `stdout` / `stderr` 是 `ReadableStream`，容器每写一次就到一块，到达延迟约 **38 ms**（含两边时钟偏差），热容器 spawn 5 ms。🔴 **`stderr: "combined"` 在突发输出下会乱序**（400 行里 240–310 处错位），要保证到达顺序就得在 shell 里 `exec 2>&1` 合成一根管道（0 错位） |
| 按 Run 杀进程组 | **能**。exec 起的进程本身就是会话 leader（`pid == pgid == sid`），`p.pid` 就是容器内 pid，`kill -KILL -- -<p.pid>` 能杀掉整棵树，不需要 `setsid`。再按 `SIGLA_RUN_ID` 环境变量扫一遍 `/proc/*/environ`，可以抓到 `setsid -f` 逃逸的进程。🔴 `signal`（AbortSignal）**只杀顶层进程**：子孙进程全部存活，stdout 流一直不结束。🔴 PID 1 不能是 `sleep infinity`，否则僵尸进程收不掉，要用 `tini` |
| 超时杀组后拿已产生输出 | **能**。杀组后 stdout 流随即结束（< 100 ms），已经输出的内容完整；同时 `tee` 进日志文件的内容也一致。不包 `setsid` 时 `exitCode` 为 137 |
| 文件读 / 写 / 判二进制 / 取 size | 写：内容走 **stdin 流**（`cat > "$1"`，路径放 argv），1 MB 12 ms、100 MB 0.5–0.7 s。🔴 **单个 argv / 环境变量上限 128 KiB**（E2BIG），内容不能放进命令行，命令文本走 env 也受这个上限限制。读：`head -c <limit>` 流式读，约 3.7 MB/s，每块 4 KB；`output()` 一次缓冲 100 MB 能成功，1 GB 报 `Memory limit exceeded before EOF`。二进制：前 8 KB 里有没有 NUL 字节可以判对，`file --mime` 会把纯 ASCII 大文件误判成 `SIMH-tape-data`（charset 仍然对）。size：`stat -c %s` |
| CA 证书时序 | `interceptOutboundHttps()` resolve 时证书**已经落盘**（文件 mtime 落在注册的约 20 ms 之内），之后紧接着 exec 安装就行，在 `lite` 上需要 0.9–2.2 s。🔴 **每次 start 证书都不一样**（同一个 DO 重启后 hash 也不同），所以每次 start / restore 之后都要重新安装 |
| `NODE_EXTRA_CA_CERTS` / `REQUESTS_CA_BUNDLE` 镜像预设 | 🔴 **Dockerfile `ENV` 无效**：exec 里只能看到 `PATH` / `HOME`。写进 `/etc/profile.d/*.sh` **有效**（`bash -lc` 会读）。Debian 打包的 `nodejs` / `python3-requests` 读系统证书库，装完证书不设变量也能用；不读系统库的运行时（用 `node --use-bundled-ca` 模拟）不设变量时报 `SELF_SIGNED_CERT_IN_CHAIN`，设了就能用 |
| vitest-pool-workers | 🔴 **比预期更糟**：pool 自带的 wrangler（0.18.8 → 4.114.0；最新 0.23.0 → 4.124.0）不认识 `scheduling_policy: "durable_object"` 和 `images`，配置里**只要有 containers 段，整个 pool 都起不来**。去掉 containers 段后 `ctx.container === undefined`。测试只能走内存替身，并且 containers 段不能进集成测试读的配置 |
| 回滚流程 | 删 Worker → `containers list` 拿 id → `yes \| wrangler containers delete <id>` → 逐个 `wrangler containers images delete <repo>:<tag>`（含 snapshot 标签）→ 两个 list 都确认为空。已经照这个流程清理过一次，见 §6 |

## 1. exec 增量输出

方法：DO 内 `exec(["bash","-lc",script], { stderr })`，读流时记录每块的到达时刻（相对 exec 调用）。脚本每 0.5 s 往 stdout / stderr 各写一行，每行带容器内的毫秒时间戳，最后连续交替写 20 / 200 对行（`results/06-*`、`results/07-stream-order.txt`）。

- 每次 `write` 对应一块到达，不会攒批：0.5 s 节奏的行在 t=10 / 524 / 1027 … ms 到达，和脚本的节奏一致。
- 「到达时刻 − 容器内打印时刻」一直在 37–39 ms（两次运行，24 个样本）。这个数字含 DO 和容器之间的时钟偏差，只能当作上限。
- `stderr: "pipe"` 时两根流分开到达；`"combined"` 时都从 `stdout` 来，但**顺序不可靠**：连续交替写 200 对行，三轮分别有 240 / 244 / 310 个位置错位。容器 API 文档没有承诺 combined 的顺序。
- 在 shell 层 `exec 2>&1` 把 stderr dup 到同一根管道，三轮都是 0 错位。这一种才能满足 `computer.md` §5「stdout / stderr 按到达顺序合并」。
- 和终端一样，程序自己的 stdio 缓冲（管道下 stdout 块缓冲、stderr 不缓冲）仍然会让顺序和交互终端不同，这一点适配器管不了。
- `exitCode` 是 Promise，非零值 resolve 而不是 reject（脚本 `exit 3` 拿到 3），与文档一致。

适配器做法：`exec(["bash","-c", "<包装脚本>"], { stderr: "pipe" })`，包装脚本内 `exec 2>&1`，`stderr` 只留给包装脚本自己出错时用。

## 2. 进程组、取消与超时

方法：命令同时起一个子进程循环、一个孙进程循环，以及一个 `nohup setsid -f` 逃逸的守护进程，然后 `sleep 1000`。2 s 后用不同方式杀，再看 `ps --forest`、流是否结束、日志文件（`results/08-process-group.txt`、`results/09-process-group-pid-tini.txt`）。

| 方式 | 树里的进程 | 逃逸守护进程 | stdout 流 | 说明 |
| --- | --- | --- | --- | --- |
| `exec({ signal })` 后 `abort()` | **全部存活** | 存活 | **5 s 内不结束** | 文档写明只发 SIGKILL 给被启动的那个进程；子孙进程握着管道，流就一直不结束 |
| `setsid -w` 包一层，`kill -KILL -- -<pgid>` | 全杀 | 存活 | 随即结束 | 能用，但 `setsid` 会往输出里多打一行 `did not exit normally` |
| 扫 `/proc/*/environ` 里的 `SIGLA_RUN_ID` 再 kill | 全杀 | 杀掉 | 随即结束 | 只扫一遍有竞态：循环里刚 fork 的 `sleep 0.4` 漏掉了 |
| **`kill -KILL -- -<p.pid>`**（不包 setsid） | 全杀 | 存活 | 随即结束 | `p.pid` 本身就是会话 leader |
| **`kill -KILL -- -<p.pid>` + environ 扫 3 遍** | 全杀 | **杀掉** | 随即结束 | 推荐做法，`ps` 里只剩 PID 1 |

- exec 起的进程在容器里是 `pid == pgid == sid`（`results/09`：`7 7 7 Ss bash -c …`），`ExecProcess.pid` 用的就是容器内的 pid，所以第二次 exec `kill -- -<pid>` 可以直接用这个值。这一点文档没写，是实测结果。
- 环境变量标记：exec 的 `env` 会被子孙进程继承，`setsid` 也不会清掉它，所以 `SIGLA_RUN_ID=<runId>` 可以作为「这个 Run 起的所有进程」的标记。
- 杀组后，流里已经收到的内容和 `tee` 到日志文件的内容一致（各 82 字节），所以超时后能把已产生的输出返回给模型，日志文件也是完整的。
- 🔴 **PID 1**：`CMD ["sleep","infinity"]` 时，被杀的进程全部变成 `<defunct>` 留在进程表里。`start({ entrypoint: ["/usr/bin/tini","--","sleep","infinity"] })` 之后僵尸全部被回收。生产镜像要带 `tini`（或同类 init），并在 `start()` 时指定 entrypoint，也可以写进镜像的 `ENTRYPOINT`。
- 超时：容器 API 没有内置超时（文档原文：「Timeout: none built in. Call kill()」），要由适配器自己计时，再走上面的杀组流程。

## 3. 文件

方法：`results/10-files-write.txt`、`results/11-files-read.txt`。

| 操作 | 做法 | 实测 |
| --- | --- | --- |
| 写 | `exec(["sh","-c",'cat > "$1"',"sh",path], { stdin: "pipe" })`，往 `stdin` 写流 | 1 KB 6–9 ms，1 MB 11–12 ms，10 MB 34–43 ms，100 MB 0.53–0.66 s；1 GB 要 84 s / 233 s（`lite` 磁盘只有 2 GB，见 §5） |
| 读 | `exec(["head","-c",limit,path])`，读 `stdout` 流 | 每块 4 KB；10 MB 3.4 s，100 MB 28–29 s（约 3.7 MB/s） |
| 一次缓冲 | `exec(["cat",path]).output()` | 10 MB 2.2 s，100 MB 25 s；**1 GB 报 `TypeError: Memory limit exceeded before EOF.`** |
| size | `stat -c %s` | 一次 exec，热容器 28 ms 左右 |
| 判二进制 | `head -c 8192 \| tr -d -c '\000' \| wc -c` 数 NUL 字节 | 随机字节文件判为二进制，纯文本为 0 |
| `file -b --mime` | — | 大的纯 `a` 文件被判成 `application/SIMH-tape-data; charset=us-ascii`；charset 仍然可用，但 mime 不能拿来判断二进制 |
| 内容放 argv | `sh -c 'printf %s "$1"' sh <内容>` | 131,071 字节可以，**131,072 报 E2BIG**：「Linux limits each argument and each environment variable (NAME=value) to 128 KiB」 |

设计含义：

- `computer__write_file` / `edit_file` 的内容必须走 stdin，不能拼进命令行。
- 🔴 `computer__exec` 的 `command` 如果用 env 传给包装脚本（本 spike 的做法），也受 128 KiB 上限限制。要么在工具 schema 里给 `command` 设长度上限，要么也改成走 stdin。
- 读文件要按 `limit` 截断后再读，并且用流式读取：一次缓冲在 100 MB 时还能成功，但会占 DO 内存。`computer.md` 里 `read_file` 默认读 2,000 行，按这个量读不会碰到边界。
- 判断二进制用「前 8 KB 有没有 NUL」，mime 只作为展示字段。

## 4. CA 证书与镜像预设

方法：`results/02-boot-ca.json`、`03-ca-env-image.txt`、`04-ca-env-preset.txt`、`12-ca-rotation.txt`。

- 时序：start 之后、注册拦截之前，`/etc/cloudflare/certs/` 不存在；`await interceptOutboundHttps()`（约 20 ms）返回时，证书已经在了，文件 mtime 落在注册期间。所以「注册拦截 → 紧接一次 exec 装证书」可以直接用，不用轮询。装证书（`cp` 到 `/usr/local/share/ca-certificates/` + `update-ca-certificates`）在 `lite` 上需要 0.9–2.2 s。
- 🔴 **证书每次 start 都换**：两个 DO 的证书不同，同一个 DO destroy 后再 start，证书也不同（三个 sha256 都不一样）。从 snapshot restore 出来的系统证书库里装的是旧证书，所以**每次 start / restore 之后都要重新安装**，不能只在首次创建时装。
- 🔴 **Dockerfile `ENV` 不进 exec**：不传 `env` 时只看到 `HOME` / `PATH`，传了 `env` 时只看到传入的变量加 `PATH`。容器 API 文档写的是「not inherited from `start()` except `PATH`」，实测**镜像 ENV 也不继承**。
- **`/etc/profile.d/sigla-ca.sh` 有效**：写入 `export NODE_EXTRA_CA_CERTS=… REQUESTS_CA_BUNDLE=… SSL_CERT_FILE=…` 之后，新的 `bash -lc` exec 都能看到这三个变量。`computer.md` 已经定了 exec 走 `bash -lc`，所以把这个文件放进镜像就能实现「镜像预设」。本轮是在运行时写入验证的，烤进镜像用的是同一个机制。
- 不设变量时：Debian 的 `nodejs` 和 `python3-requests` 读系统证书库，装完证书后 `fetch` / `requests.get` 都返回 200。用 `node --use-bundled-ca` 模拟官方 Node 二进制（不读系统库）时报 `SELF_SIGNED_CERT_IN_CHAIN`，设了 `NODE_EXTRA_CA_CERTS` 之后返回 200。用户在云电脑里自己装的 Node（nvm 之类）、venv 里的 certifi，就属于这种情况。
- `NODE_EXTRA_CA_CERTS` 指向 `/etc/cloudflare/certs/cloudflare-containers-ca.crt`：每次 start 时这个路径都会被写成新证书，变量值不用改。
- 本轮的 venv 没有 pip（镜像里没装 `python3-venv`），所以 pip + certifi 路径没有复测，SIGLA-2158 §5 已经验证过 `REQUESTS_CA_BUNDLE` 对 pip 有效。

## 5. 规格（旁支观察）

`lite` 是 1/16 vCPU、256 MiB 内存、2 GB 磁盘（[Limits](https://developers.cloudflare.com/containers/platform/limits/)）。实测（`results/05-node-fetch-latency.txt`）：

- `node -e 1` 本身要 3.3 s，一次 `fetch` 6–9 s；同一请求用 curl 0.3 s，DNS 1 ms。慢在 CPU，不在网络。
- 1 GB 写入 84–233 s，2 GB 磁盘写满一半后明显变慢。

`computer__exec` 默认超时是 120 s，在 `lite` 上跑 `npm i` / `pip install` 这类 Node / Python 负载很容易超时。规格选择（`lite` 还是 `standard-1`）要大佬结合价目定，本票不下结论。

## 6. vitest-pool-workers

方法：在 `apps/bot` 下建临时目录（已删），复用仓库里装的 `@cloudflare/vitest-pool-workers@0.18.8`，写一个只返回 `ctx.container` 状态的 DO（`results/13-vitest-pool-workers.log`）。

- 配置里**带** `containers`（`durable_object` + `images`）：pool 启动失败，`Expected "containers.scheduling_policy" field to be one of ["regional","moon","default"] but got "durable_object"`。原因是 pool 依赖的 wrangler 版本固定为 4.114.0。npm 上最新的 0.23.0 依赖 wrangler 4.124.0，用 4.124.0 校验同一份配置也是同样的错误。
- 配置里**不带** `containers`：pool 正常运行，DO 里 `ctx.container === undefined`。
- [Vitest integration](https://developers.cloudflare.com/workers/testing/vitest-integration/) 文档没有提到 Containers。

设计含义：

- `apps/bot` 的集成测试读 `wrangler.local.jsonc`，`scripts/dev.mjs` 也读这个文件。🔴 **containers 段不能加进 `wrangler.local.jsonc`**，否则整个 integration project 都起不来。containers 段只放进部署用的 `wrangler.jsonc`；本地 `wrangler dev` 要用真容器的话，另开一份配置（SIGLA-2158 已验证 `wrangler dev` 能跑容器）。
- `BotComputer` DO 里的 `ComputerMachine` 由 binding / 配置选实现：`ctx.container` 存在时用真适配器，测试用一个只在测试配置里出现的 binding（例如 `COMPUTER_MACHINE=memory`）切到内存替身。不要靠「`ctx.container` 是 undefined 就自动降级」，生产环境配置错了会静默变成假机器。
- 真容器路径只能靠 staging 冒烟（本 spike 的做法）或 `wrangler dev` 集成测试来覆盖。

## 7. 回滚与清理

实测命令序列（`results/14-rollback.txt`，凭据同 SIGLA-2158：`cf` CLI `default` profile 的 OAuth token + 空的 `XDG_CONFIG_HOME`）：

```sh
wrangler delete --name <worker> --force
wrangler containers list                       # 删 Worker 后容器应用仍在：active，LIVE INSTANCES 2
yes | wrangler containers delete <container-app-id>   # 没有 --force，要用 yes 管道确认
wrangler containers images list                # 找出 <repo>:<tag>，包括 rootfs-snapshot-* / rootfs-set-*
wrangler containers images delete <repo>:<tag> # 每个 tag 一次；非交互时自动选 yes
wrangler containers list                       # 确认为空
wrangler containers images list                # 确认为空
```

- 命令出处：[Wrangler containers 命令](https://developers.cloudflare.com/workers/wrangler/commands/containers/)。
- 删 Worker 不会带走容器应用，这次又复现了一遍（删完还有 2 个运行中实例）。生产下线 / 回滚 runbook 必须包含 `containers delete` 和删镜像 tag 两步。
- 回滚到旧版本 Worker（不下线）时不用删容器应用；运行中的容器不会被部署打断（SIGLA-2158 §4）。
- 本轮已清理：Worker `sigla-spike-computer-adapter`、容器应用（1 个，2 个实例）、镜像 tag 2 个，`containers list` 和 `images list` 里都没有残留；本地 Docker 镜像、临时测试目录已删。
- 旁支：收尾时调 DO 的 `destroy("spike-done")` 返回 Worker 异常（1101），原因没查，实例由删容器应用一并停掉。首片实现 `destroy` 时要捕获这个异常，并补一个测试。

## 8. 给首片适配器的配方

把上面的结论串成 `ComputerMachine` 生产实现的骨架（以 ADR 和 `computer.md` 为准，这里只列 spike 证实的做法）：

1. **镜像**：带 `tini`（PID 1），`/etc/profile.d/sigla-ca.sh` 里设 `NODE_EXTRA_CA_CERTS` / `REQUESTS_CA_BUNDLE` / `SSL_CERT_FILE`。不要依赖 Dockerfile `ENV`。
2. **start / restore**：`start({ entrypoint: tini…, enableInternet: false })` → `interceptOutboundHttps("*")` + `interceptAllOutboundHttp()` → exec 安装 CA。每次 start / restore 都完整做一遍。
3. **exec**：`exec(["bash","-c", wrapper], { env: { SIGLA_RUN_ID, SIGLA_CMD, PATH }, stderr: "pipe" })`。`wrapper` 里先 `exec 2>&1`，再 `bash -lc "$SIGLA_CMD" | tee <logPath>`。注意 `tee` 管道会吞掉命令的退出码，要加 `set -o pipefail`（本轮没测退出码在 pipefail 下的表现，实现时补一个用例）。读 `stdout` 流做实时转发和截断；`SIGLA_CMD` 不超过 128 KiB。
4. **取消 / 超时**：适配器自己计时 → 第二次 exec 跑 `kill -KILL -- -<p.pid>`，然后按 `SIGLA_RUN_ID` 扫 3 遍 `/proc/*/environ` → 等流结束（实测 < 100 ms）→ 返回已产生的输出。不要用 `exec({ signal })` 取消。
5. **文件**：写入走 stdin 流；读取用 `head -c` 流式读；`stat -c %s` 取 size；用前 8 KB 有没有 NUL 判二进制。
6. **测试**：containers 段只放在部署配置里；内存替身由测试专用 binding 选择；真容器路径靠 staging 冒烟。
