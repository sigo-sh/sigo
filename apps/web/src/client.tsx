import { StartClient } from "@tanstack/react-start/client";
import { startTransition } from "react";
import { hydrateRoot } from "react-dom/client";

import { readDesktopBridge } from "./features/desktop/desktop-workbench.ts";
import { connectTerminalHost } from "./features/desktop/terminal-host.ts";
import { startDevHud } from "./features/dev-hud/dev-hud-runtime.ts";
import { redeemLocalToken } from "./features/environment/local-session.ts";
import { startAppearance } from "./features/settings/appearance.ts";
import { startFontWarmup } from "./features/workbench/font-warmup.ts";
import { localPresentationEnabled } from "./features/workbench/local-vt/local-presentation-switch.ts";
import { startShortcuts } from "./features/workbench/shortcuts.ts";

const desktop = readDesktopBridge();
// 主题与密度先写到根元素，首帧就按偏好上色。
startAppearance();
// macOS 桌面窗口没有系统标题栏：样式按这个标记给红绿灯留位、给出拖动区。
if (desktop?.titleBar === "inset") document.documentElement.dataset.titlebar = "inset";
// 统一键位层：整个页面只收一次键，处理器由各组件经 useShortcut 接上。
startShortcuts(desktop);
// 开发悬浮面板（按键延迟追踪、长帧）：`localStorage["sigo:dev-hud"] = "1"` 时才启用，默认关闭。
startDevHud();
// 终端 Host 端口（ADR-0017）：只有桌面壳有；握手结果打到开发者工具控制台。本地呈现路径打开时（SIGO-289）
// 本机终端由本地 VT 显示，不再连 Host（主进程按需启动 Host 进程，不连就不起）。
if (desktop && !localPresentationEnabled()) void connectTerminalHost(desktop);

// 本机工作台：先把地址里的一次性 token 换成 cookie 并清出地址栏，再启动路由（守卫与首个请求都已带上 cookie）。
await redeemLocalToken();

startTransition(() => {
  hydrateRoot(document, <StartClient />);
});
// 中文字面预热（SIGO-290）：空闲时让回退字体与整形缓存先就位，首次切到带中文底栏的窗格不在点击里付。
startFontWarmup();
