import { app, Menu, type MenuItemConstructorOptions } from "electron";

/**
 * 标准 App 菜单（ADR-0210 §6）。🔴 Edit 菜单不能省：macOS 上 ⌘C / ⌘V / ⌘A 是挂在菜单 role 上的，
 * 没有它输入框里复制粘贴全失效。全用 role，文案与快捷键由系统按语言给出。
 */
export function installAppMenu({
  debugItems = [],
}: { debugItems?: MenuItemConstructorOptions[] } = {}): void {
  const isMac = process.platform === "darwin";
  const template: MenuItemConstructorOptions[] = [
    ...(isMac ? [{ role: "appMenu" } satisfies MenuItemConstructorOptions] : []),
    { role: "fileMenu" },
    { role: "editMenu" },
    {
      label: "View",
      submenu: [
        { role: "reload" },
        { role: "forceReload" },
        ...(app.isPackaged
          ? []
          : [{ role: "toggleDevTools" } satisfies MenuItemConstructorOptions]),
        { type: "separator" },
        { role: "resetZoom" },
        { role: "zoomIn" },
        { role: "zoomOut" },
        { type: "separator" },
        { role: "togglefullscreen" },
      ],
    },
    { role: "windowMenu" },
    // 开发期调试入口（加固确认窗等），发版包为空不显示；只给开发者看，不本地化。
    ...(debugItems.length > 0 ? [{ label: "Debug", submenu: debugItems }] : []),
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}
