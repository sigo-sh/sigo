import {
  matchShortcut,
  SHORTCUTS,
  shortcutAccelerator,
  type ShortcutId,
  type ShortcutMenu,
} from "@sigo/keymap";
import { Menu, type MenuItemConstructorOptions, type WebContents } from "electron";

// 统一键位层的桌面一侧：登记表转成应用菜单，并在页面收到按键之前截获登记过的组合（终端有焦点时也一样）。
// 没登记的按键不碰，照常交给页面和终端。

export const shortcutChannel = "workbench-shortcut";

const apple = process.platform === "darwin";

function menuItems(menu: ShortcutMenu, dispatch: (id: ShortcutId) => void) {
  return SHORTCUTS.filter((shortcut) => shortcut.menu === menu).map(
    (shortcut): MenuItemConstructorOptions => ({
      id: shortcut.id,
      label: shortcut.label,
      accelerator: shortcutAccelerator(shortcut, apple),
      click: () => dispatch(shortcut.id),
    }),
  );
}

/** 应用菜单：登记的快捷键分在 Sigo / 视图 / 终端三栏，编辑和窗口沿用系统角色。 */
export function installAppMenu(dispatch: (id: ShortcutId) => void): void {
  const template: MenuItemConstructorOptions[] = [
    {
      label: "Sigo",
      submenu: [
        { role: "about", label: "关于 Sigo" },
        { type: "separator" },
        ...menuItems("app", dispatch),
        { type: "separator" },
        { role: "services", label: "服务" },
        { type: "separator" },
        { role: "hide", label: "隐藏 Sigo" },
        { role: "hideOthers", label: "隐藏其他" },
        { role: "unhide", label: "全部显示" },
        { type: "separator" },
        { role: "quit", label: "退出 Sigo" },
      ],
    },
    { role: "editMenu", label: "编辑" },
    {
      label: "视图",
      submenu: [
        ...menuItems("view", dispatch),
        { type: "separator" },
        { role: "resetZoom", label: "实际大小" },
        { role: "zoomIn", label: "放大" },
        { role: "zoomOut", label: "缩小" },
        { type: "separator" },
        { role: "togglefullscreen", label: "进入全屏幕" },
        { role: "toggleDevTools", label: "开发者工具" },
      ],
    },
    { label: "终端", submenu: menuItems("terminal", dispatch) },
    { role: "windowMenu", label: "窗口" },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

/**
 * 在页面之前截获登记过的组合：拦下后页面和终端都收不到这次按键，也不再触发菜单的同名加速键，
 * 只经 `dispatch` 交一次给工作台。
 */
export function interceptShortcuts(
  contents: WebContents,
  dispatch: (id: ShortcutId) => void,
): void {
  contents.on("before-input-event", (event, input) => {
    if (input.type !== "keyDown") return;
    const id = matchShortcut(
      {
        code: input.code,
        metaKey: input.meta,
        ctrlKey: input.control,
        altKey: input.alt,
        shiftKey: input.shift,
      },
      apple,
    );
    if (!id) return;
    event.preventDefault();
    dispatch(id);
  });
}
