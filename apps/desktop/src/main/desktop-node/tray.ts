import { Menu, nativeImage, Tray, type MenuItemConstructorOptions } from "electron";

import type { Locale } from "@sigla/i18n-locales";

import type { DesktopNodeMain } from "./desktopNodeMain";
import { trayHeadline, trayText, trayTitle } from "./trayText";

/**
 * 托盘（规格 §10.5，SIGLA-2248；照稿 `web-desktop-tray` 还原，SIGLA-2266）：只用菜单栏图标，Bot 在用这台电脑时图标变实心并在
 * 旁边显示来源（Routine 来源写 Routine 名）；开关关着时图标置灰。
 * 菜单 = 状态行 · 电脑名 · 停止（停当前调用与排队中的确认，开关与后台命令不变）· 后台命令（每条摘要 + 已运行时长 + 单独停止、
 * 停止全部；在跑时标「阻止睡眠中」，SIGLA-2256）· 开关 · 信任 · 最近活动（本机活动记录页）· 打开 Sigla。
 *
 * 🔒 托盘只做收紧（停止 / 关开关）与打开窗口；放宽（信任等）不在这里完成（ADR-0275 §1）。
 * 开关在托盘上可以打开：打开只是让 Bot 能「请求」，每个动作仍要加固确认窗放行。
 */

// 32×32 模板图（@2x）：空心环 = 空闲，实心圆 = 使用中。
const IDLE_ICON =
  "iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAAAXklEQVR42u2XUQ4AIAhCvf+l7QoWGrjB5i++lqlFWMuUxaAlHgFJMGiJYRAqAGIEQ3ScAvLousMnn+5KvvabeMsGMIAB9gN8bUT0ViwxjOjj2BuRzFIqs5ZLfEysMR1aa1a4f7qqNQAAAABJRU5ErkJggg==";
const ACTIVE_ICON =
  "iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAAATUlEQVR42u2XwQkAQAjD3H/p3gqCeK2QQN/Nz1oFx1AztuIVEQ1jKx6LWAW0FGt5W8IqoE9BAAEEEMgV4BZEnGMWUcwojZnlEY8JrPEAL8kt79Zi6fQAAAAASUVORK5CYII=";

/** 开关关着时图标的不透明度（稿 0.45）。 */
const OFF_ICON_ALPHA = 0.45;

function icon(base64: string, alpha = 1) {
  let image = nativeImage.createFromBuffer(Buffer.from(base64, "base64"), { scaleFactor: 2 });
  if (alpha < 1) {
    // 模板图只看 alpha：按比例压低 alpha 通道即置灰（系统仍按明暗外观着色）。
    // 🔴 `toBitmap` 给的是像素（@2x = 点数 × 2），`createFromBitmap` 的宽高也按像素给。
    const { width, height } = image.getSize();
    const bitmap = Buffer.from(image.toBitmap({ scaleFactor: 2 }));
    for (let i = 3; i < bitmap.length; i += 4) bitmap[i] = Math.round((bitmap[i] ?? 0) * alpha);
    image = nativeImage.createFromBitmap(bitmap, {
      width: width * 2,
      height: height * 2,
      scaleFactor: 2,
    });
  }
  image.setTemplateImage(true);
  return image;
}

/** 本机活动记录页（SIGLA-2264 `web-bot-audit-log`），不含 locale 段。 */
const RECENT_ACTIVITY_ROUTE = "/bot/activity-log";

export function installTray({
  node,
  locale,
  openWindow,
  openRoute,
}: {
  node: DesktopNodeMain;
  locale: () => Locale;
  openWindow: () => void;
  /** 打开窗口并导航到 App 内路由（不含 locale 段）。 */
  openRoute: (route: string) => void;
}): void {
  if (process.platform !== "darwin") return;
  const idle = icon(IDLE_ICON);
  const active = icon(ACTIVE_ICON);
  const off = icon(IDLE_ICON, OFF_ICON_ALPHA);
  let tray: Tray | null = null;
  /** 有后台命令在跑时每分钟重画一次（已运行时长）。 */
  let ticker: NodeJS.Timeout | null = null;

  const render = () => {
    const status = node.status();
    if (status.name === null) {
      tray?.destroy();
      tray = null;
      return;
    }
    tray ??= new Tray(idle);
    const text = trayText(locale());
    const activity = node.activity();
    const background = node.background();
    tray.setImage(!status.enabled ? off : activity.active ? active : idle);
    tray.setTitle(trayTitle(activity.active, activity.source));
    const headline = trayHeadline(text, {
      online: status.connection === "online",
      enabled: status.enabled,
      active: activity.active,
      source: activity.source,
      backgroundCount: background.length,
    });
    tray.setToolTip(headline);
    if (background.length > 0 && ticker === null) ticker = setInterval(render, 60_000);
    if (background.length === 0 && ticker !== null) {
      clearInterval(ticker);
      ticker = null;
    }
    const backgroundItems: MenuItemConstructorOptions[] =
      background.length === 0
        ? []
        : [
            { type: "separator" },
            {
              label: `${text.backgroundHeading} · ${text.preventingSleep}`,
              enabled: false,
            },
            ...background.map((command): MenuItemConstructorOptions => ({
              label: text.backgroundItem(
                command.summary.length > 60 ? `${command.summary.slice(0, 59)}…` : command.summary,
                Math.max(0, Math.floor((Date.now() - Date.parse(command.startedAt)) / 60_000)),
              ),
              submenu: [
                { label: text.stopCommand, click: () => node.stopBackground(command.commandId) },
              ],
            })),
            { label: text.stopAllBackground, click: () => node.stopBackground(null) },
          ];
    // 菜单宽度随最长一行自适应（NSMenu 本来如此）；只有后台命令条目截到 60 字符（上面）。
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: headline, enabled: false },
        { label: status.name, enabled: false },
        { type: "separator" },
        { label: text.stop, enabled: activity.active, click: () => node.stop() },
        ...backgroundItems,
        { type: "separator" },
        {
          label: text.allow,
          type: "checkbox",
          checked: status.enabled,
          click: (item) => node.setEnabled(item.checked),
        },
        {
          // 打开只能请求（弹加固确认窗）；关闭是收紧，直接生效（ADR-0275 §5）。
          label: status.trusted ? text.trusted : text.trust,
          type: "checkbox",
          checked: status.trusted,
          enabled: status.enabled,
          click: () => {
            if (status.trusted) node.closeTrust("tray");
            else node.requestTrust("tray");
          },
        },
        { type: "separator" },
        { label: text.recentActivity, click: () => openRoute(RECENT_ACTIVITY_ROUTE) },
        { label: text.openSigla, click: openWindow },
      ]),
    );
  };

  node.onStatus(render);
  render();
}
