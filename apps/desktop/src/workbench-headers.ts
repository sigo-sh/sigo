/**
 * 桌面工作台协议（`sigo-local://workbench/`）每个响应都带的安全头：页面、静态文件、拒绝、
 * 本机接口与经中继转发的另一台电脑的接口一律带上。内容与原来本机私有监听下发的一致（ADR-0011）。
 */
export const WORKBENCH_HEADERS: Readonly<Record<string, string>> = {
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy":
    "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; base-uri 'none'; frame-ancestors 'none'; frame-src 'none'; form-action 'self'",
};
