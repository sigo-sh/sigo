---
status: accepted
---

# 仓库投影由环境用只读 git 计算，不进 core

Main 画板的侧栏要求 Space 行显示分支、worktree 数和落后上游的提交数；状态栏和窗格副标题也要显示 worktree 和分支。在此之前，Sigo 里没有任何 git 数据。Space 是 core 上的布局概念，并不绑定仓库（见 GLOSSARY「Space 所在仓库」）。SIGO-198 起侧栏只列真实 Space，按各 Space 实际所在的检出归组：关联工作树 Space 缩进在仓库第一个主检出 Space 下，不再列出磁盘上没有 Space 的工作树。

## 决定

- **由环境计算，不放进 herdr-core**：core 只管终端生命周期，不认识 git。仓库投影由环境一侧算：本机由桌面主进程算，远端电脑由 Companion 算，两者共用同一个 React-free 实现。投影随布局投影一起下发，远端经中继发给受信设备（线 F6）。
- **Space 所在仓库是推导出来的，不存储**：取 Space 首个读得到当前目录的终端作为落点，没有时用 Space 的 `folder`（首个终端的实际启动目录），求它所属的 git 仓库和检出。终端换目录后，投影跟着变。不让用户给 Space 绑定仓库，因为绑定关系会和终端的真实位置不一致。SIGO-198 起不再让各窗格的 cwd 投票：关联工作树的 Space 需要按它自己的检出归组，投票会把主检出和关联工作树混在一起。
- **按仓库和检出两层下发**：`commonDir` 是仓库身份（Git 公共目录），`checkout` 是 Space 实际所在的检出（路径、分支、短提交号、落后数、是否关联工作树），`worktrees` 是仓库的全部工作树。侧栏按「目标 core + `commonDir`」识别同一仓库，用 `checkout.branch` / `checkout.behind` 显示该检出的分支和落后数。
- **只跑只读、廉价的命令**：`git rev-parse --show-toplevel --git-common-dir`、`git worktree list --porcelain`、`git rev-list --count HEAD..@{upstream}`、`git symbolic-ref --short HEAD`。不跑 `git status`（大仓库里很慢，还会触发 fsmonitor），不 fetch（不产生网络请求，也不需要凭据）。
- **防止恶意仓库借配置执行代码**：仓库里的 `.git/config` 由仓库作者控制，所以每次调用都加 `-c core.fsmonitor=false -c core.hooksPath=/dev/null -c diff.external= -c core.pager=cat`，环境变量设 `GIT_OPTIONAL_LOCKS=0`、`GIT_TERMINAL_PROMPT=0`，并且只用上面列出的子命令，它们不会调用 textconv 或外部 diff。用 `execFile` 直接执行，不经过 shell。每次调用设超时，失败时这一项投影为空，不报错打断界面。
- **事件驱动，不轮询**：监听各工作树的 `HEAD` 和公共目录下 `refs/`、`packed-refs` 的变化，防抖后重算；终端 cwd 变化也触发重算。
- **不聚合 agent 状态到侧栏**：仓库投影只提供工作树的路径和分支，不掺 agent 状态；需要你处理的终端仍在 Inbox 里汇总（SIGO-198 起侧栏不再为磁盘上的工作树画状态点）。

## 考虑过的方案

- **放进 core**：core 能直接看到终端的 cwd，但 git 不是终端生命周期的事。core 是独立项目，这样会把 Sigo 的产品需求塞进协议里。不采用。
- **继续按窗格投票选仓库**：实现简单，但一个 Space 里同时有主检出和关联工作树的终端时结果不稳定，也无法为每个 Space 给出它自己检出的分支和落后数。SIGO-198 改为落点规则。
- **跑 `git status` 显示脏文件数**：信息更多，但慢，而且是 fsmonitor 和 hooks 执行代码的主要入口。画板也不需要。不采用。
- **定时 fetch，让落后数更准**：会产生网络请求和凭据提示，还会悄悄改动 refs。落后数只按本地跟踪引用算，以用户最后一次 fetch 为准。

## 后果

- 落后数可能是旧的，界面上按「本地已知」理解，不在文案里承诺实时。
- 关联工作树的落后数按该检出自己的 HEAD 和上游算，由投影组件按检出缓存；仓库的 HEAD、refs 或工作树变化后重算。
- 新增一个环境侧组件，在 Companion 里接一次（桌面托管同一个进程，ADR-0014）；它的输入（终端 cwd 和 Space 的 folder）来自 core 的终端目录与共享布局。
- 只认 git。以后支持 jj 等其他工具，就在这个组件里加实现，投影的形状不变。
