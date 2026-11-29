// Node / Electron utilityProcess 入口：加载原生模块、接管渲染端端口。渲染端用 `./client` 与 `./contract`。
export { loadTerminalHost, type LoadedTerminalHost, type LoadOptions } from "./native.ts";
export {
  serveTerminalHostConnections,
  serveTerminalHostPort,
  type TerminalHostConnectMessage,
  type TerminalHostParent,
  type TerminalHostPort,
} from "./port.ts";
// 远程 Host 通道（SIGO-189）：Companion 内嵌 Host，经中继或本机回环把差分推给远端。
export {
  REMOTE_BUDGET_MAX,
  REMOTE_BUDGET_MIN,
  RemotePacer,
  type RemotePacerOptions,
  type RemotePacerStats,
} from "./remote-pacer.ts";
export {
  serveRemoteTerminalHost,
  type RemoteServeOptions,
  type RemoteTerminalHost,
} from "./remote-serve.ts";
export {
  RemoteRecordReader,
  remoteScreenOpenSchema,
  remoteScreenUpdateSchema,
  type RemoteHostRequest,
} from "./remote.ts";
