# 选模型

判据只有一份：[模型路由](../../../../docs/agents/model-routing.md) 的「Implementer 判据」。确认表（第 2 步）就是那里的路由表：每张票一行，理由指向某条判据；拿不准选 opus。改设计稿的票不派，停下交给用户。

会话的 `model` 参数：sonnet 档传 sonnet 的模型 id；opus 档省略，继承编排者。用户指定非 claude 模型时记 `model=opencode:<provider>/<model>`，按 [hc.md](hc.md)「opencode 执行器」开会话，升级信号同 sonnet。

## 升级

信号按模型路由的「升级」：同一测试连续两次修不绿，或实现中发现需要新状态、新 token、跨包改动、偏差判断。另加一条会话特有的：补发两次指令后仍偷停或卡住。

做法：`set <PARENT> <ID> status=pending model=opus note=sonnet 卡在<哪>`，在确认表补一行「SIGO-<n>：sonnet → opus，信号：…」。等用户下次发消息的那一轮开新会话（只有那一轮能 `start_session`）：同一个 `cwd`，prompt 去掉排队段，写明票号、已有提交和前一个会话的报告，加一句「工作区可能已有改动，先读 `git status` 与 `git diff`」。旧会话不再派活。
