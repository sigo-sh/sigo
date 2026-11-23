# 自建 CI runner（ADR-0308 §7，ADR-0334）

`ci.yml` 的检查类 job 跑在共享 Ubuntu 服务器上的自建 runner：**每个 job 一个全新 Docker 容器**，跑完即删。
部署 / 迁移 / 分支推进 job 不在这里跑（托管 runner，ADR-0308 §6）。本文件只记部署步骤与容量参数，**不含任何 secret**。

- **runner 留在这台共享机**（ADR-0334 §1，取代 ADR-0316 §3 的「迁专用主机」）。每个 runner 容器有 cgroup 硬上限（`--cpus`、
  `--memory` = `--memory-swap`、`--pids-limit`）；并发能不能从 1 提到 2 看下面「余量实测与提并发」的判据与当前结论。
- **发布打包也跑这里**（ADR-0334 §2）：发布管线的 bundle job 在本 runner 上 `pnpm install` + 构建 + `wrangler deploy --dry-run
  --containers-rollout=none` 打产物，经 artifact 交给托管 runner 上传；bundle job 同样不引用任何部署 secret。

## 形态

```
systemd: sigla-ci-runner@<n>.service（模板单元，n = 实例号；Restart=always，开机自启）
  └─ ~/sigla-ci/runner/run-once.sh <n>      容器名 sigla-ci-runner-<n>
       1. 读 runner.env 里的 PAT → 调 GitHub API 换一枚 registration token（1h 过期，只能注册 runner）
       2. docker run --rm ephemeral runner（org 级，标签 self-hosted,linux,sigla）
       3. 接一个 job → 跑完 → runner 自动注销、容器退出并删除 → systemd 1s 后拉起下一轮（失败路径由 run-once.sh 自睡 10s 退避）
```

- 源文件在仓库 `scripts/ci-runner/`（`run-once.sh`、`sigla-ci-runner@.service`），服务器上的是拷贝；改了要重新部署。
- **macOS 宿主**（本机第二 runner）由 launchd 拉起同一份 `run-once.sh`，安装器是 `scripts/ci-runner/macos-install.sh`，见「本机 mac 第二 runner」。
- 并发 = 启用的实例数。现只启用 `@1`；`@2` 的前提见「余量实测与提并发」。
- **PAT 不进容器**：镜像里的 `runner` 用户有免密 sudo，进容器的任何变量 job 都读得到；所以容器只拿短命 registration token。
- 不挂 `/var/run/docker.sock`（挂了等于把宿主机 root 交给 job）。需要 docker 的 job 不适合这台 runner。
- workflow 里跑在 `[self-hosted, linux, sigla]` 上的 job **不得引用任何部署 / 发版 secret**。

## 容量参数

| 项 | 值 | 位置 |
|---|---|---|
| 并发 runner | 1 | 只 `enable` 了 `sigla-ci-runner@1` |
| CPU | 3 核（宿主 4 核） | `run-once.sh` `CPUS` |
| 内存 | 5G，禁 swap（超限即 OOM，便于暴露容量问题） | `run-once.sh` `MEMORY` |
| 进程 / 线程数 | 1024（cgroup `pids.max`，含线程）。依据：2026-11-18 冷跑全量 test 峰值 137、同日真实 CI 9 个 job 峰值 122（2s 采样）；取约 7 倍，2s 采样漏掉的短时线程尖峰也装得下，失控 fork 在吃光宿主之前被拦住（fork 报 EAGAIN） | `run-once.sh` `PIDS` |
| 镜像 | `myoung34/github-runner`（ubuntu-noble），按 digest 钉死；内置 git / python3 / jq / Node 18 | `run-once.sh` `IMAGE` |
| runner 版本 | 2.338.2（`DISABLE_AUTO_UPDATE`，随镜像升级） | — |
| 宿主 | 腾讯云 ap-tokyo，Ubuntu 22.04（内核 5.15），4 核 / 15G + 4G swap / 磁盘余 38G（2026-11-16），cgroup v2；跑着大量其他项目的服务（含生产库） | — |

### 实测：冷跑（SIGLA-2500 曳光弹，2026-11-16，run 43809124290）

`gates` job 全程 4m48s（无任何缓存）：

| 段 | 耗时 |
|---|---|
| 起容器 + Set up job | ~2s（容器在上一轮结束后已预热待命） |
| Checkout + 浅取 main/develop | 12s |
| Setup pnpm + Node | 12s |
| `pnpm install --frozen-lockfile`（冷 store） | 46s |
| 秒级闸 `ci-gates.sh`（时为 `prepush-checks.sh --fast`） | 1m35s |
| `ci-ok-fixtures` | <1s |
| Post Setup Node（首次把 pnpm store 存进 Actions cache） | 2m00s（cache 命中后的运行不再存） |

- 峰值内存 **2.15 GiB / 5 GiB**（docker stats 每 2s 采样，峰值落在秒级闸段），CPU 峰值约 1.4 核 / 3 核。
- `ci-ok`：等下一轮新容器注册排队 38s，执行 6s。
- 每个 job 一个新容器：同一次 run 里 gates / ci-ok / 下一轮待命分别是三个不同的容器 ID。

队列常超 10 分钟或 OOM 时按 ADR-0308 §7 扩容，不在这里调大到挤占宿主其他服务。

## 余量实测与提并发（ADR-0334 §1）

**判据**：两个 runner 实例都按现上限（3 核 / 5G）跑满时，宿主仍给同机生产服务留 ≥ 1 核 / 4G。满足才 `sudo systemctl enable --now sigla-ci-runner@2`，并在这里记一笔运维变更（不需要新 ADR）；不满足维持并发 1。

**2026-11-18 实测**（SIG-100）：runner 暂停，用 runner 同一镜像、同一 `--cpus 3 --memory 5g --memory-swap 5g` 起一次性容器，从宿主 git 镜像检出 develop（`733af7c09`），`turbo run test --concurrency=1 --force`（无远程缓存 = 冷跑），宿主每 2s 采容器 cgroup + `/proc/meminfo` + PSI，另跑 `vmstat 5`。同日另采了一条真实 develop CI（run 44285455103）的 9 个 job。

| 项 | 数据 |
|---|---|
| 冷跑全量 test | 44/44 绿，50m04s；容器 anon 峰值 3054 MiB、`memory.current` 顶到 5120 MiB（页缓存）、pids 峰值 137 |
| 宿主 MemAvailable | runner 空闲 9153 MiB → 冷跑期间最低 6001 MiB（真实 CI test 期间最低 5552 MiB）；swap 已用 ~2.5G 全程不动（si/so 均 0） |
| 宿主 CPU（vmstat 5，615 个点） | us 均 47% / sy 8% / id 均 43%，最低 28%；wa 1.2%；r 最大 13 |
| PSI avg10 峰值 | cpu some 11.8 / memory some 5.6 / io some 23.2（真实 CI test：16.4 / 10.4 / 18.3） |

**结论：不满足，维持并发 1。**

- CPU：一个 runner 跑满时宿主空闲最低 28%（≈ 1.1 核）；第二个实例同样可吃 3 核，两者合计 6 核 > 宿主 4 核，生产服务保不住 1 核。
- 内存：一个 runner 跑满已把 MemAvailable 从 ~9.1G 压到 5.5–6.0G；第二个实例按上限还能再拿 5G（实测 test 进程实占就 3G），剩余落到 1–3G，低于 4G。
- 把每个实例压到 1.5 核 / 2.5G 再开两个也不行：`test` 单包（server）进程实占峰值已 3054 MiB，2.5G 会 OOM。
- 换宿主或同机其他服务缩减后重测，同一套方法（测量脚本思路见 SIG-44 评论）。

## test 按包分片（SIG-100）

test 只在 `nightly.yml` 跑（ADR-0339；`ci.yml` 不跑 test：单 runner 上冷跑 ~50 分钟、排队拖垮每次 push；nightly 红只通知、不挡 testnet 发布，ADR-0340）。`nightly.yml` 的 `test-plan` job 跑 `scripts/ci-test-shards.mjs`，按 `scripts/ci-test-weights.json`（包名 → 冷跑秒数）LPT 装箱出 matrix，`test` 每片 `turbo run test --filter=<包>…`。片数与取舍在脚本 `DEFAULT_SHARDS` 注释；漏包由红绿环 `ci-test-shards-fixtures.mjs`（fixtures job）拦。新包没有权重时按测试文件数估，不会漏，只是可能让两片不均。

**更新权重**（两片实测耗时差得明显时）：取一次冷跑的 turbo run summary（`turbo run test --force --summarize` 产物 `.turbo/runs/*.json`，须在 Linux runner 同上限下跑，本机 macOS 的时长不作数），`node scripts/ci-test-shards.mjs --update <summary.json>` 改写权重文件后提交；回放（HIT）的 task 不计。

## 可用范围：runner group `sigla-ci`

runner 注册在 org 的自定义 runner group **`sigla-ci`**（visibility = selected，只开给 `siglahq/sigla`；`allows_public_repositories=false`），org 里其他仓库的 job 调度不到这台机器。GitHub Free 实测可建自定义组并限定仓库。组名由 `run-once.sh` 的 `RUNNER_GROUP` 指定。

注意：设置组的仓库列表要用「整体替换」接口 `PUT /orgs/siglahq/actions/runner-groups/<id>/repositories`（body `selected_repository_ids`）；逐个添加的 `PUT .../repositories/<repo_id>` 对 fine-grained PAT 返回 403。

## 跨 job 缓存（宿主卷）

全新容器每个 job 都要重下依赖、重拉代码。宿主机 `~/sigla-ci/cache/` 放四份**只缓存下载物**的卷，容器、检出、`node_modules` 仍每 job 全新（2026-11-17 实测东京机到 npm 约 48MB/s、到 GitHub 约 11MB/s；卷省的是每 job 几百 MB 的重复下载，命中后 `Setup` 段约 24s）：

| 卷 | 容器内 | 怎么用上 | 为何安全 |
|---|---|---|---|
| `pnpm-store/`（uid 1001 读写） | `/cache/pnpm-store` | env `npm_config_store_dir` / `pnpm_config_store_dir` | 内容寻址，安装时校验 lockfile integrity |
| `ms-playwright/`（uid 1001 读写） | `/cache/ms-playwright` | env `PLAYWRIGHT_BROWSERS_PATH` | 按版本分目录的浏览器二进制 |
| `toolcache/`（uid 1001 读写） | `/cache/toolcache` | env `RUNNER_TOOL_CACHE` / `AGENT_TOOLSDIRECTORY`（`setup-node` 命中已下载的 Node） | 按版本分目录；只有本仓库的 job 能调度到这台 runner（runner group `sigla-ci`） |
| `git/sigla.git`（宿主 ubuntu 读写，**容器只读**） | `/cache/git/sigla.git` | env `GIT_ALTERNATE_OBJECT_DIRECTORIES` | git 对象按 hash 寻址；`actions/checkout` 的 fetch 发现对象已在 alternates 里就不下载（本机实测浅取 develop 97M → 0B） |

- git 镜像由 `sigla-ci-git-mirror.timer` 每分钟跑 `git-mirror-sync.sh` 增量同步分支。凭据是只读 fine-grained PAT（`sigla-ci-git-mirror-readonly`，只有 sigla 仓库 Contents: Read，366 天到期），只在宿主 `~/sigla-ci/mirror/mirror.env`（600），**不进容器**、不写进 git config。组织关了 deploy key，所以用 PAT。
- 镜像 `gc.auto=0` 且不 prune：repack 会删旧 pack，正在读 alternates 的 job 会找不到对象。磁盘涨到需要清理时，先停 runner 服务再 `git gc`。
- 镜像不存在时 `run-once.sh` 不挂，退回直接从 GitHub 拉，不会失败。
- pnpm 不用硬链接（store 与工作区跨 bind mount 只能复制，约 50s）：硬链接会让 job 改 `node_modules` 里的文件时直接改坏共享 store，不值。
- CI 里不用 `setup-node` 的 `cache: pnpm` 与 Playwright 的 `actions/cache`：宿主卷已覆盖，再走 actions/cache 只多一次几百 MB 上传下载。

## 首次部署

前提：服务器 `ubuntu` 用户在 `docker` 组、有 sudo；一枚 fine-grained PAT，resource owner = `siglahq`，权限只给 **Organization → Self-hosted runners: Read and write**。

```bash
# 1. 目录与脚本（只新增，不碰服务器上已有服务）
mkdir -p ~/sigla-ci/runner && chmod 700 ~/sigla-ci ~/sigla-ci/runner
# 把仓库 scripts/ci-runner/run-once.sh 拷到 ~/sigla-ci/runner/run-once.sh 并 chmod 755
# 把仓库 scripts/ci-runner/sigla-ci-runner@.service 拷到 /etc/systemd/system/（sudo）

# 2. PAT 只落在这个文件（600）。用 stdin 写，别放进命令行 / shell 历史
umask 077; read -rs P; printf 'GH_RUNNER_PAT=%s\n' "$P" > ~/sigla-ci/runner/runner.env; unset P

# 2b. 建 runner group 并只开给 siglahq/sigla（已建过则跳过；见下「可用范围」）
#   POST /orgs/siglahq/actions/runner-groups  {"name":"sigla-ci","visibility":"selected"}
#   PUT  /orgs/siglahq/actions/runner-groups/<id>/repositories  {"selected_repository_ids":[<siglahq/sigla 的 repo id>]}

# 3. 预拉镜像（digest 与 run-once.sh 一致），启动并设开机自启
docker pull myoung34/github-runner@sha256:<run-once.sh 里的 digest>
sudo systemctl daemon-reload
sudo systemctl enable --now sigla-ci-runner@1
```

`runner.env` 里还可覆盖 `CPUS` / `MEMORY` / `PIDS` / `IMAGE` / `LABELS` / `ORG`，默认值见 `run-once.sh`（所有实例共用这一份）。

从旧的单实例单元 `sigla-ci-runner.service` 迁过来（2026-11-18 已做，SIG-100）：先等当前 job 跑完，`sudo systemctl disable --now sigla-ci-runner`，
删 `/etc/systemd/system/sigla-ci-runner.service`，拷新 `run-once.sh` 与模板单元，`daemon-reload` 后 `enable --now sigla-ci-runner@1`。PAT、宿主卷、git 镜像不动。

## 日常运维

```bash
systemctl status 'sigla-ci-runner@*'       # 各实例是否在跑
journalctl -u sigla-ci-runner@1 -f          # 实例 1 的日志（注册 / 接单 / 退出）
docker ps --filter name=sigla-ci-runner-    # 各实例当前这一轮的容器
docker stats sigla-ci-runner-1              # 实时内存 / CPU / PIDS
sudo systemctl restart sigla-ci-runner@1    # 强制换一轮（当前 job 会被打断）
```

在线状态：org Settings → Actions → Runners，或用 PAT 调 `GET /orgs/siglahq/actions/runners`（个人 `gh` token 没有 `admin:org` 读不到）。

- **升级镜像**：`docker pull myoung34/github-runner:ubuntu-noble`，取新 digest 改 `scripts/ci-runner/run-once.sh` 并提交，再拷到服务器；下一轮自动生效。
- **轮换 PAT**：重写 `runner.env`（同上第 2 步），无需重启——下一轮换 token 时读新值。PAT 过期时 run-once.sh 每轮先睡 10s 再退出、service 1s 后重拉，约每 11s 重试一次，journal 里是「换 registration token 失败」。
- **重启保活**：实例已 `enable`（`WantedBy=multi-user.target`，`Requires=docker.service`），服务器重启后随 docker 起来自动注册上线。2026-11-16 只按配置验证（宿主跑着其他生产服务，未实测重启）；实测重启待挑窗口。
- **残留离线 runner**：容器被强杀时 ephemeral runner 来不及注销，org 列表里会留一个 offline 条目；GitHub 会自动清理离线的 ephemeral runner，也可在 Settings 里手删。

## 本机 mac 第二 runner（可选，2026-11-19）

并发 1 是排队的主因：同一台机上一轮 9 个 job 严格串行，2026-11-19 的 run `44475522310` 各 job 执行合计 25m、wall 32m，连推时前面的 run 直接被 `cancel-in-progress` 丢掉（最近 15 个 CI run 有 8 个 cancelled）。
东京机开并发 2 已被实测否掉（「余量实测与提并发」），所以拿一台**已经有的**机器做第二个 runner：谁空谁接单，wall 约减半。

与东京机的唯一区别是宿主：同一个 `run-once.sh`、同一个镜像 digest、同一组标签 `self-hosted,linux,sigla`、同一个 runner group `sigla-ci`。

| 项 | Linux（东京共享机） | macOS（本机） |
|---|---|---|
| 拉起方式 | systemd `sigla-ci-runner@1` | launchd `~/Library/LaunchAgents/com.sigla.ci-runner.<n>.plist`，`KeepAlive` + `caffeinate -s`；**可开多个实例**（`INSTANCES=N`） |
| 缓存挂载 | 宿主目录 bind mount（`~/sigla-ci/cache/`） | Docker VM 内命名卷 `sigla-ci-<缓存>-<n>`（virtiofs 上小文件读写比重新下载还慢，uid 也映射不过来）；卷按实例分隔，避免两个 job 同时装依赖时抢同一个 store |
| swap 上限 | `--memory-swap` = `--memory`（超限即 OOM） | 不传（Docker Desktop 的 VM 不支持 swap 限额），VM 内存即硬上限 |
| git 镜像（alternates） | `sigla-ci-git-mirror.timer` 每分钟同步 | 没有（默认 `GIT_MIRROR` 目录不存在即跳过），checkout 直接向 GitHub 拉 |
| 容量 | 3 核 / 5G / 1024 pids | 按 Docker VM 自动取：每实例 CPU = min(6, VM 核数 ÷ 实例数)，内存 = min(8G, (VM 内存 − 2G) ÷ 实例数)，pids 1024 |
| 容器架构 | amd64（宿主） | 默认跟随宿主 arm64（原生速度）；`runner.env` 里 `PLATFORM=linux/amd64` 走 Rosetta，与东京机同架构 |

**当前生产配置**（2026-11-19）：Docker VM 12 核 / 16G，`INSTANCES=2`，每个实例 4 核 / 5G。加东京那台共 3 个 runner。

| runner 数 | 一轮 CI 的 wall（按 run `44475522310` 的逐 job 时长装箱模拟） |
|---|---|
| 1（只有东京） | 30m22s（实测 32m18s） |
| 2 | 14m36s |
| 3（当前） | ~9m15s |
| 4 | ~7m24s |

再加就没意义了：**lint 单独要 7m36**，3 台之后关键路径就是它。要再快得拆 job（lint 按包分片，同 `scripts/ci-test-shards.mjs` 的思路），不是加实例。

### 一次性部署

前提：Docker Desktop 已装并跑起来。Resources 建议 **≥ 8 核 / ≥ 12G**（脚本按 VM 实际资源取容器上限，VM 越小分到的越少；夜间 test 峰值约 5G 内存）。
PAT 单独建一枚 fine-grained（`sigla-ci-runner-mac`，resource owner = `siglahq`，只给 Organization → Self-hosted runners: Read and write），不要和东京机共用：一台泄漏只吊销一台。

```bash
scripts/ci-runner/macos-install.sh                                   # 1 个实例，交互输入 PAT
INSTANCES=2 CPUS=4 MEMORY=5g scripts/ci-runner/macos-install.sh      # 2 个实例，指定每实例上限
```

脚本做四件事：写 `~/.sigla/ci/runner/runner.env`（600，PAT + `CPUS`/`MEMORY`/`PIDS`/可选 `PLATFORM`）→ 按实例建三个命名卷并 chown 到 uid 1001 → 自检 Docker VM 容量 → 为每个实例生成并 `bootstrap` 一个 launchd 单元。重跑即升级（改实例数、容量、换脚本；**当前 job 会被打断**）：已有 env 会保留 PAT、改写容量；`INSTANCES` 调小时多出来的单元会被卸掉（卷留着）。

### 日常运维

```bash
launchctl print gui/$UID/com.sigla.ci-runner.1 | head -30    # 实例 1 是否在跑 / 上次退出码
tail -f ~/Library/Logs/sigla-ci-runner-1.log                  # 注册 / 接单 / 退出（launchd 的 journal）
docker ps --filter name=sigla-ci-runner- ; docker stats sigla-ci-runner-1 sigla-ci-runner-2
launchctl kickstart -k gui/$UID/com.sigla.ci-runner.1         # 强制换一轮（当前 job 会被打断）
INSTANCES=2 scripts/ci-runner/macos-install.sh                # 改实例数（当前 job 会被打断）
for n in $(seq 1 2); do launchctl bootout gui/$UID/com.sigla.ci-runner.$n; done   # 下线
```

Docker Desktop 没起来时 `run-once.sh` 先等 60s（每 5s 试一次），仍不可用就睡 60s 退出，launchd 按 `ThrottleInterval=10` 重拉——不会狂刷注册 token。

### 限制（接受这几条再上）

- **合盖 / 关机 = 掉线**：这台上的所有实例一起掉，排队中的 job 自动落回东京机；已经在这台跑着的 job 会红，重跑一次即可。`caffeinate -s` 只在插电时挡系统休眠。
- **必须插电常开**：电池模式下系统休眠照样断。实例越多越吃本机 CPU 与内存：N 个实例同时跑 job 时本机剩余核数 = 12 − N × 每实例核数，IDE / dev server / 模拟器会明显变钝。怕影响本地手感就把 `INSTANCES` 降到 1，或把每实例的 `MEMORY` 调小（≥ 5g，`test` 进程实测峰值 3G）。
- 🔒 **secret 边界不变**：这台机上的 job 一样不得引用任何部署 / 发版 secret（ADR-0308 §6 / §7）。`release.yml` 的 deploy 段、`desktop-release.yml` 的签名段继续在托管 runner 上，**不要**为了省分钟把它们挪到这里。
- **只有本仓库的 job 能调度到**（runner group `sigla-ci` 限定 `siglahq/sigla`）。仓库是私有的，fork PR 不触发 `pull_request`；若以后开放外部 PR，这台机（你本机的 keychain / SSH key 就在同一个用户下）应立刻下线。
- **缓存与东京不共享**：mac 的 pnpm store 在 VM 里，首次命中要重新下载一遍（约几百 MB）。turbo 远程缓存照旧共享，缓存键与宿主无关的 task 仍能回放。
- **架构混跑与 turbo 缓存键**：mac 默认 `linux/arm64`，东京是 `amd64`，而 turbo 任务哈希不含架构（见「缓存键（防假绿）」），两边的 task 结果会互相回放。纯 JS 的 lint / check-types / test 结果与架构无关；一旦怀疑「本机绿、amd64 红」这类假绿（原生依赖、平台相关产物），把 `PLATFORM=linux/amd64` 写进 `runner.env` 重跑一轮（Rosetta，CPU 密集 task 慢约三成）再判断。

## turbo 远程缓存（ADR-0308 §3，ADR-0316 §4）

本地、CI、各 worktree 共用一份 turbo 远程缓存：同一个 task 哈希在任何地方跑过一次，别处直接回放日志与退出码。

```
turbo ──HTTPS──▶ Worker sigla-turbo-cache（custom domain turbo-cache.sigla.pro）──R2 binding ARTIFACTS──▶ R2 sigla-turbo-cache
```

| 项 | 值 |
|---|---|
| 服务 | 自写 Worker [`apps/turbo-cache`](../../apps/turbo-cache/AGENTS.md)（SIG-96）：`GET /v8/artifacts/status`、`HEAD` / `GET` / `PUT /v8/artifacts/:hash`（流式读写 R2）、`POST /v8/artifacts/events`（空实现）。零主机，只有一个环境 |
| 存储 | R2 bucket `sigla-turbo-cache`（APAC），生命周期 30 天删除对象、1 天清未完成分片上传。key = `<team>/<hash>`，与 2026-11-18 前东京 ducktors 容器的布局一致 |
| 鉴权 | 两份 Worker secret（逗号分隔、常量时间比较）：`TURBO_WRITE_TOKENS`（CI，可 `HEAD` / `GET` / `PUT`）、`TURBO_READ_TOKENS`（本地等，只 `HEAD` / `GET`，发 `PUT` → 403）；无效 / 缺失 token 401。team 只认 `sigla`（其余 403）；`status` 不鉴权。服务端强制只读，不靠客户端自律（SIG-185） |
| 仓库配置 | `turbo.json` 的 `remoteCache.apiUrl` / `teamSlug` / `timeout: 10` |
| CI | 只注入仓库 secret `TURBO_TOKEN`（`ci.yml` / `nightly.yml` workflow 级 `env`）；服务地址与 team 只认 `turbo.json` 的 `remoteCache`（单一来源，turbo 2.10 实测：不设 `TURBO_API` 时按它命中远程）。仓库 variable `TURBO_API` / `TURBO_TEAM` 已不被引用 |

### 降级

缓存服务不可用时 turbo 只打 `WARNING`、照常本地执行，不会失败（ducktors 时代实测：连不上 → `Remote caching unavailable`；服务回 5xx → 警告；两种情况 task 都正常跑完、退出码 0）。`timeout: 10` 让坏掉的服务最多拖 10 秒一次请求。

### 缓存键（防假绿）

命中 = 不执行，所以缓存键必须罩住一切会改变结果的输入。`turbo.json` 的 `test`：

- `inputs: ["$TURBO_DEFAULT$", ".env*", ".dev.vars*"]`：包内全部 git 跟踪文件 + gitignore 的本地 env 文件（vitest / workerd 会读它们）。本地有 `.env.local` / `.dev.vars` 的包（web / mobile / bot 等）哈希与 CI 不同，命中不了 CI 写的缓存——这是正确的，宁可不中也不假绿。
- 根文件进键（SIG-95）：`$TURBO_ROOT$/pnpm-workspace.yaml`、`pnpm-lock.yaml`、`package.json`、`.npmrc`、`patches/**`、`tsconfig.json`、`tooling/typescript-config/*.json`。这些不在任何包目录里，`$TURBO_DEFAULT$` 罩不到；只改其中之一（catalog / 依赖版本 / patches / TS 基础配置）会让**全部** test 键失效 = 全量真跑。这正是 `test` 不再用 affected filter 的前提：filter 按包归属判改动，改这些根文件时选出 0 个 task。
- 说明文档排出键：test / lint / check-types / transit 的 inputs 都带 `!**/README.md`、`CONTEXT.md`、`AGENTS.md`、`CLAUDE.md`、`FINDINGS.md`。agent 流水线约三成提交只改这些文档，不排除的话会让 bot / web / mobile / server 这些顶层包的测试整套重跑（单 runner 上每个 7–10 分钟）。清单与 `scripts/turbo-cache-audit.mjs` 的 `DOC_ONLY_BASENAMES` 同步维护。包的产物真读这些文件时，在包内 `turbo.json` 覆盖 inputs 放回（现有 `tooling/design-system`：测试读 `artifact/README.md`）。
- `dependsOn: ["^transit"]`：本仓各包直接导出 TS 源码、没有 build 产物，turbo 默认不把上游包源码算进下游的键；`transit` 是没有脚本的空任务，只用来把上游包的文件哈希链进来（turbo 文档「Transit Nodes」）。
- `globalDependencies: [".nvmrc"]`：换 Node 版本全部失效。
- env：turbo 默认 strict env mode，没在 `env` 里声明的变量根本进不了 task 进程，所以不会影响结果。

`gates` 跑 `node scripts/turbo-cache-audit.mjs test` 审计上面三条（包内跟踪文件全在 inputs、上游 workspace 包传递闭包全在依赖链、根层非文档文件已归类），红绿环 `scripts/turbo-cache-audit-fixtures.mjs`；`check-types` / `lint` 只审前两条。新增根层文件时 audit 红，要么加进 `test.inputs` 的 `$TURBO_ROOT$/...`，要么在脚本的 `ROOT_FILE_EXCLUSIONS` 登记「测试不读」的理由。新 task 接远程缓存时同样可以跑 `node scripts/turbo-cache-audit.mjs <task>`。

test / check-types / lint 之外接了远程缓存的 task（gates 同样审前两条）：

| task | 谁跑 | 键里额外的东西 | 为什么 |
|---|---|---|---|
| `@sigla/i18n-catalog#i18n:check` | `fixtures` job（`ci-fixtures.mjs` EXTRA） | `$TURBO_ROOT$/apps/{web/src,mobile/src,mobile/app}/**` + `$TURBO_ROOT$/{contexts,packages,tooling}/*/src/**` + lockfile / patches | 源 catalog 的 `lingui.config.ts` 收两壳源码并自动发现**所有**用了 Lingui macro 的包 src，check 还比对两壳生成物；本包不依赖这些 workspace，`^transit` 罩不住 |
| `mobile#export:ios` | `build` job（每轮都调，命中即回放） | 与 test 同一组根文件 + `.env*` + `EXPO_PUBLIC_*` | metro 打包吃依赖版本、patches 与内联 env；原先按「对照上一个绿提交的 affected」决定跑不跑，漏根文件、且红 run 之后每轮都判受影响重打 |

不进缓存的：`fixtures` 里其余红绿环（多数读真实仓库文件——eslint 规则红绿环按真实 tsconfig / 包路径解析、mobile typed routes 读 `app/`、design 自测读 `design/`——inputs 近乎全仓，键每次都变，缓存没有收益却有漏键假绿风险）；`gates` 的秒级闸（本就是全仓审计）。

### 本地接入

token 不进仓库。凭据文件 `~/.sigla/ci/turbo.env`（`chmod 600`）：

```bash
TURBO_API=https://turbo-cache.sigla.pro
TURBO_TEAM=sigla
TURBO_TOKEN=<读 token（`TURBO_READ_TOKENS` 里的一枚），向大佬要>
# 🔒 本地对远程缓存只读：本机缓存照常读写，远程只读不写（服务端也只认读 token，写会 403；这一行让 turbo 不去试）
TURBO_CACHE=local:rw,remote:r
```

约定：`pnpm check`（SIGLA-2507）启动时自动加载这个文件（存在才加载），本地自查默认走远程缓存，不需要改 shell 配置。没有这个文件就只用本地缓存，照常能跑。

🔒 **本地只读远程缓存，写远程只归 CI**（服务端强制：本地只持读 token，`PUT` 被 Worker 拒，SIG-185；下面是为什么不该写）。turbo 的任务哈希不含操作系统 / CPU 架构：本机 macOS 跑出的结果（含 macOS 才有的路径、原生依赖行为、日志）一旦写进远程，Linux CI 的同键任务会直接回放它而不执行——可能把 macOS 上绿的当 Linux 绿（假绿），也可能反过来假红。所以 `pnpm check` 对每个子进程强制 `TURBO_CACHE=local:rw,remote:r`（shell 里设了别的值也被覆盖，红绿环 `node scripts/check.mjs --self-test` 钉住），上面的凭据文件也带同一行，手动 source 后直接跑 turbo 同样只读。CI 各事件保持远程读写：写入方全是同一种 Linux runner 容器（`ci.yml` / `nightly.yml`），产物可以互相回放。

在 `pnpm check` 之外临时直接跑 turbo（`pnpm test`、`pnpm exec turbo run …`）时，先在当前 shell 手动导出（凭据文件里的 `TURBO_CACHE` 行让它同样只读远程；旧文件没有这一行就补上，或每条命令带 `--cache=local:rw,remote:r`）：

```bash
set -a; . ~/.sigla/ci/turbo.env; set +a
```

验证：`pnpm exec turbo run test --filter=@sigla/runtime-registry --cache=remote:r` 输出 `cache hit, replaying logs`（`--cache=remote:r` 只读远程，排除本机 `.turbo/cache` 的干扰；本机各 worktree 本来就共用主仓的本地缓存）。

不用全局 `turbo login`：它把 token 写进用户级配置，别的 turbo 仓库会把它发给 Vercel。凭据文件里的 `TURBO_API` / `TURBO_TEAM` 不是配置副本（本仓库只认 `turbo.json`），是**防泄漏**：source 之后同一个 shell 里去别的 turbo 仓库跑，token 也只会发往本服务，而不是 Vercel 默认地址。

### 部署 / 运维

基建 Worker，不随产品发布（ADR-0318 的发布管线须把它标 `skip`），手动部署。凭据：`wrangler` 用能写该账户 Workers / R2 / DNS 的 token（本机 OAuth 过期时取 `cf` CLI `default` profile 的 OAuth token 导出为 `CLOUDFLARE_API_TOKEN`，并设 `CLOUDFLARE_ACCOUNT_ID`）。

```bash
pnpm -F turbo-cache cf:deploy                              # 发版（custom domain 随 wrangler.jsonc 的 routes 挂上）
curl https://turbo-cache.sigla.pro/v8/artifacts/status     # {"status":"enabled"}
pnpm -F turbo-cache exec wrangler tail                     # 实时日志
```

- **首次挂 custom domain**：域名上已有别的 DNS 记录时 `wrangler deploy` 报冲突，先删该记录再部署（2026-11-18 切换时删的是指向 Tunnel 的 CNAME）。
- **轮换 token**：写 token `printf '%s' '<write>' | pnpm -F turbo-cache exec wrangler secret put TURBO_WRITE_TOKENS`，同步 `gh secret set TURBO_TOKEN -R siglahq/sigla`；读 token `… secret put TURBO_READ_TOKENS`，同步 `~/.sigla/ci/turbo.env`（secret 更新即生效，不用重新部署）。两份各自轮换，逗号分隔可并存新旧过渡。旧 secret `TURBO_TOKENS` 已删，代码不再读。
- **清空缓存**：删 R2 bucket 里 `sigla/` 前缀下的对象即可，下次跑全部 miss 重新写入。
- **下线**：`turbo.json` 删 `remoteCache`（客户端先停用），再 `wrangler delete` 删 Worker（custom domain 随之解除）、删 R2 bucket；`apps/turbo-cache` 一并删除。

## nightly（ADR-0308 §8 / ADR-0316 §6，SIGLA-2499、SIG-102）

每晚补跑 PR / develop 上按 affected 或按路径省掉的那部分，对象恒为 **develop HEAD**。不进 `ci-ok`，也**不挡 testnet 发布**（ADR-0340），红了只发 Actions 失败通知（判决格式见下「nightly 判决与 nightly-gate」）。

| workflow | 时间（北京 / UTC） | runner | 跑什么 |
| --- | --- | --- | --- |
| `nightly.yml` | 02:23 / `23 18 * * *` | 自建 | `test-plan`：解析要验的提交（固定 sha，之后各 job 检出同一个）+ 分片计划（`scripts/ci-test-shards.mjs`，片数只在脚本里写一份）；`test`：同一分片 matrix，`turbo run test <片的包> --force --concurrency=1 --continue --summarize`（`--force` 绕过缓存读取、逐包真跑，抓缓存键漏输入的假绿）；`weights`：test 全绿时合并各片 turbo summary、按 `--update` 口径刷新权重并上传 artifact `test-weights`；`e2e`：确定性、public-users、`e2e:differential` 三步各自跑（前一步红不跳后一步）；`nightly-ok` 汇总并上传判决（`weights` 失败只进结果表，不进判决） |
| `security-audit.yml` | 02:23 / `23 18 * * *` | 自建 | `audit`：`pnpm audit --audit-level=high`（ADR-0333 §7）。红了只发 Actions 通知 + job summary，不挡部署；忽略项与处置见 [`dependency-updates.md`](./dependency-updates.md) |
| `desktop.yml` | 每周一 03:11 / `11 19 * * 0` | 托管 macOS | Desktop smoke 原样（另有 PR / 晋升 main 的按路径触发）。每周一次约 4 分钟 × 10 倍 ≈ 每月 160 托管分钟；每晚跑会到 1000+，占 Free 档 2000 的一半，故不跑每晚 |

不含 `e2e:testnet-read`（live-parity）：依赖官方 testnet 页面线上 DOM（2026-11-17 起存量红 `REFERENCE_ENV_FAILURE`），随机红不该进判决。

- **读哪份 workflow 文件**：`schedule` 读默认分支上的 workflow，`workflow_dispatch` 读所选 ref 上的（故 nightly-gate 只认 schedule 与默认分支 / develop 上 dispatch 的判决），所以 checkout 都显式取要验的 ref（`ref` 输入，默认 develop），**判决里记的是实际检出的提交**，不是 run 的 `head_sha`。
- **手动补跑**：Actions → Nightly → Run workflow（`ref` 默认 develop，可填分支 / SHA）。
- **权重刷新**：`test-weights` artifact 是 `--update` 之后的 `scripts/ci-test-weights.json`（Linux runner、`--force` 冷跑口径，见「test 按包分片」）。要采用就手动下载提交，CI 不写仓库。
- **红了怎么看**：CI 不开票（ADR-0308 Status 修订 §9）。Actions 失败通知按 run 发；run 页的 `nightly-ok` summary 是结果表，各 `test（片 N）` summary 列出红的 task（`包#test`），日志在该 job 的「turbo run test」步按 task 名搜，`e2e` 红看 `playwright-report` artifact。确认是真问题再按 `docs/agents/issue-tracker.md` 手动开票；若是缓存键漏输入（改了根文件却回放），顺带看 `turbo.json` 的 `test.inputs` 与 `scripts/turbo-cache-audit.mjs` 的根文件排除表。

### nightly 判决与 nightly-gate

`nightly-ok` 末尾上传 artifact `nightly-verdict`：`{"sha":"<实际检出的提交>","ref":"<输入 ref>","result":"success|failure","run_url":…,"failed":[红的 job]}`（保留 30 天）。`scripts/nightly-gate.mjs <sha>` 读它：

- 取 `nightly.yml` 最近 30 条 completed run 里**全部**受信判决：触发是 `schedule`，或 `workflow_dispatch` 且 `headBranch` 为默认分支 / develop（别的分支 dispatch 用的是该分支上的 nightly.yml，可被改成恒绿）；判决 `sha` 须在 `origin/develop` 历史上；被取消没出判决的 run 跳过。
- 存在红判决 R（result 非 success 都按红）、`<sha>` 不早于它（`merge-base --is-ancestor <R.sha> <sha>`），且没有绿判决解除它 → exit 1，`$GITHUB_STEP_SUMMARY` 写 run 链接与红的 job。绿判决 G 解除 R = `G.sha` 是 `R.sha` 的后代且是 `<sha>` 的祖先（同一 sha 时 G 须比 R 新）——所以指定旧 SHA 重跑出的绿盖不掉更新提交的红。其余（全绿、待部署提交早于所有红、没有任何判决）→ 放行。
- 查询失败（gh / 网络 / 权限）→ exit 2，fail-closed，修好环境重跑。
- `--verdict-file <path>`（对象 = 一条判决，数组 = 多条、新在前）跳过 API，供 fixtures（`pnpm ci:nightly-gate:fixtures`）与本地演练。

挂载点：**目前没有**。testnet `release.yml` 的 `deploy` job 原先在迁移 / 上传之前跑它，ADR-0340 已摘掉（`ci-ok` 绿即发 testnet）。脚本与红绿环保留；mainnet 入口（`deploy-mainnet.yml`）迁到 `release.yml`（SIG-85）时要不要挂，到时另定。若再挂上：受信 develop checkout（`fetch-depth: 0` 做祖先判断）+ `actions: read`，SHA 与 artifact 只作数据，解除 = 修好后 Actions → Nightly → Run workflow 跑绿。

## testnet 发布管线（ADR-0318 / ADR-0334，SIG-74）

develop push 且 `ci-ok` 绿 → `ci.yml` 的 `release-testnet` job 调 `.github/workflows/release.yml`：

- **bundle**（本 runner，无任何部署 secret）：校验目标提交在 develop 上 → 构建 web（变量在 `apps/web/release-env/testnet.json`）→ 每个 Worker `wrangler deploy --dry-run --outdir --containers-rollout=none` → artifact（保留 2 天）。占本 runner 一个 job 槽（turbo 缓存命中时几分钟）。
- **deploy**（GitHub 托管 runner，只拉 wrangler）：D1 迁移 → server → strategy → bot → web 逐个 `versions upload --no-bundle` + `versions deploy 100%`，轮询 `/version` 到新 version id、CF API 核 active；失败按反序回退。记 GitHub Deployment（environment `testnet`）。目标 ≤ 3 托管分钟。

目标 = 自动发现的 `apps/*/wrangler.jsonc`，例外（skip / 调用环 allowlist / 确认探针）在仓库根 `release.targets.json`；脚本与红绿环在 `scripts/release/`（`pnpm release:*:self-test`）。Cloudflare token 只许在 `release.yml` 的托管 job 引用（`scripts/release/secrets-gate.mjs` 守），本 runner 上的 job 一律不引用。

- **线上是哪一版**：最近一条成功的 testnet GitHub Deployment（`node scripts/cf-builds.mjs deployed <sha>` 判某提交是否已上线）；各 Worker `/version` 回 `{ ok, versionId, release }`，web `/version.json` 回 `{ ok, release }`（release = 发布 run id）。
- **漂移**：`release-drift.yml` 每 30 分钟在本 runner 上对账（只读公开探针 + Deployments，不用 CF token），不一致复核 5 分钟后发飞书（`RELEASE_ALERT_FEISHU_WEBHOOK`）。schedule / dispatch 读默认分支（2026-11-18 起 = develop）上的 workflow 文件。
- **手动回退**：Actions 页 dispatch `release.yml`（选 develop）`action=rollback`、`rollback_to=<Deployment id>`（留空 = 最近成功）；走完记一条 success Deployment（payload 带 `rolledBackTo`）并发飞书，前滚 = 重发新提交。本地应急同一条 `node scripts/release/rollback.mjs --network testnet [--to <id>]`（需 CF token）。
- **演练**：Actions 页 dispatch `release.yml` 填 `drill_confirm_fail=<app>`（或仓库变量 `RELEASE_DRILL_CONFIRM_FAIL=<app>` 随下次 develop 推送生效，演完删）→ 该 Worker 上线后强制判确认失败、整次回退。
- **渐进演练**（SIG-85）：dispatch 勾 `canary`（testnet 默认 100%，只为验证 mainnet 分档），可填 `observe_minutes` 缩短观察窗、`drill_canary_breach=<spanFailure|unhandledErrors|sloAlerts>[@10|@50]` 注入判据越线 → 分档中途反序回退。判据取数用仓库 secret `SENTRY_RELEASE_READ_TOKEN`（只读）；testnet 未配时判据记「无凭据不作数」，注入照常生效。
- Workers Builds 的 testnet 触发器与 `deploy/testnet` 分支已下线（SIG-74）。mainnet 走同一 `release.yml`（选 main 分支、`network=mainnet`，渐进 10 / 50 / 100 + Sentry 判据回退，ADR-0318 §5 / §6），入口与判据见 `deploy-cloudflare-server` skill「部署管线」节；旧 `deploy-mainnet.yml` + `deploy/mainnet` + Builds 在 mainnet 首发走通后删。
- 覆盖面：testnet 上线 server / strategy / bot / web；`ops`（未接 Access）与 `turbo-cache`（基建）在 `release.targets.json` 里 skip。

## CI 闸存在性（ADR-0333 §6，SIG-123）

`scripts/ci-required.mjs` 的 `REQUIRED` 登记表是 CI 清单的仓内权威：workflow 文件、每个 job、聚合 job（`ci-ok` / `nightly-ok`）的 `needs`、触发条件缺一即红，workflow 里出现未登记的 job 也红（`pnpm arch:audit` 跑它）。🔴 **新增 / 删除 CI job 或 workflow，同提交改登记表。** `security-audit.yml` 待其依赖子票落地后补登，先落地的一方负责登记。`ci-fixtures.mjs` 的 `PENDING` / `EXCLUDED` 条目须带 `ticket` 与 `until`，过期即红。

## 下线

（turbo 远程缓存已于 2026-11-18 搬到 Worker，与 runner 无关；`~/sigla-ci/turbo-cache` 只剩已下线容器的 env 文件，随目录一起删。）

```bash
sudo systemctl disable --now 'sigla-ci-runner@*'
sudo rm /etc/systemd/system/sigla-ci-runner@.service && sudo systemctl daemon-reload
rm -rf ~/sigla-ci
```
