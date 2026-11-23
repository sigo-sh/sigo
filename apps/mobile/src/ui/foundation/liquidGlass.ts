// Liquid Glass 可用判定（ADR-0203 决策 7 / 9）：iOS 26 起才有系统玻璃；iOS < 26 的自定义玻璃部位降级为
// 现行 `--float` 实色，Android 不模仿玻璃。判定只看系统版本——「降低透明度」等无障碍回退由系统玻璃自己处理。
// 收 RN `Platform` 的形状，调用点直接传 `Platform`（本模块不 import react-native，纯函数可单测）。

export interface PlatformInfo {
  readonly OS: string;
  readonly Version: string | number;
}

export function supportsLiquidGlass({ OS, Version }: PlatformInfo): boolean {
  return OS === "ios" && Number.parseInt(String(Version), 10) >= 26;
}
