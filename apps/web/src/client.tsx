import { StartClient } from "@tanstack/react-start/client";
import { startTransition } from "react";
import { hydrateRoot } from "react-dom/client";

import { startAppearance } from "./appearance.ts";
import { desktopWorkbench } from "./desktop-workbench.ts";
import { startShortcuts } from "./shortcuts.ts";

// 主题与密度先写到根元素，首帧就按偏好上色。
startAppearance();
// macOS 桌面窗口没有系统标题栏：样式按这个标记给红绿灯留位、给出拖动区。
if (desktopWorkbench?.titleBar === "inset") document.documentElement.dataset.titlebar = "inset";
// 统一键位层：整个页面只收一次键，处理器由各组件经 useShortcut 接上。
startShortcuts();

startTransition(() => {
  hydrateRoot(document, <StartClient />);
});
