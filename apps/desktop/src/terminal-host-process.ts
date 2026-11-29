import { loadTerminalHost, serveTerminalHostConnections } from "@sigo/terminal-host/node";

// 终端 Host：在独立的 Electron utility process 里加载 Rust 原生模块（napi-rs + libghostty-vt），持有终端状态
// （ADR-0017）。主进程开窗时转来渲染端端口，之后数据只在端口上走，不经主进程。原生模块加载不了时照常接端口，
// 在握手里报不可用的原因。
const host = loadTerminalHost();
if (host.kind === "loaded")
  console.info(`终端 Host ${host.info.version} 已加载（${host.source}：${host.path}）`);
else console.warn(`终端 Host 不可用：${host.reason}`);
serveTerminalHostConnections(process.parentPort, host);
