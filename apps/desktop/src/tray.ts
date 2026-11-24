import { Menu, nativeImage, Tray } from "electron";

/** 16×16 的实心圆点图标，按 BGRA 位图生成，不依赖图片资源。 */
function trayIcon() {
  const size = 16;
  const pixels = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const inside = (x - 7.5) ** 2 + (y - 7.5) ** 2 <= 36;
      pixels.writeUInt32LE(inside ? 0xffd9574f : 0, (y * size + x) * 4);
    }
  return nativeImage.createFromBitmap(pixels, { width: size, height: size });
}

/** 没有 Dock 的平台上，关窗后从托盘找回窗口或退出（退出会停止 Companion）。 */
export function createTray(actions: { open: () => void; quit: () => void }): Tray {
  const tray = new Tray(trayIcon());
  tray.setToolTip("Herdbeat");
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: "打开 Herdbeat", click: () => actions.open() },
      { type: "separator" },
      { label: "退出 Herdbeat", click: () => actions.quit() },
    ]),
  );
  tray.on("click", () => actions.open());
  return tray;
}
