// Node / Electron utilityProcess 入口：加载原生模块、接管渲染端端口。渲染端用 `./client` 与 `./contract`。
export { loadTerminalHost, type LoadedTerminalHost, type LoadOptions } from "./native.ts";
export {
  serveTerminalHostConnections,
  serveTerminalHostPort,
  type TerminalHostConnectMessage,
  type TerminalHostParent,
  type TerminalHostPort,
} from "./port.ts";
