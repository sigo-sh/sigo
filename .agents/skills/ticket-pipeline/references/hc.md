# 用 hc 派会话

没有 `start_session`（Claude Code CLI、终端里的编排者）时，每张子票用 `hc run` 起一个独立的 `claude` 进程。它跑在本机 core 的一个终端里，大佬可以随时打开那个终端看或接管；编排者重启也不影响它。先读 `hc --skill`。

和桌面的区别：

- **随时能开会话**，不限于用户发消息的那一轮。所以**逐张开**：上一张放行时才开下一张，不预开排队，prompt 里也不写排队段。
- **停下信号是 `hc wait`**：会话的 agent 状态离开 working（done、blocked、error）或进程退出时返回。子会话留着后台 shell、Metro、Companion 时状态一直是 working，`hc wait` 不会返回；`close` 的「后台进程」检查就是为此拦的。
- **补发和放行用 `hc send <会话名> "<消息>"`**，不是 `SendMessage`。

## 开会话

在实现 worktree 根目录：

```sh
hc run --bg --json --name sigo-<n> --outlive-parent --label pipeline=SIGO-<p> --cwd "$PWD" \
  claude --model <opus|sonnet> --permission-mode auto -n "SIGO-<n> <票标题>" \
  "/implement-ticket SIGO-<n> 开工用 \`start SIGO-<n> --here\`。收尾：只改本票范围；按 commit skill 提交、不 push；最终代码树上跑 pnpm check；close 复核全 ✓ 后停下汇报。"
```

- `--permission-mode auto`：没人盯着时不卡在权限确认上。
- `--outlive-parent`：编排者会话结束时子会话不跟着死。
- 首条 prompt 只放票号和收尾要求；隔离 core、设备锁、清理后台进程都在 `implement-ticket` 里。用户在确认时追加的约束（如「Android 一律不验」）写在收尾之后。
- 统一 review 的修复会话名用 `sigo-<p>-review`，在 review.md 写完后再开，prompt 用 [desktop.md](desktop.md) 里那段去掉等待部分。

开完 `$T pipeline set <PARENT> <ID> session=sigo-<n> status=running`，然后挂后台等待：

```sh
# Bash run_in_background；timeout 只是心跳，循环到真正停下才退出
while true; do r=$(hc wait sigo-<n> --timeout 1800 --json 2>&1)
  echo "$r" | grep -q '"reason":"timeout"' || { echo "$r"; break; }; done
```

## 读汇报

等待返回后：

```sh
hc read --lines 0 sigo-<n> | grep -v '^\s*$' | tail -60
```

汇报在屏幕末尾；屏幕放不下就让子会话把汇报写进 `.scratch/ticket/<ID>/evidence.md`，读文件。之后按 SKILL.md 第 4 步核对、交接、放行。

## 收尾

整条流水线合入并 `cleanup` 后，结束本流水线开的会话终端：`hc ls --label pipeline=SIGO-<p>` 列出，逐个 `hc kill <名>`。
