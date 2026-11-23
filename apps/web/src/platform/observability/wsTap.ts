// HL WS 入站帧调试 tap 的 DEV 装配（kernel 侧录制点见 @sigla/shared-kernel wsTap）。
// 仅 DEV：模块加载即 enable（早于 transport 建连 → 录到第 0 帧）并挂 window.__hlTap。
// prod：import.meta.env.DEV 为 false，整段不执行，window.__hlTap 不存在（零成本）。
//
// 用法（浏览器 console / Playwright browser_evaluate）：
//   __hlTap.stats()              // 各 channel 帧数，速查谁在动
//   __hlTap.dump("l2Book")       // 按 channel key 子串过滤回放
//   __hlTap.dump()               // 全部缓存帧（每 channel 各留最近 500 帧，按时刻升序）
//   __hlTap.clear()              // 清空缓存重录
//   __hlTap.disable()/.enable()  // 手动开关
import { wsTap, type WsTap } from "@sigla/shared-kernel";

declare global {
  interface Window {
    __hlTap?: WsTap;
  }
}

if (import.meta.env.DEV) {
  wsTap.enable();
  window.__hlTap = wsTap;
}
