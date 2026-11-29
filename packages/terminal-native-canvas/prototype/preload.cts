// 原型窗口的 preload（sandbox 只支持 CommonJS）：页面报窗格矩形、请求把键盘焦点交给原生画布。
const electron: typeof import("electron") = require("electron");

electron.contextBridge.exposeInMainWorld("nativeCanvasPrototype", {
  /** 窗格矩形（CSS 像素，相对网页视图左上角）。 */
  reportPane: (rect: { x: number; y: number; width: number; height: number }) =>
    electron.ipcRenderer.send("native-canvas-pane", rect),
  focusTerminal: () => electron.ipcRenderer.send("native-canvas-focus"),
  /** 页面记录的浮层 / 拖拽观察（主进程打到日志，供层级结论引用）。 */
  note: (text: string) => electron.ipcRenderer.send("native-canvas-note", text),
});
