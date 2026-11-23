// 主屏随抽屉平移时的四角圆角 = 设备屏幕圆角（ADR-0286 §5）。系统没有公开 API（`_displayCornerRadius` 是私有的，
// 不用），故按机型表取值：iPhone 以逻辑分辨率（pt，竖屏宽 × 高）区分机型族，值取公开实测的屏幕圆角。
// 同一分辨率下有多个圆角的机型族取其中最小值；未知机型（含 Android）回落到保守值——圆角画小了只是比屏幕
// 圆角略方，画大了会在屏角露出黑边，故宁小勿大。Home 键机型是直角屏，取 0。

/** 未知机型的保守圆角（pt）：比表里任何全面屏 iPhone 都小。 */
export const FALLBACK_CORNER_RADIUS = 24;

const IPHONE_CORNER_RADIUS: Readonly<Record<string, number>> = {
  // Home 键机型（SE 1/2/3、6–8、6–8 Plus）：直角屏
  "320x568": 0,
  "375x667": 0,
  "414x736": 0,
  // X / XS / 11 Pro（39）与 12 mini / 13 mini（44）同分辨率，取小
  "375x812": 39,
  // XR / 11（41.5）与 XS Max / 11 Pro Max（39）同分辨率，取小
  "414x896": 39,
  // 12 / 12 Pro / 13 / 13 Pro / 14 / 16e
  "390x844": 47.33,
  // 12 Pro Max / 13 Pro Max / 14 Plus
  "428x926": 53.33,
  // 14 Pro / 15 / 15 Pro / 16
  "393x852": 55,
  // 14 Pro Max / 15 Plus / 15 Pro Max / 16 Plus
  "430x932": 55,
  // 16 Pro / 17 / 17 Pro
  "402x874": 62,
  // 16 Pro Max / 17 Pro Max
  "440x956": 62,
};

/** 按屏幕逻辑尺寸取设备屏幕圆角（pt）。横竖屏都认。 */
export function deviceCornerRadius(os: string, width: number, height: number): number {
  if (os !== "ios") return FALLBACK_CORNER_RADIUS;
  const short = Math.round(Math.min(width, height));
  const long = Math.round(Math.max(width, height));
  return IPHONE_CORNER_RADIUS[`${short}x${long}`] ?? FALLBACK_CORNER_RADIUS;
}
