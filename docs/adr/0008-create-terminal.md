---
status: accepted
---

# 新建终端：权限等同接管，经 core 的 run 开终端

DeskNewTerminal 画板要求 Sigo 能请 core 新开一个终端：选电脑、Space、worktree（或新建一个 worktree）、运行什么、任务名、放在哪。手机画板（AndroidInbox 的悬浮按钮）也有同样的需求。在此之前，Sigo 只能查看和接管已有的终端，所有布局 intent 都要求指定一个已存在的终端地址。新能力路线（线 E）明确要求先写 ADR，再在三端实现。

## 决定

- **权限等同接管**：能新建终端的设备，就是在这台环境上能接管终端的设备，也就是受信设备。接管后本来就能在 shell 里执行任意命令，开一个新终端没有扩大权限，所以不另设一档权限，也不加「允许新建终端」开关。Access 用同一个判定函数检查接管和新建。经中继的新建请求和终端输入一样端到端加密，由环境自己校验，服务端不参与授权。
- **通过 core 的 run 开终端，不往已有 shell 里打字**：core 已经提供 run（argv、cwd、name、labels，结束后保留退出码）。新终端由环境调用 run 创建，命令统一包成 `[$SHELL, "-l", "-c", <命令>]`，这样拿到的是用户登录 shell 的 PATH；选「shell」时只开登录 shell。agent 预设（claude / codex / opencode）只是命令文本的预填，不建一条单独的执行通道。这样做的好处是：进程退出码属于这个终端本身，DeskStatePanes 的「进程已退出 · 代码 N · 重新运行」可以直接用；终端名和 Space 归属可以写进 labels。
- **工作目录只能从环境给出的选项里选**：cwd 必须是请求里那个 Space 所在仓库的某个工作树（见 ADR-0009），Space 还没有所在仓库时，用环境用户的主目录。客户端传的是工作树标识，不是路径，由环境解析成路径。这样避免把「任意目录」开放给经中继过来的请求，虽然接管后其实也能 `cd` 过去，但请求接口应当收窄。
- **新建 worktree 由环境执行，路径由环境决定**：只在 Space 所在仓库上执行 `git worktree add`，目录固定为 `<仓库父目录>/<仓库名>.worktrees/<名字>`，不放在仓库里面，免得变成未跟踪文件。名字沿用 core 终端名的字符集（`a-z 0-9 - _`，1–32 位）；分支名先用 `git check-ref-format --branch` 校验，再从当前 HEAD 创建。git 调用按 ADR-0009 的加固参数执行。
- **新建和放置是一个原子请求**：一个 `create-terminal` intent 同时包含终端参数和放置方式（新标签、向右拆分、向下拆分）。环境先 run，再写布局，任一步失败就整体报告失败，不留下没有窗格的孤儿终端。如果 run 成功但写布局失败，就 kill 刚开的终端。
- **直接拆分继承当前目录**：桌面和 Web 的拆分快捷键、工具栏拆分按钮直接新建登录 shell。`split-current-directory` 由环境从目标窗格查源终端，优先读取其前台进程的 cwd，可用时沿用完整目录，不可用时用目标机的主目录。新版客户端向旧版环境请求此放置方式会收到拒绝。打开「新建终端」弹窗时仍可选命令、工作树和拆分方向。
- **不做过渡方案**：在这条能力上线之前，不先做「`+` 挑一个已有终端」的版本。

## 考虑过的方案

- **往一个新 shell 里输入命令**：实现最省事，但退出码属于 shell 而不是程序，「重新运行」和退出状态都会出错。不采用。
- **单独设「可新建终端」权限**：接管已经等同执行任意命令，再加一档只会多出一个永远打开的开关，安全上没有收益。不采用。
- **客户端直接传 cwd 路径**：灵活，但等于经中继暴露任意路径参数，以后再收窄要改协议。不采用。

## 后果

- `create-terminal` intent 进入 layout 的 contract，三端共用；手机端的新建终端可以直接复用，只需要补界面。
- 新建 worktree 会在仓库旁边产生一个目录。删除 worktree 不在本 ADR 范围内，以后另行决定。worktree 建好后开终端或写布局失败时，目录和分支保留；同一次新建的重试复用它（目录已是同名分支的工作树）。
- `git worktree add` 是环境唯一会写仓库、会做 checkout 的 git 调用。除 ADR-0009 的覆盖项外，还把仓库自己配置（local / worktree 作用域）的 filter 驱动置空，并关掉子模块递归和自动 gc；用户全局配置的 filter（如 git-lfs）照常生效。

## 协议变更：删除 `create-space` / `create-tab`（SIGO-111，SIGO-97 记录）

- 在 `create-terminal` 之前，新 Space 和新标签靠 `create-space` / `create-tab` 两个 intent 放进一个已有终端。SIGO-111 起新 Space、新标签都经 `create-terminal` 开出新终端再放置，这两个 intent 从 layout contract 删除。这是线上协议变更：旧客户端发来的这两种 intent 环境不再执行。
- 早期项目不做兼容层，不把旧 intent 映射成 `create-terminal`。环境对不认得的 intent 种类回 `400 unsupported_intent`，和形状不对的 `400 invalid_request` 区分开，旧客户端和排查的人能看出是协议变了，而不是请求坏了。
- 写布局遇到版本冲突时，`create-terminal` 按最新文档重新放置（放置目标仍在时，有限次重试）；目标已被删、重试用完或写失败才收回刚开的终端。收回用独立的超时，不随已中止的请求一起失败。
- SIGO-197 起，新 Space 的 `create-terminal` 可以带 `folder`（目标机上焦点终端的实际 cwd），环境核对是目录后才用作启动目录；这取代本 ADR 里「客户端不传 cwd 路径」的限制，但 worktree 仍只接受环境解析过的标识。新终端也改带共享的 `herdr.space` / `herdr.tab` 标签，详见 [ADR-0021](./0021-one-step-space-and-terminal-lifecycle.md)。
