# 桌面节点文件三件 × H2 沙箱：公证包实测（SIGLA-2254）

规格 `docs/bot/desktop-node.md` §5.2 / §5.3 / §12（S1 / S2 / S5 / S6 / S13 / S15）。2026-11-11，macOS 26.2（25C56），Apple Silicon。

## 被测物

- `package-desktop testnet` 出的 **Developer ID 签名 + 公证** universal 包（`Sigla Testnet 1.0.0`，`spctl` = `source=Notarized Developer ID`）。zip 先打 `com.apple.quarantine` 再解压，模拟下载。
- `app.asar.unpacked/native/` 里的 `sigla-sandbox-spawn`（`posix_spawn` + `responsibility_spawnattrs_setdisclaim`）与 `sigla-files`（Swift helper）都是 Developer ID 签名 + hardened runtime（`codesign -dv`：`flags=…(runtime)`）。
- profile 与 main 同一个函数生成（`sandboxProfileInput` → `desktopSandboxProfile`），userData 用真实的 `~/Library/Application Support/Sigla Testnet`。
- 探针：`probe/spike.mts`（`cd apps/desktop && npx tsx ../../docs/spikes/desktop-files-sandbox/probe/spike.mts "<…>/Sigla Testnet.app" <out.json>`）。「命令」类探针用同一个启动器起 `sandbox-exec -p <profile> /bin/zsh -c …`——命令切片的 zsh 就会这样跑。
- 本机跑在 Claude Code 的 Bash 里（关不了它自己的沙箱）；嵌套 `sandbox-exec` 正常，下面的拒绝都带 H2 profile 的 `Operation not permitted` 原文，不是外层沙箱造成的（同一命令去掉 profile 能读）。

截图拍到了屏幕上其他窗口的私人内容，只留在本机，不入库；数字与原文摘自探针输出。

## 结论

| # | 结果 | 证据 |
|---|---|---|
| **S1** | ✅ 通过。公证包里执行器（utilityProcess）经启动器起 `sandbox-exec` + helper 正常，金丝雀通过 | 用临时 `--user-data-dir` 种一份 `desktop-node.json`（开关开、凭据指向不存在的 bot）直接起公证包：本机审计 `{"event":"security","category":"files","outcome":"canary_passed"}`，随后因无节点密钥回 `removed`（预期）。另从终端直接调同一对签名二进制：`ping` ok、金丝雀 `ok` |
| **S2** | ✅ 与 SIGLA-2240 一致。exec Sigla main：`EPERM`（`zsh: operation not permitted: …/Sigla Testnet`，金丝雀同证）；沙箱里 `security find-generic-password -s "Sigla Testnet Safe Storage" -w`：弹 **「security wants to use your confidential information… enter the "login" keychain password」**，不静默返回（`stdoutLength = 0`）；只读属性（不带 `-w`）`rc=0` 不弹框（已知残余，§5.5） | 弹框截图（本机） |
| **S5** | 首次访问 `~/Documents` / `~/Desktop`：系统弹 **「"Sigla Testnet" would like to access files in your Documents folder.」**，主语是 Sigla（helper 在 Sigla 包内，TCC 按所在包归属）。弹框期间 helper 卡在系统调用里等用户回答 | 对话框文字经 System Events 读出；截图（本机） |
| **S6** | ✅ 每次现起开销 **中位 40–41 ms，p95 ≤ 57 ms**（`ping` / 读小文件各 30 次，列主目录 10 次），远低于 100 ms 目标；**不改常驻 helper** | 探针输出 `S6.*` |
| **S13** | ✅ 全挡住：直接读、符号链接（`/tmp/x → userData`）、firmlink（`/System/Volumes/Data/…`）、volfs（`/.vol/<dev>/<ino>`）、硬链接、`cp -c` clonefile、helper 经软链读，全部 `Operation not permitted` / `blocked_protected_path`；relay socket 有人监听时沙箱里 `nc -U` 连不上；`osascript` 让 Finder 复制 userData 文件——沙箱里连把路径转成 alias 都做不到（`-1700`），没落地；`open -a TextEdit <userData 文件>` 报「does not exist」（沙箱内取不到元数据），没打开 | 探针输出 `S13*` |
| **S15** | ✅ disclaim 生效：调用方是终端，若没 disclaim，TCC 的责任主体是终端、框上写的是终端的名字；实测框上是「Sigla Testnet」，说明子进程已自成责任主体，按自己所在的包归属，不继承调用方。读 `~/Documents` 是**弹框等待**，不是静默拒绝 | 同 S5 |

## 实现期抓到并已修

1. 🔴 **打包后可执行文件仍在 asar 本体里**：`asarUnpack` 的 `native/sigla-relay` 与 `**/native/sigla-relay` 都不命中——它按**源路径**（`native/build/<名>`）匹配，`**/*.node` 能中只是因为按扩展名。公证包第一次出来 `sigla-relay` / `sigla-sandbox-spawn` / `sigla-files` 都在 `app.asar` 里，exec 不了（`sigla-relay` 自 SIGLA-2248 起就如此，此前只在开发期验过）。改成按文件名 `**/<名>`，`x64ArchFiles` 放宽到 `**/native/*`；`assert-packaged-hardening.mjs` 加三项解包断言（本次新加的断言先抓到了问题）。
2. 🔴 **TCC 弹框会让 helper 一直等**：启动器单次时限原为 15 s，用户读框点按钮来不及会回 `internal`。改为 60 s。
3. 🔴 **工具 schema 的路径 `pattern` 让 DeepSeek 整个请求 400**（`is not a "regex"`，eval 重录时抓到）：JS 的 `RegExp.source` 把 `/` 写成 `\/`，再加 `\0`。改成字符类写法 `^([/]|~[/]|~$)`，NUL 放进 refine，并加 schema 闸。

4. 🔴 **把上级目录改名就能把 userData 挪出 `subpath`**（code review 提出、本机复现：`mv "$D/AS" "$D/AS2" && cat "$D/AS2/Sigla/k"` 读到内容）：Seatbelt 按路径判。profile 给所有受保护路径（App 包、两个网络的 userData、relay socket 目录、Chrome 数据根、Native Messaging 清单）的**每一级上级目录**加 `(deny file-write-unlink (literal …))`；实测改名被拒，在这些目录里新建普通文件不受影响。darwin 子集加了这条。
5. 确认窗显示的是 realpath，执行时就用这个 realpath（确认期间路径中间的软链被换掉也落不到别处）；确认窗写「新建」时 helper 用 `renamex_np(RENAME_EXCL)`，目标在确认后冒出来就不覆盖（回 `internal { reason: "file_appeared" }`）。
6. helper 只读普通文件（`/dev/zero` 一类设备 `st_size` 为 0 会读不完，FIFO 会卡在 `open`），最多读上限 + 1 字节。

## 残余 / 待跟

- `osascript` 用 HFS 路径字符串（不在沙箱里转 alias）让 Finder 动 userData：Finder 在沙箱外，能否成功取决于用户是否给了「自动化 → Finder」授权（首次会弹框）。本 spike 未测，归命令切片（S12 / C2 一起）。
- 本次 spike 在 Mac 上留下一个未回答的 TCC 框（「Sigla Testnet」访问「文稿」），auto mode 不让 agent 代点：请点「不允许」。
- **别处的 Sigla.app 副本**：profile 只拒正在跑的包与两个网络在 `/Applications`、`~/Applications` 的标准位置。用户把另一个网络的 App 放在别处（如 `~/Downloads`）时，沙箱里能 exec 它的 main；金丝雀只 exec 正在跑的那份，测不出。fuse 关了 `runAsNode` / 调试参数，exec 起来也跑不了攻击者代码；按签名身份拒 exec 的 SBPL 写法待命令切片一并 spike。
- S15 的「不继承 Sigla 的辅助功能 / 屏幕录制」本次没测（Sigla.app 自己也不申请这两项，ADR-0275 §6）。
- 拦截类遥测（`block` 信号的 `blocked_protected_path`）还没发，只写了本机审计——与 `blocked_finance_site` 同一缺口，归切片 9（留痕与信号）。
- 杀掉启动器（SIGKILL 不能转发）会让沙箱里的孙进程变孤儿（spike 的 `security` 就这样留住了弹框）。文件 helper 不起子进程不受影响；命令切片要按 §5.4 用 `setsid` + 整组回收。
