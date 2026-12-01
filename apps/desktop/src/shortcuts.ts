import {
  DESKTOP_MENU_ACTIONS,
  SHORTCUT_ACTIONS,
  desktopShortcutBindings,
  sidebarActionLabel,
  type DesktopMenuAction,
  type DesktopPlatform,
} from "@sigo/keymap";
import {
  desktopShortcutResultSchema,
  desktopShortcutSnapshotSchema,
  type DesktopShortcutSnapshot,
} from "@sigo/keymap/desktop-contract";
import { Menu, type BrowserWindow, type MenuItemConstructorOptions } from "electron";

export const shortcutChannels = {
  command: "workbench-shortcut-command",
  snapshot: "workbench-shortcut-snapshot",
  result: "workbench-shortcut-result",
};

const platform: DesktopPlatform =
  process.platform === "darwin" ? "macos" : process.platform === "win32" ? "windows" : "linux";

function menuItems(
  menu: (typeof DESKTOP_MENU_ACTIONS)[number]["menu"],
  snapshot: DesktopShortcutSnapshot | undefined,
  dispatch: (id: DesktopMenuAction) => void,
) {
  return DESKTOP_MENU_ACTIONS.filter((action) => action.menu === menu).map(
    ({ id }): MenuItemConstructorOptions => {
      const name =
        id === "toggle-sidebar"
          ? sidebarActionLabel(!!snapshot?.sidebarCollapsed)
          : SHORTCUT_ACTIONS[id][0];
      const hint = snapshot
        ? (
            snapshot.bindings?.find(({ action }) => action === id)?.labels ??
            desktopShortcutBindings(id, platform, snapshot.confirmed.includes(id))
          ).join(" / ")
        : "";
      // 键位是菜单文字。Electron 的原生 accelerator 会绕过页面实时焦点和组字判断。
      return {
        id,
        label: hint ? `${name}  ${hint}` : name,
        enabled: snapshot?.available.includes(id) ?? false,
        click: () => dispatch(id),
      };
    },
  );
}

/** 应用菜单：登记的快捷键分在 Sigo / 视图 / 终端三栏，编辑和窗口沿用系统角色。 */
function installAppMenu(
  snapshot: DesktopShortcutSnapshot | undefined,
  dispatch: (id: DesktopMenuAction) => void,
): void {
  const template: MenuItemConstructorOptions[] = [
    {
      label: "Sigo",
      submenu: [
        { role: "about", label: "关于 Sigo" },
        { type: "separator" },
        ...menuItems("app", snapshot, dispatch),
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
    { role: "editMenu", label: "编辑（由系统管理）" },
    {
      label: "视图",
      submenu: [
        ...menuItems("view", snapshot, dispatch),
        { type: "separator" },
        { role: "resetZoom", label: "实际大小" },
        { role: "zoomIn", label: "放大" },
        { role: "zoomOut", label: "缩小" },
        { type: "separator" },
        { role: "togglefullscreen", label: "进入全屏幕" },
        { role: "toggleDevTools", label: "开发者工具" },
      ],
    },
    {
      label: "终端",
      submenu: [
        ...menuItems("terminal", snapshot, dispatch),
        { label: "导航", submenu: menuItems("navigation", snapshot, dispatch) },
      ],
    },
    { role: "windowMenu", label: "窗口（由系统管理）" },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

/** 原生按键正常送入页面；这里仅派发菜单的显式选择。 */
export function createDesktopShortcutMenu() {
  let target: BrowserWindow | undefined;
  let active: DesktopShortcutSnapshot | undefined;
  let request = 0;

  function render(snapshot?: DesktopShortcutSnapshot) {
    active = snapshot;
    installAppMenu(snapshot, (action) => {
      if (active !== snapshot || !snapshot?.available.includes(action) || !target?.isFocused())
        return;
      target.webContents.send(shortcutChannels.command, {
        document: snapshot.document,
        generation: snapshot.generation,
        request: ++request,
        action,
      });
    });
  }

  render();
  return {
    attach(view: BrowserWindow) {
      target = view;
      render();
      const clear = () => {
        if (target === view) render();
      };
      // 主框架提交新文档时清旧菜单。应用内路由仅更新作用域代次。
      view.webContents.on("did-navigate", clear);
      view.webContents.on("render-process-gone", clear);
      view.once("closed", () => {
        if (target !== view) return;
        target = undefined;
        render();
      });
    },
    sync(raw: unknown) {
      const parsed = desktopShortcutSnapshotSchema.safeParse(raw);
      if (!parsed.success) return;
      const next = parsed.data;
      if (active && (active.document !== next.document || active.generation >= next.generation))
        return;
      render(next);
    },
    result(raw: unknown) {
      const parsed = desktopShortcutResultSchema.safeParse(raw);
      if (!parsed.success) return;
      const result = parsed.data;
      if (
        result.outcome === "stale" &&
        result.request === request &&
        active?.document === result.document &&
        active.generation === result.generation
      )
        render();
    },
  };
}
