import { BRAND_ACCENT, parseColor } from "@sigo/design-tokens";
import {
  describeCompanionHolder,
  type CompanionHolder,
  type CompanionHostState,
} from "@sigo/environment/contract";
import { Menu, nativeImage, Tray, type NativeImage } from "electron";

import type { DesktopAccountState } from "./account.ts";

/**
 * 托盘第一行的 Companion 状态。`online` 表示 Companion 在运行且这台电脑挂在账号上（手机能经中继连上）；
 * `local_only` 是 Companion 在运行但没挂上账号（没配置账号服务、挂载失败或配额已满）。
 */
export type TrayStatus =
  | { kind: "online" | "local_only" | "signed_out" | "restarting" | "stopped" }
  | { kind: "external"; holder: CompanionHolder };

/** 由托管状态和桌面账号状态算出托盘状态。另一个宿主在运行、重启中优先于账号状态。 */
export function trayStatus(host: CompanionHostState, account: DesktopAccountState): TrayStatus {
  switch (host.state) {
    case "external":
      return { kind: "external", holder: host.holder };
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
    case "external":
      return describeCompanionHolder(status.holder).headline;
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

/** 品牌靛蓝（浅色）的 8 位 RGB，来自 design-tokens。 */
function brandRgb() {
  const { r, g, b } = parseColor(BRAND_ACCENT.light, () => {
    throw new Error("The brand accent must be a literal color.");
  });
  return { r: Math.round(r * 255), g: Math.round(g * 255), b: Math.round(b * 255) };
}

/**
 * macOS 用黑色模板图标，由系统按菜单栏深浅色着色；其他平台用品牌靛蓝（`BRAND_ACCENT.light`）。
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
  return nativeImage.createFromBitmap(glyph(16, brandRgb()), { width: 16, height: 16 });
}

/**
 * 所有平台的托盘（macOS 菜单栏）：第一行只读显示 Companion 状态，下面是「打开 Sigo」和「退出 Sigo」。
 * 「退出 Sigo」只发起退出；在线时的确认由主进程在 before-quit 里统一处理，和应用菜单、Dock、Cmd+Q 一样。
 */
export class SigoTray {
  readonly #tray: Tray;
  readonly #actions: { open: () => void; quit: () => void };
  #status: TrayStatus;
  #label: string;

  constructor(status: TrayStatus, actions: { open: () => void; quit: () => void }) {
    this.#tray = new Tray(trayIcon());
    this.#actions = actions;
    this.#status = status;
    this.#label = statusLabel(status);
    this.#render();
    // macOS 点菜单栏图标弹出菜单；其他平台单击直接找回窗口，右键弹菜单。
    if (process.platform !== "darwin") this.#tray.on("click", () => actions.open());
  }

  /** 最近一次显示的状态；主进程据此决定退出前是否确认。 */
  get status(): TrayStatus {
    return this.#status;
  }

  show(status: TrayStatus): void {
    this.#status = status;
    const label = statusLabel(status);
    if (label === this.#label) return;
    this.#label = label;
    this.#render();
  }

  #render() {
    this.#tray.setToolTip(`Sigo · ${this.#label}`);
    this.#tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: this.#label, enabled: false },
        { label: "打开 Sigo", click: () => this.#actions.open() },
        { type: "separator" },
        { label: "退出 Sigo", click: () => this.#actions.quit() },
      ]),
    );
  }
}
