# 已知故障与处理

## 新 worktree

新检出缺这些东西，开第一个会话前先补：

| 缺什么                                                                                  | 补法                                                                |
| --------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| Electron 运行时（桌面用例报 `Downloading Electron binary`）                             | `cd apps/desktop && node -p "require('electron')"`                  |
| UTF-8 locale（`pod install` 报 `Unicode Normalization not appropriate for ASCII-8BIT`） | 跑 iOS 构建的 shell 先 `export LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8` |
| 包的 `dist`（tooling 测试报找不到 `packages/*/dist`）                                   | `pnpm build`                                                        |

## 运行中

| 现象                                                     | 处理                                                                                |
| -------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| 子会话汇报绿，`audit` 报 ✗                               | 把「补发」原样发回，让它改完重跑 `close`；`close` 幂等，不会重复发评论              |
| `close` 报代码树没跑过 pnpm check                        | 跑完 check 又改了文件。让它提交后在最终代码树上重跑 `pnpm check`                    |
| Metro 8081 被别的任务占用                                | 换 `--port 809x`；只停自己启动的进程                                                |
| 子会话想 `--no-verify` 或跳过 `pnpm check`               | 不允许；修好质量门，修不了就写进偏差并停下                                          |
| 排队的会话一直不开工                                     | 等待循环丢了：`pipeline ready` 退出 0 后补发「已放行，现在开工」                    |
| 子会话停在提问                                           | 按最佳实践作答；属于暂停条件的转给用户                                              |
| `start_session` 被拒（非用户那一轮）                     | 记进汇报，等用户下次发消息时补开；不要改用别的启动方式                              |
| hc 会话已汇报，`hc wait` 却不返回                        | 它留了后台进程，状态卡在 working：`$T audit <ID>` 的「后台进程」列出 pid，让它停掉  |
| 状态文件判下一阶段「等更早阶段」，但该阶段只剩 skip 的票 | 记 skip 后没重跑 `$T pipeline plan <PARENT>`；重跑即可                              |
| 合入 `main` 后主检出 `pnpm check` 红                     | 先看是不是主检出的本机未跟踪文件（如 `.claude/settings.local.json`），再查代码      |
| 两个会话同时要模拟器或 Electron                          | 设备锁：`<git common dir>/ticket-pipeline/device.lock`，见 implement-ticket 第 3 步 |
