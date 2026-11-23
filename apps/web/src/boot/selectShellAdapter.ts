import { DESKTOP_BRIDGE_KEY } from "@sigla/desktop-bridge";

import { desktopShellAdapter } from "@/platform/shell-adapter/desktopShellAdapter";
import type { ShellAdapter } from "@/platform/shell-adapter/shellAdapter";
import { webShellAdapter } from "@/platform/shell-adapter/webShellAdapter";

// `VITE_SIGLA_SHELL` 由 vite.config 的 define 在构建期替换成字面量 ⇒ 三元在构建期定值，
// 另一壳的适配器失去引用被 tree-shake（ADR-0210 §2；产物证据见 SIGLA-1762 票 comment）。
// 🔴 别改成运行时探测（如读 `window.siglaDesktop`）：那样两份实现都会进两个产物。
export const selectedShellAdapter: ShellAdapter =
  import.meta.env.VITE_SIGLA_SHELL === "desktop" ? desktopShellAdapter : webShellAdapter;

/**
 * 开发期护栏：Electron 里跑着 web 目标的 bundle（preload 挂了 bridge，选中的却是 web 适配器）。
 * 典型成因是 Electron 连了 web 壳的 7001 dev server——标题栏 / 通知 / 深链 / Agent key 全静默退回 web 实现，
 * 桌面验证全是假结果。只判不选：选择仍在构建期定值，这里不参与挑适配器。
 */
export function shellTargetMismatch(target: string | undefined, hasDesktopBridge: boolean) {
  if (!hasDesktopBridge || target === "desktop") return null;
  return `Sigla desktop shell loaded a web-target renderer (VITE_SIGLA_SHELL=${target ?? "web"}). Start HMR with \`pnpm -F desktop dev:hmr\` instead of pointing Electron at the web dev server.`;
}

if (import.meta.env.DEV && typeof window !== "undefined") {
  const mismatch = shellTargetMismatch(
    import.meta.env.VITE_SIGLA_SHELL,
    DESKTOP_BRIDGE_KEY in window,
  );
  if (mismatch) {
    // 直接占满页面再抛：只抛的话首屏白板，原因埋在 console 里。
    document.body.textContent = mismatch;
    document.body.style.cssText =
      "margin:0;padding:48px;font:14px/1.6 ui-monospace,monospace;background:#7f1d1d;color:#fff;white-space:pre-wrap";
    throw new Error(mismatch);
  }
}
