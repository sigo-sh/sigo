// 桌面夹具用 `-r` 预加载进 Electron 主进程（早于桌面入口）：
// - 记下最近一次设置的托盘菜单，测试经 `globalThis.sigoTrayMenu` 读状态行、点菜单项。不改托盘本身，系统托盘照常显示。
// - 数主进程 fork 了几次 Companion 的 utility process（`globalThis.sigoUtilityForks`）：命令行 Companion 先在运行时桌面不该起子进程抢锁。
//   终端 Host（`Sigo Terminal Host`，SIGO-178）与 Companion 无关、每开一个窗口就会起，不计。
const { Tray, utilityProcess } = require("electron");

const setContextMenu = Tray.prototype.setContextMenu;
Tray.prototype.setContextMenu = function (menu) {
  globalThis.sigoTrayMenu = menu;
  return setContextMenu.call(this, menu);
};

globalThis.sigoUtilityForks = 0;
const fork = utilityProcess.fork;
utilityProcess.fork = function (...args) {
  if (args[2]?.serviceName === "Sigo Companion") globalThis.sigoUtilityForks++;
  return fork.apply(this, args);
};
