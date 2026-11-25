// 桌面夹具用 `-r` 预加载进 Electron 主进程（早于桌面入口）：记下最近一次设置的托盘菜单，
// 测试经 `globalThis.sigoTrayMenu` 读状态行、点菜单项。不改托盘本身，系统托盘照常显示。
const { Tray } = require("electron");

const setContextMenu = Tray.prototype.setContextMenu;
Tray.prototype.setContextMenu = function (menu) {
  globalThis.sigoTrayMenu = menu;
  return setContextMenu.call(this, menu);
};
