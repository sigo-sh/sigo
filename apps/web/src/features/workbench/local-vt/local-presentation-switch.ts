// 本地呈现路径的开关（ADR-0028）：页面入口（`client.tsx`）也要判定，单独放一个不带 wasm 与 worker 依赖的轻模块。
import { readDesktopBridge } from "../../desktop/desktop-workbench.ts";

/** 本页能不能走本地呈现：要跨源隔离（SharedArrayBuffer）。WebKit 不认 COEP credentialless，这时为 false。 */
export function localPresentationAvailable(): boolean {
  return typeof crossOriginIsolated === "boolean" && crossOriginIsolated;
}

/**
 * 过渡开关（SIGO-285 Tracer）：本地呈现路径还没有回看历史、搜索、鼠标上报、图片粘贴，默认不打开，
 * 免得日常使用的本机页面回退；本页 localStorage `sigo:local-presentation` 为 `on` 时打开（验收与体验测量用）。
 * 能力补齐后由后续票改为默认、随 Host 删除（SIGO-295）一起去掉。
 */
export const LOCAL_PRESENTATION_SWITCH = "sigo:local-presentation";

function switchedOn(): boolean {
  try {
    return localStorage.getItem(LOCAL_PRESENTATION_SWITCH) === "on";
  } catch {
    // 存储被禁用（隐私模式等）：按默认关。
    return false;
  }
}

/**
 * 本页走不走本地呈现路径：开关打开、跨源隔离；在桌面壳里另要 bridge 能给数据通道（SIGO-289）。
 * 调用方另查是不是本机电脑（经中继的仍走 Host，直到 SIGO-293）。桌面在开关打开时不再连终端 Host（`client.tsx`）。
 */
export function localPresentationEnabled(): boolean {
  const desktop = readDesktopBridge();
  return switchedOn() && localPresentationAvailable() && (!desktop || !!desktop.terminalRecords);
}
