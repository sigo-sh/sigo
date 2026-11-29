// macOS 原生画布原型的 Electron 主进程（SIGO-190，ADR-0019）。不进桌面工作台、默认不启用：只由
// `pnpm --filter @sigo/terminal-native-canvas prototype` 起（见 scripts/prototype.ts，它先起隔离 core 与干净 shell）。
//
// 一个窗口：网页（工具栏、网页菜单 / 浮层、可拖动的小块）+ 一块原生画布（NSView + CAMetalLayer），
// 画布在网页之上（above）或之下（below，网页对应区域透明）。终端 Host 原生模块直接在主进程里订阅终端，
// 差分帧交给原生画布画；原生画布 NSTextInputClient 收到的按键编码后经同一个订阅写回 core。
import { join } from "node:path";

import { loadTerminalHost } from "@sigo/terminal-host/node";
import { app, BrowserWindow, ipcMain } from "electron";

import { loadNativeCanvas, type NativeCanvas } from "../src/node.ts";

interface Settings {
  readonly socket: string;
  readonly coreId: string;
  readonly address: string;
  readonly layer: "above" | "below";
  readonly pacing: "display-link" | "immediate";
  readonly immediatePresent: boolean;
  readonly fontSize: number;
  readonly bounds: { x: number; y: number; width: number; height: number } | undefined;
}

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`缺环境变量 ${name}（用 scripts/prototype.ts 启动）`);
  return value;
}

function readBounds(value: string | undefined): Settings["bounds"] {
  const parts = value?.split(",").map(Number);
  if (!parts || parts.length !== 4 || parts.some((part) => !Number.isFinite(part)))
    return undefined;
  const [x = 0, y = 0, width = 1200, height = 800] = parts;
  return { x, y, width, height };
}

function readSettings(): Settings {
  const fontSize = Number(process.env.SIGO_NATIVE_CANVAS_FONT_SIZE ?? "14");
  return {
    socket: required("SIGO_NATIVE_CANVAS_SOCKET"),
    coreId: required("SIGO_NATIVE_CANVAS_CORE_ID"),
    address: required("SIGO_NATIVE_CANVAS_TERMINAL"),
    layer: process.env.SIGO_NATIVE_CANVAS_LAYER === "below" ? "below" : "above",
    pacing: process.env.SIGO_NATIVE_CANVAS_PACING === "immediate" ? "immediate" : "display-link",
    immediatePresent: process.env.SIGO_NATIVE_CANVAS_PRESENT === "immediate",
    fontSize: Number.isFinite(fontSize) && fontSize >= 6 && fontSize <= 72 ? fontSize : 14,
    bounds: readBounds(process.env.SIGO_NATIVE_CANVAS_BOUNDS),
  };
}

const PACKAGE_ROOT = join(import.meta.dirname, "..", "..");

async function main(): Promise<void> {
  const settings = readSettings();
  const canvasModule = loadNativeCanvas({ root: PACKAGE_ROOT });
  if (canvasModule.kind !== "loaded") throw new Error(`原生画布不可用：${canvasModule.reason}`);
  const host = loadTerminalHost();
  if (host.kind !== "loaded") throw new Error(`终端 Host 不可用：${host.reason}`);

  await app.whenReady();
  const window = new BrowserWindow({
    width: settings.bounds?.width ?? 1200,
    height: settings.bounds?.height ?? 800,
    ...(settings.bounds && { x: settings.bounds.x, y: settings.bounds.y }),
    title: `原生画布原型（${settings.layer} · ${settings.pacing}）`,
    // 挖洞模式：网页底透明（窗口本身不开 transparent，保留标题栏与红绿灯），原生画布从网页透明处露出来。
    ...(process.env.SIGO_NATIVE_CANVAS_TRANSPARENT_WINDOW === "1" && { transparent: true }),
    backgroundColor: settings.layer === "below" ? "#00000000" : "#1b1b1f",
    webPreferences: {
      preload: join(PACKAGE_ROOT, "dist", "prototype", "preload.cjs"),
      contextIsolation: true,
      sandbox: true,
    },
  });

  let canvas: NativeCanvas | undefined;
  let seq = 0;
  let grid: { cols: number; rows: number } | undefined;
  const observation = host.native.observeTerminal(
    [settings.socket],
    settings.coreId,
    settings.address,
    (event) => {
      if (event.kind === "frame") canvas?.applyFrame(event.frame);
      else if (event.kind === "end") console.error(`订阅结束：${event.reason}`);
      else if (event.kind === "control") console.error(`接管：${event.state}`);
      else if (event.kind === "unsent") console.error(`输入 ${event.seq} 没有发出`);
    },
  );

  canvas = canvasModule.native.create(
    window.getNativeWindowHandle(),
    {
      above: settings.layer === "above",
      fontSize: settings.fontSize,
      pacing: settings.pacing,
      immediatePresent: settings.immediatePresent,
    },
    (event) => {
      if (event.kind === "input") {
        observation.input(seq, event.bytes);
        seq = (seq + 1) >>> 0;
      } else if (event.kind === "error") console.error(`原生画布：${event.message}`);
    },
  );

  ipcMain.on("native-canvas-pane", (event, rect: unknown) => {
    if (event.sender !== window.webContents || !canvas || !isRect(rect)) return;
    const next = canvas.place(rect, window.webContents.getZoomFactor());
    if (grid?.cols === next.cols && grid.rows === next.rows) return;
    grid = next;
    // 原型窗口一打开就以画布网格接管（隔离 core 里的干净 shell），之后尺寸跟窗格走。
    observation.take(next.cols, next.rows);
  });
  ipcMain.on("native-canvas-focus", (event) => {
    if (event.sender === window.webContents) canvas?.focus();
  });
  ipcMain.on("native-canvas-note", (event, text: unknown) => {
    if (event.sender === window.webContents && typeof text === "string")
      console.info(`页面：${text.slice(0, 500)}`);
  });
  // 窗口到前台时键盘交给画布：按键到像素工具往最前的窗口注入按键。
  window.on("focus", () => canvas?.focus());

  const stats = setInterval(() => {
    if (canvas) console.info(`画布统计 ${JSON.stringify(canvas.stats())}`);
  }, 5000);
  window.on("closed", () => {
    clearInterval(stats);
    canvas?.destroy();
    canvas = undefined;
    observation.close();
    app.quit();
  });

  await window.loadFile(join(PACKAGE_ROOT, "prototype", "index.html"), {
    query: { layer: settings.layer, open: process.env.SIGO_NATIVE_CANVAS_OPEN ?? "" },
  });
  canvas.focus();
}

function isRect(value: unknown): value is { x: number; y: number; width: number; height: number } {
  if (typeof value !== "object" || value === null) return false;
  return ["x", "y", "width", "height"].every((key) => {
    const part: unknown = Reflect.get(value, key);
    return typeof part === "number" && Number.isFinite(part) && part >= 0 && part < 100_000;
  });
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  app.exit(1);
});
