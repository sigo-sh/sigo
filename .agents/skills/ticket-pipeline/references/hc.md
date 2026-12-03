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
  "/implement-ticket SIGO-<n> 开工用 \`start SIGO-<n> --here\`。收尾：只改本票范围；按 commit skill 提交、不 push；最终代码树上跑 pnpm check:full；close 复核全 ✓ 后停下汇报。"
```

- `--permission-mode auto`：没人盯着时不卡在权限确认上。
- `--outlive-parent`：编排者会话结束时子会话不跟着死。
- 首条 prompt 只放票号和收尾要求；隔离 core、设备锁、清理后台进程都在 `implement-ticket` 里。用户在确认时追加的约束（如「Android 一律不验」）写在收尾之后。
- 确认门上用户授权代拍板时，收尾之后加**授权段**：「全程不提问、不停下等决定，取舍按最佳实践（以设计稿和父票为准）自行拍板，写进票的偏差；只在 close 全 ✓ 后停下。」
- 拼 prompt 的 shell 变量一律写 `${ID}`：UTF-8 locale 下 `$ID（` 这种变量紧贴全角字符会被 bash 读坏，hc 报 `invalid UTF-8`。
- 统一 review 的修复会话名用 `sigo-<p>-review`，在 review.md 写完后再开，prompt 用 [desktop.md](desktop.md) 里那段去掉等待部分。

### opencode 执行器

状态里 `model=opencode:<provider>/<model>` 的票用 opencode 跑（`opencode models` 列出可用模型）：

```sh
OPENCODE_CONFIG_CONTENT='{"model":"<provider>/<model>"}' \
hc run --bg --json --name sigo-<n> --outlive-parent --label pipeline=SIGO-<p> --cwd "$PWD" \
  opencode --auto --prompt "实现 Sigo 票 SIGO-<n>（<票标题>）。先完整读 .agents/skills/implement-ticket/SKILL.md 并严格按它执行（它点名的其他 skill 读 .agents/skills/<name>/SKILL.md）；再读 AGENTS.md。开工用 \`node tooling/ticket/cli.mjs start SIGO-<n> --here\`，收尾用 \`node tooling/ticket/cli.mjs close SIGO-<n>\`。<收尾要求与授权段>"
```

- opencode 的 TUI 没有 `--model`，模型只能经 `OPENCODE_CONFIG_CONTENT` 传；它也不认 `/implement-ticket`，所以 prompt 让它读 SKILL.md 文件。开完读一次屏幕底栏，确认模型名对。
- hc 认得 opencode 的 agent 状态，`hc wait` 照常返回。
- opencode 停在提问对话框时，`hc send` 会被拒（`blocked (question)`）：先 `hc read` 看选项，`hc keys sigo-<n> down … enter` 选到「Type your own answer」，再 `hc send --force sigo-<n> "<答复>"`。

开完 `$T pipeline set <PARENT> <ID> session=sigo-<n> status=running`，再从主检出挂后台等待。票务审计按工作目录确认归属，等待循环留在实现 worktree 会被列为残留进程。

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
