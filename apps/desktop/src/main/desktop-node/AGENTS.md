# desktop-node — 桌面节点 main 侧

壳规则见 [`apps/desktop/AGENTS.md`](../../../AGENTS.md)；执行器见 [`src/executor/AGENTS.md`](../../executor/AGENTS.md)。

## `src/main/desktop-node/`

**桌面节点 main 侧**（规格 `docs/bot/desktop-node.md` §1 / §2 / §4，SIGLA-2248）：本机权威 userData `desktop-node.json`（身份不含私钥 + 开关 / 信任 / 审批手机，`nodeStore.ts`，坏文件 fail-closed）；执行器 utilityProcess 的起停（净化 env、不继承 fd，只在「已接入且开关开」或「正在接入」时运行）；
relay 安装（userData `relay/` 0700 + 指向随包 relay 的启动链接 + Chrome Native Messaging 清单）；动作确认（先判锁屏 → 加固确认窗，5 min）；本机审计日志 `desktop-audit.log`（main 独占写，不含输出）；托盘最小版（`tray.ts`，使用中实心 + 来源、停止、开关、信任状态只能关）；bridge `desktopNode` 的 IPC
