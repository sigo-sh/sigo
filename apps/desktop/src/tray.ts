import { dialog, Menu, nativeImage, Tray, type NativeImage } from "electron";

import type { DesktopAccountState } from "./account.ts";
import type { CompanionHostState } from "./companion-messages.ts";

/**
 * 托盘第一行的 Companion 状态。`online` 表示 Companion 在运行且这台电脑挂在账号上（手机能经中继连上）；
 * `local_only` 是 Companion 在运行但没挂上账号（没配置账号服务、挂载失败或配额已满）。
 */
export type TrayStatus =
  | { kind: "online" | "local_only" | "signed_out" | "restarting" | "stopped" }
  | { kind: "blocked"; host: "desktop" | "cli" };

/** 由托管状态和桌面账号状态算出托盘状态。被挡住、重启中优先于账号状态。 */
export function trayStatus(host: CompanionHostState, account: DesktopAccountState): TrayStatus {
  switch (host.state) {
    case "blocked_by_cli":
      return { kind: "blocked", host: host.holder.host };
    case "restarting":
    case "stopped":
      return { kind: host.state };
    case "running":
      break;
  }
  switch (account.kind) {
    case "unavailable":
      return { kind: "local_only" };
    case "signed_in":
      return { kind: account.link === "linked" ? "online" : "local_only" };
    case "signed_out":
      // `sigo login` 挂到账号的电脑：桌面没有会话，Companion 照样接入中继。
      return { kind: account.linked ? "online" : "signed_out" };
    case "signing_in":
      return { kind: "signed_out" };
  }
}

function statusLabel(status: TrayStatus): string {
  switch (status.kind) {
    case "online":
      return "在线";
    case "local_only":
      return "仅本机";
    case "signed_out":
      return "未登录";
    case "restarting":
      return "Companion 重启中";
    case "stopped":
      return "Companion 已停止";
    case "blocked":
      return status.host === "cli"
        ? "Companion 已在命令行运行"
        : "Companion 已在另一个 Sigo 桌面 App 运行";
  }
}

/** 按 BGRA 位图画一个圆环加中心圆点，4×4 超采样抗锯齿。 */
function glyph(size: number, color: { r: number; g: number; b: number }): Buffer {
  const pixels = Buffer.alloc(size * size * 4);
  const center = size / 2;
  const unit = size / 16;
  const inside = (x: number, y: number) => {
    const distance = Math.hypot(x - center, y - center);
    return (distance <= 7 * unit && distance >= 5 * unit) || distance <= 2.5 * unit;
  };
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      let covered = 0;
      for (let sy = 0; sy < 4; sy++)
        for (let sx = 0; sx < 4; sx++)
          if (inside(x + (sx + 0.5) / 4, y + (sy + 0.5) / 4)) covered++;
      const offset = (y * size + x) * 4;
      pixels[offset] = color.b;
      pixels[offset + 1] = color.g;
      pixels[offset + 2] = color.r;
      pixels[offset + 3] = Math.round((covered / 16) * 255);
    }
  return pixels;
}

/**
 * macOS 用黑色模板图标，由系统按菜单栏深浅色着色；其他平台用品牌靛蓝（浅色 #4F57D9）。
 * 位图在代码里生成，不依赖图片资源。
 */
function trayIcon(): NativeImage {
  if (process.platform === "darwin") {
    const image = nativeImage.createFromBitmap(glyph(32, { r: 0, g: 0, b: 0 }), {
      width: 32,
      height: 32,
      scaleFactor: 2,
    });
    image.setTemplateImage(true);
    return image;
  }
  return nativeImage.createFromBitmap(glyph(16, { r: 0x4f, g: 0x57, b: 0xd9 }), {
    width: 16,
    height: 16,
  });
}

/** 在线时退出前确认：退出会停止 Companion，手机就连不上这台电脑了。返回是否继续退出。 */
async function confirmQuit(): Promise<boolean> {
  const { response } = await dialog.showMessageBox({
    type: "warning",
    message: "退出 Sigo？",
    detail: "退出后手机将无法连接这台电脑。",
    buttons: ["退出", "取消"],
    defaultId: 0,
    cancelId: 1,
  });
  return response === 0;
}

/**
 * 所有平台的托盘（macOS 菜单栏）：第一行只读显示 Companion 状态，下面是「打开 Sigo」和「退出 Sigo」。
 * 只有在线时退出才确认。
 */
export class SigoTray {
  readonly #tray: Tray;
  readonly #actions: { open: () => void; quit: () => void };
  #status: TrayStatus;
  #confirming = false;

  constructor(status: TrayStatus, actions: { open: () => void; quit: () => void }) {
    this.#tray = new Tray(trayIcon());
    this.#actions = actions;
    this.#status = status;
    this.#render();
    // macOS 点菜单栏图标弹出菜单；其他平台单击直接找回窗口，右键弹菜单。
    if (process.platform !== "darwin") this.#tray.on("click", () => actions.open());
  }

  show(status: TrayStatus): void {
    if (
      status.kind === this.#status.kind &&
      (status.kind !== "blocked" ||
        (this.#status.kind === "blocked" && status.host === this.#status.host))
    )
      return;
    this.#status = status;
    this.#render();
  }

  #render() {
    const label = statusLabel(this.#status);
    this.#tray.setToolTip(`Sigo · ${label}`);
    this.#tray.setContextMenu(
      Menu.buildFromTemplate([
        { label, enabled: false },
        { label: "打开 Sigo", click: () => this.#actions.open() },
        { type: "separator" },
        { label: "退出 Sigo", click: () => void this.#quit() },
      ]),
    );
  }

  async #quit() {
    if (this.#status.kind !== "online") {
      this.#actions.quit();
      return;
    }
    // 确认框开着时再点一次不叠第二个。
    if (this.#confirming) return;
    this.#confirming = true;
    try {
      if (await confirmQuit()) this.#actions.quit();
    } finally {
      this.#confirming = false;
    }
  }
}
