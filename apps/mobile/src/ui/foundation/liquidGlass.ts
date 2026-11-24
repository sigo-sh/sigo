// Liquid Glass 可用判定：iOS 26 起才有系统玻璃；iOS < 26 与 Android 一律退回实色 `float`。
// 纯函数，不 import react-native；调用点直接传 RN `Platform`，测试可自由构造版本号。
// Herdbeat 没有「降低透明度」以外的玻璃自定义，无障碍回退交给系统玻璃自身处理。

export interface PlatformInfo {
  readonly OS: string;
  readonly Version: string | number;
}

export function supportsLiquidGlass({ OS, Version }: PlatformInfo): boolean {
  return OS === "ios" && Number.parseInt(String(Version), 10) >= 26;
}
