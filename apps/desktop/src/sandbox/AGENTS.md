# sandbox — 沙箱启动器、文件三件与命令

壳规则见 [`apps/desktop/AGENTS.md`](../../AGENTS.md)。原生件源码在 `apps/desktop/native/`（[`native/AGENTS.md`](../../native/AGENTS.md)）。

## `src/sandbox/` + `native/sandbox-spawn/` · `native/files-helper/`

**沙箱启动器与文件三件**（规格 §5.2 / §5.3，ADR-0274 §6 / 0275 §6，SIGLA-2254）：桌面节点里**唯一能起子进程的模块**（`sandboxLauncher.ts`，在执行器目录外，执行器经 `FilesPort` 用它）。
每次调用现起 `sigla-sandbox-spawn`（纯 C：`posix_spawn` + `responsibility_spawnattrs_setdisclaim`，子进程自成 TCC 主体）→ `/usr/bin/sandbox-exec -p <H2 profile>` → `sigla-files`（Swift：`list` / `read` / `write` / `resolve` / 金丝雀两探针），JSON 走 stdin / stdout。
profile 由 `@sigla/execution-target/server` 的 `desktopSandboxProfile` 生成（输入在 main 的 `sandboxProfileInput`：两个网络的 App 与 userData、扩展数据、Native Messaging 清单、relay socket、Apple Event；🔴 Unix socket 须另拒 `network-outbound`，只拒文件读写挡不住 `connect`；Sigla.app 里只放行 helper 一个 exec；
🔴 受保护路径的每级上级目录拒 `file-write-unlink`，否则改名上级目录就把 userData 挪出 `subpath`）。执行用确认窗上的 realpath，确认为「新建」时 helper 用 `RENAME_EXCL` 不覆盖。
金丝雀 `canary.ts`：执行器每次启动在同一份 profile 下读 userData 探针、exec Sigla main，都须 `EPERM`，否则停用 `files`（`capability_unavailable`）+ `canary_unavailable` / `canary_breach` 信号。真 Seatbelt 测试 `sandbox.darwin.test.ts`（缺原生件跳过；CI `SIGLA_REQUIRE_DARWIN_SANDBOX=1` 不许跳）。
**命令**（SIGLA-2255，规格 §5.4）：`commandRunner.ts` 用同一套启动器起 `/bin/zsh -lc`（`detached` 自成进程组，超时 / 停止整组 SIGTERM → 5 s → SIGKILL，输出 4 MiB 保头尾）；残留扫描 `native/procs/`（`sigla-procs`）按命令继承的 fd 3 找 `setsid` 逃逸进程（macOS 26 `KERN_PROCARGS2` 不再返回环境区）。
`commandRunner.darwin.test.ts` 覆盖环境净化 / 超时回收 / double-fork / S12。**后台命令**（SIGLA-2256，规格 §5.4.1）：`backgroundCommands.ts` 同一套启动器起后台命令、立即回 id，日志落 userData `executor/background/<id>/`（64 MiB 保头尾、24 h 保留、`meta.json` 原子写），执行器启动先 `recover()` 补记 `app_quit` 并按标记文件杀残留；
main 按执行器报来的 `pgid` / 标记文件在执行器退出时兜底回收，并持 `powerSaveBlocker`、托盘列每条可停。`backgroundCommands.darwin.test.ts` 覆盖真 Seatbelt 下的停止与崩溃回收
