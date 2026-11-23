# 已知故障 → 处理

| 现象 | 处理 |
|---|---|
| prompt 停在输入框没提交 | spawn.sh 已自动补 Enter；事后发现就 `hc keys <终端> enter` |
| 60s 内底栏没出现模型名 | `hc read <终端> --lines 40` 看屏幕：信任弹窗 / 登录过期 / 模型 id 错；处理后 `hc kill` 重开 |
| 底栏模型名不对 | 关 pane 重开；别在错的模型上继续 |
| 子 session 显示 idle，但在等自己的后台任务 | 不算停。watch.sh 看到「shells running」会继续等；它若误报 stopped，读屏幕确认后重跑 watch |
| 子 session 报 `API Error 403` / 网络中断 | 发「继续」 |
| 子 session 提问 | 按最佳实践代用户答，答案写短、给理由；属于暂停条件的才转给用户 |
| 子 session 想 `--no-verify` | 禁止；让它修闸，修不了就报出来 |
| push 退出 141（SIGPIPE） | `GIT_SSH_COMMAND="ssh -o ServerAliveInterval=30 -o ServerAliveCountMax=40"` 重推 |
| CI 的 test job 某个测试偶发红 | 本地单跑该测试连续绿 = 抖动，`gh run rerun <run id> --failed`；稳定红 = 真问题，修（修复提交挂引入它的原票号） |
| 子会话发现 develop 上与本票无关的红闸 | 别修，偏差里注明；CI 红由专职 agent 接手 |
| 编排者要长时间等待 | 用后台 bash（`run_in_background`）；前台 sleep 会被 hook 拦 |
| 子 session 的 Write / Edit 被「isolated git worktree」钩子拦 | 它开在了实现 worktree 之外：关掉，按 SKILL 第 3.2 步在实现 worktree 里重开（Claude 桌面：`cwd` + `use_worktree: false`） |
