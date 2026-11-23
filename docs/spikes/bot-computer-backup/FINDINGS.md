# 云电脑 DirectoryBackup → R2 工作区备份往返（SIGLA-2193）

- 日期：2026-11-09（UTC 约 11:49 – 12:21）。只跑了这一个时段。
- 父票：SIGLA-2191「云电脑第一版（阶段 ①：终端 / 文件，只给聊天 Run）」。规则以 ADR-0254 ~ 0260 为准，汇总见 [`docs/bot/computer.md`](../../bot/computer.md)。本票补 ADR-0254 Consequences 里的未测项「DirectoryBackup → R2 的往返耗时与大小上限」，为切片 3「待机与恢复」定恢复路径。SIGLA-2158（[FINDINGS](../bot-computer-sandbox/FINDINGS.md)）测过 snapshot，SIGLA-2192（[FINDINGS](../bot-computer-adapter/FINDINGS.md)）测过 exec / 杀组 / 文件 / CA。
- 环境：账户 Sigla；临时 Worker `sigla-spike-computer-backup` 和临时 R2 桶 `sigla-spike-computer-backup`（都已删，见 §7）；wrangler 4.148.0，compat date `2026-07-20`、`nodejs_compat`，与 `apps/bot` 相同；`scheduling_policy: "durable_object"`。
- 规格：主测 `standard-1`（`nproc` 1、4 GiB 内存、磁盘 7.5 GB 可用；ADR-0255 计量按这一档），5 GB 另在 `standard-4`（4 vCPU、12 GiB、19 GB）上测一轮作对照。
- 库与镜像：`@cloudflare/sandbox@1.0.3` 的 `DirectoryBackup`（不用 0.x 的 `Sandbox` 类）；镜像 `debian:trixie-slim` + `tini` + 从 `docker.io/cloudflare/sandbox:1.0.3` 复制的 `/usr/local/bin/sandbox-shim`。
- 出网：所有用例都在生产形态下跑：`start({ enableInternet: false })` → `DirectoryBackup.intercept()` → `interceptAllOutboundHttp(<一律 403 的 entrypoint>)`。
- spike 代码按票面不进主干；证据在 `results/`，已脱敏（账户 id、workers.dev 子域；token 没有写进任何文件）。
- API 依据：[DirectoryBackup 参考](https://developers.cloudflare.com/sandbox/reference/directory-backups/)（下称「参考」）、[Back up a directory to R2](https://developers.cloudflare.com/sandbox/files/back-up-a-directory-to-r2/)。

## 结论

| AC | 结论 |
| --- | --- |
| 小 / 1 GB / 5 GB 往返耗时与对象大小 | 见下表。`standard-1` 上备份约 **85 MB/s**，恢复约 **44 MB/s**；5 GB 随机数据备份 56–68 s、恢复 **122 s**。换成 `standard-4`，5 GB 备份 42 s、恢复 66 s，说明瓶颈在 CPU，不在 R2。对象是 `tar+zstd`，不可压缩数据的对象大小约等于原始大小，CSV 类文本压到 27% |
| 大小上限与超限行为 | 库本身的上限约 156 GiB（16 MiB 分片 × R2 10,000 片，超出报 `BACKUP_TRANSFER`，参考原文，未实测）。**实际上限是实例磁盘**：备份流式上传，不在本地暂存（5 GB 备份期间磁盘用量不变）；恢复先解到同级临时目录再换名，需要「目标原有内容 + 新内容 + 256 MiB 余量」的空间。超限时报 `SandboxFileError` `ENOSPC`，**没有预检**，跑了 49 s 才失败；原目录不变，临时目录被清掉 |
| 恢复后数据一致 | **一致**。每轮都比对两个 sha256：所有文件内容，以及元数据（类型、权限、大小、纳秒 mtime、路径、软链目标、硬链计数）。5 组往返两个值全部相同 |
| 5 GB 入待机的保存总时长与计费尾巴 | snapshot + 备份**只能串行**，`standard-1` 上合计约 **102 s**（两种顺序都一样）。按 `computer.md` §5 的 $0.074/h 计，每次入待机多计 $0.0021，相当于 5 min 空闲尾巴（$0.0062）的 34%，每次尾巴合计约 402 s / $0.0083。**可以接受**。真正的问题在唤醒侧：5 GB 走重建路径要先恢复 122 s，比 `computer__exec` 默认超时 120 s 还长，见 §5 |
| FINDINGS 提交、清理 | 本文件；Worker、容器应用、11 个镜像 tag（含 5 个 snapshot）、R2 桶、本地 Docker 镜像都已删，list 结果为 0，见 §7 |

| 工作区（`standard-1`） | 原始大小 / 条目 | R2 对象 | 备份 | 恢复到新实例 | 校验 |
| --- | --- | --- | --- | --- | --- |
| 小：2,000 个 4 KB 随机文件 + 脚本、软链、硬链、空目录 | 8.19 MB / 2,011 | 8.24 MB | 3.3 s（首次）/ 2.5 s | 0.6 s | 一致 |
| 1 GB 随机 + 上面的小文件 | 1.08 GB / 2,075 | 1.082 GB | 17.4 s | 14.6 s | 一致 |
| 1 GB CSV 文本 + 小文件 | 1.08 GB / 2,075 | **293 MB** | 11.6 s | 7.7 s | 一致 |
| 5 GB 随机 + 小文件 | 5.38 GB / 2,331 | 5.378 GB | 63.0 / 56.2 / 68.1 s（3 次） | **121.9 s** | 一致 |
| 5 GB 随机（`standard-4`） | 5.38 GB / 2,331 | 5.378 GB | 42.1 s | 65.9 s | 一致 |

证据：`results/02` ~ `05`、`09`。

## 1. 用法与接入

`@cloudflare/sandbox` 1.0 不再管容器，只在我们自己的 DO 上提供 `DirectoryBackup`。它包住 `ctx.container`（只用 `exec` 和 `interceptOutboundHttp`），和 SIGLA-2192 的 `ComputerMachine` 路线兼容，不需要改用 Sandbox SDK 的容器类。

- 接入：Worker 主模块 `export { DirectoryBackupGateway } from "@cloudflare/sandbox"`；DO 里 `new DirectoryBackup(ctx.container, ctx.exports.DirectoryBackupGateway, { binding: "<R2 binding>", prefix: "<前缀>/" })`。镜像里放 `sandbox-shim`（3.7 MB），**版本要和 npm 包一致**。
- 凭据：容器拿不到 R2 凭据。容器经出站拦截访问 gateway，每次操作只拿到一个对象的授权，操作结束后授权被撤销（参考原文）。不需要 0.x 那套 `R2_ACCESS_KEY_ID` / presigned URL。
- 与出网拦截共存：先 `intercept()`，再注册 `interceptAllOutboundHttp()`。按这个顺序，`enableInternet: false` 加全拒 catch-all 的情况下，所有备份和恢复都成功。
- 记录：`backup()` 返回 `{ id, dir, size, sha256, format: "tar+zstd/1", name? }`，可序列化，要自己存（本 spike 存在 DO storage）。对象 key 是 `<prefix><id>.tar.zst`。🔴 **记录里只有压缩后的大小，没有原始大小**，做恢复预检要自己另记（见 §3）。
- 每次备份都写一个新 UUID 对象，没有增量。同样的内容两次备份，sha256 相同（`40cce57f` / `8220e729` 都是 `2b1f90a8…`，`b737ba9f` / `7bf48228` 都是 `bfc8f968…`），说明归档是确定性的。
- 恢复可以指定 `dir` 恢复到别的目录（`results/07`：小记录恢复到 `/tmp/rt`，2,002 条，字节数一致）。
- 保留：内容、目录（含空目录）、软链、`dir` 内的硬链、权限位、数字 uid/gid、纳秒 mtime；丢弃 socket、设备、FIFO、setuid/setgid、xattr、ACL（参考原文）。实测软链、硬链、755 权限、纳秒 mtime 都还原了。

## 2. 耗时

方法：`gen` 脚本在 `/workspace` 下造数据（`bot1/scripts/` 下 2,000 个 4 KB 随机文件，`run.sh` 755 + 软链 + 硬链，`bot2/empty` 空目录，`uploads/x.csv`，`bot1/data/` 下 16 MiB 一块的大文件），记两个 sha256 → `backup()` → `destroy()` → `start()` 新实例（磁盘是空的，`/workspace` 下 0 项）→ `restore()` → 再记两个 sha256。耗时取 DO 内 `Date.now()` 的差值。

- 备份在 `standard-1` 上约 85 MB/s，`standard-4` 上约 128 MB/s；恢复分别约 44 MB/s 和 82 MB/s。规格变大后速度跟着上去，说明 zstd 压缩 / 解压和 tar 处理吃 CPU，R2 不是瓶颈。
- 文本数据：对象只有原始大小的 27%，备份和恢复都更快（11.6 s / 7.7 s）。交易场景里的 CSV / JSON 行情数据属于这一类，实际工作区多半比随机数据快。
- 小工作区备份 2.5–3.3 s，大部分是固定开销（启动 shim、建 multipart、授权）。恢复 0.6 s。
- 恢复期间每 2 s 采一次磁盘（`results/05-5g-random-s1-df.txt`）：数据写进 `/.sandbox-restore-<随机>` 目录，最后换名成 `/workspace`。备份期间磁盘用量一直是 5,455,847,424 字节，没变。
- 恢复期间 exec 响应变慢（采样间隔从 2 s 拉长到约 12 s），因为 `standard-1` 只有一个核，被解压占满了。

## 3. 大小上限与超限

| 场景 | 结果 |
| --- | --- |
| 5 GB 恢复到已有 5 GB 的 `/workspace`（`standard-1`，空闲 2.46 GB） | 49.2 s 后报 `SandboxFileError` `ENOSPC`：`restore '/workspace': restore stopped with 109404160 bytes free, below the 268435456 byte floor`。原 `/workspace` 两个 sha256 都没变，临时目录已清（`results/06`） |
| 5 GB 备份（`standard-1`，空闲 2.46 GB） | 成功，磁盘用量不变（流式上传） |
| 库上限 | 16 MiB 一片，R2 最多 10,000 片，压缩后约 156 GiB，超出报 `BACKUP_TRANSFER`（参考原文；远超实例磁盘，没有实测） |

- 恢复需要的空间是「原始大小 + 目标里原有的内容」，再加 `min(5%, 256 MiB)` 的余量（参考原文；实测停在 256 MiB）。我们的恢复路径是「干净镜像 + R2」，目标是空的，所以要求 **原始大小 ≤ 空闲磁盘 − 256 MiB**。`standard-1` 上大约 7.5 GB。
- 🔴 **没有预检**：空间不够时要先下载、解压到满才失败，5 GB 跑了 49 s。`DirectoryBackupRecord` 里只有压缩后的 `size`，文本数据压缩后只有原来的 27%，拿它预检会低估。实现时要在备份那一刻自己记 `du -sb /workspace` 的原始字节数，和记录一起存，恢复前先比较。
- 旁支观察（原因未查）：1 GB 文本工作区生成后 `df` 只用了 312 MB（含约 61 MB 的基础占用），恢复后同样的内容用了 1,147 MB（`results/04`）。看起来底层文件系统对原始写入做了压缩，但对恢复写入没有，或者没压缩那么多。后果是：可压缩数据在当前实例上放得下，恢复到同规格的新实例时可能放不下。预检要用原始字节数，不能用 `df` 的已用量。

## 4. 错误形态

`results/07-error-shapes.txt`。用 `SandboxBackupError.is(e)` 判断（参考原文要求不用 `instanceof`），`code` 是稳定字段。

| 场景 | 错误 | 耗时 |
| --- | --- | --- |
| 记录里的 sha256 被改 | `SandboxBackupError` `BACKUP_INTEGRITY`：`the backup's size or SHA-256 does not match its record` | 1.7 s（整个对象下载完才校验） |
| 记录里的 size 被改 | `SandboxBackupError` `BACKUP_INTEGRITY`：`range 0-8239694 came back as bytes 0-8239693/8239694` | 0.2 s |
| 对象已删 | `SandboxBackupError` `BACKUP_NOT_FOUND`：`the backup object does not exist` | 0.1 s |
| 恢复目标的父目录不存在 | `SandboxFileError` `ENOENT` | 5 ms |
| 备份目录不存在 | `SandboxFileError` `ENOENT` | 8 ms |
| 磁盘不够 | `SandboxFileError` `ENOSPC`（§3） | 49 s |
| 1 GB 备份 5 s 后 `abort()` | 立即以 abort 的 reason 拒绝（`Error: spike-abort`）。之后 `ps` 里只剩 tini 和 sleep，shim 已经退出；紧接着再备份一次成功，锁已释放 | 5.2 s |
| snapshot 进行中再调 `backup()` | `Error: internal error; reference = …`，0.5 s 内失败（§5） | 0.5 s |
| 容器没在运行时调用 | `Error: exec() cannot be called on a container that is not running.`（库不负责启动容器，参考原文） | 0 |

- 被篡改的记录在两种情况下 `/tmp/rt` 都没有被建出来，目标不变。
- 删除不需要容器在运行。中止的备份和与 snapshot 并发失败的备份都没有留下对象：删掉已知记录后，桶的对象列表为空，删桶成功（`results/10`）。

## 5. 入待机保存序列（5 GB，`standard-1`）

`results/08-standby-save-5g-s1.txt`。

| 序列 | snapshot | 备份 | 合计 |
| --- | --- | --- | --- |
| snapshot → 备份 | 46.1 s | 56.2 s | **102.3 s** |
| 备份 → snapshot | 33.7 s | 68.1 s | **101.8 s** |
| 两者并行 | 37.9 s，成功 | **失败**：`internal error`，0.5 s 内 | — |
| snapshot 期间跑普通 exec（`echo alive`） | 32.4 s，成功 | exec 16 ms 返回 | — |

- 🔴 **snapshot 和备份不能并行**。普通 exec 在 snapshot 期间照常可用，失败的是备份（推测是备份开始时注册出站授权那一步被拒，没有深查）。第一次并行时 DO 调用已经报错，但 snapshot 仍在平台侧跑完并留下了 tag；紧接着再发 snapshot 报 `A snapshot is already in progress for this container. Wait for it to finish before starting another.`。
- 5 GB 增量 snapshot 的 `size` 是 5,389,061,601 字节，在 `standard-1` 上 32–46 s。SIGLA-2158 在 `standard-4` 上测的是 31 s。
- 小工作区：snapshot 3.4–4 s（SIGLA-2158）+ 备份 2.5 s ≈ 6 s。

计费（`computer.md` §5：实例运行秒 × `standard-1` 最坏单价 ≈ $0.074/h ≈ $0.0000206/s，含空闲尾巴和 snapshot 保存）：

| 工作区 | 保存 | 保存费用 | 5 min 空闲尾巴 | 每次入待机合计 |
| --- | --- | --- | --- | --- |
| 小 | ≈ 6 s | $0.00012 | $0.0062 | ≈ 306 s / $0.0063 |
| 5 GB 随机 | ≈ 102 s | $0.0021 | $0.0062 | ≈ 402 s / $0.0083 |

R2 另算（[R2 Pricing](https://developers.cloudflare.com/r2/pricing/)：存储 $0.015/GB·月，Class A $4.50/百万次，`UploadPart` / `CreateMultipartUpload` / `CompleteMultipartUpload` 都是 Class A，出站免费）：5 GB 随机对象约 $0.08/月；每次备份约 323 次 Class A（321 片 + 建 + 完成），约 $0.0015。只留最新一份。

判断：

- 5 GB 保存 102 s **可以接受**。这段时间用户已经离开 5 分钟，不在等；费用让每次尾巴多 34%。
- 🔴 **唤醒侧才是问题**：snapshot 过期或镜像变了，走「干净镜像 + R2」时，5 GB 要先恢复 122 s，比 `computer__exec` 默认超时 120 s 还长；新镜像在宿主上第一次启动还要再加约 35 s（本轮部署后第一次 `start` 用了 35.2 s，之后同一宿主上 0.1–0.3 s；首次那条只在终端里，没有存进 `results/`）。

## 6. 给「待机与恢复」切片的配方

以 ADR-0254 和 `computer.md` 为准，下面只列本 spike 证实的做法和缺口：

1. **接入**：`@cloudflare/sandbox` 1.0 `DirectoryBackup` + 镜像里放同版本的 `sandbox-shim`；主模块导出 `DirectoryBackupGateway`。启动顺序：`start` → `backup.intercept()` → `interceptOutboundHttps(...)` / `interceptAllOutboundHttp(...)` → 装 CA（SIGLA-2192 §4）→（重建路径时）`restore`。
2. **入待机**：等在跑的命令结束 → **先备份，再 snapshot**（耗时相同；R2 没有 TTL，是更持久的那一层，先落）。两步串行，不要 `Promise.all`。新记录写进 DO 存储之后，再删旧对象和旧 snapshot tag；备份失败就保留旧记录（失败的备份不会留下对象）。记录里要额外存备份时 `du -sb /workspace` 的原始字节数。
3. **可选优化**：每次待机都全量上传。可以在备份前算一次元数据指纹（`find -printf '%p %s %T@'` 的 sha256，2,000 多条在 0.1 s 量级），和上次备份时一样就跳过，沿用旧记录。归档是确定性的，跳过不会影响恢复结果。
4. **唤醒（重建路径）**：先用原始字节数和空闲磁盘 − 256 MiB 做预检，不够就直接回结构化错误，不要让它 49 s 后才报 `ENOSPC`。恢复耗时要放在命令超时之外，归「启动中」状态（`computer.md` §9 只在冷启动 > ~2 s 时出文案，这里会达到分钟级）。5 GB 在 `standard-1` 上约 2 min，状态行文案和 Run 侧等待上限要按这个量级设计。
5. **工作区上限**：实际上限由磁盘决定，`standard-1` 约 7.5 GB（原始大小）。是否设工作区配额、设多大，交计费 / 规格票定；本 spike 只给出边界。
6. **错误映射**：`BACKUP_NOT_FOUND`（对象被生命周期规则删了，或被重置删了）和 `BACKUP_INTEGRITY` 都是「R2 现场不可用」：照 ADR-0254 的语义回到干净镜像、文件丢失，要和「环境已重建、文件仍在」分开提示。`ENOSPC` 是容量问题。`BACKUP_TRANSFER` 和 `internal error` 可以重试。
7. **保活**：本轮没设 `setInactivityTimeout` 时，DO 约 1 分钟没有请求，容器就被停掉了（`results/07` 的第一轮全部报 `exec() cannot be called on a container that is not running.`，那一轮作废后重跑）。100 s 的保存序列要在续命 alarm / inactivity timeout 覆盖下跑（SIGLA-2158 §4 的做法）。
8. **测试**：`DirectoryBackup` 依赖真容器和 R2 授权，vitest-pool-workers 跑不了（SIGLA-2192 §6）。单测用内存替身，真路径靠 staging 冒烟。`wrangler dev` 下恢复镜像自带的目录会报 `EXDEV`（参考原文，本轮没测），本地要么把 `/workspace` 从镜像里拿掉，要么只在 staging 验证。

## 7. 清理

`results/10-cleanup.txt`，序列同 SIGLA-2192 §7，另加 R2：

```sh
# 先经 DO 逐条 delete(record)，漏存记录的对象用：
wrangler r2 object delete <bucket>/<prefix><id>.tar.zst --remote
wrangler delete --name sigla-spike-computer-backup --force
yes | wrangler containers delete <container-app-id>
wrangler containers images delete <repo>:<tag>      # 11 个：镜像 1 + rootfs-snapshot-* 5 + rootfs-set-* 5
wrangler r2 bucket delete sigla-spike-computer-backup
```

- 结果：`containers list`、`containers images list`、`r2 bucket list` 里和 spike 相关的条目都是 0，本地 Docker 镜像已删。
- 5 个 snapshot 分别来自：串行、第一次并行（DO 调用报错，但 snapshot 仍然完成了）、第二次并行、exec 探针、反序。删 Worker 之后容器应用照旧还在（`ready`，0 个实例），和 SIGLA-2192 一致。
