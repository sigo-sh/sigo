import { homedir } from "node:os";
import { join } from "node:path";

import { readLocalCredential } from "@sigo/access/server";
import { resolveCoreSource } from "@sigo/environment/server";
import {
  loadTerminalHost,
  sealHostAttachment,
  serveTerminalHostConnections,
} from "@sigo/terminal-host/node";

// 终端 Host：在独立的 Electron utility process 里加载 Rust 原生模块（napi-rs + libghostty-vt），持有终端状态
// （ADR-0017）。主进程开窗时转来渲染端端口，之后数据只在端口上走，不经主进程。原生模块加载不了时照常接端口，
// 在握手里报不可用的原因。
const host = loadTerminalHost();
if (host.kind === "loaded")
  console.info(`终端 Host ${host.info.version} 已加载（${host.source}：${host.path}）`);
else console.warn(`终端 Host 不可用：${host.reason}`);

// 订阅时取本机 core 的规则与 Companion 相同（HC_SOCKET → 保存的选择 → 本机扫描），每次订阅重新解析，
// 换了 core 选择后下一次打开即生效；Host 按 core id 在这些 socket 里认出要连的那个。
const stateDirectory = process.env.SIGO_STATE_DIR || join(homedir(), ".sigo");
serveTerminalHostConnections(process.parentPort, host, {
  reportRoute: true,
  sealWindowAttachment(route, scope) {
    const credential = readLocalCredential(stateDirectory);
    return credential && sealHostAttachment(route, credential.secret, scope);
  },
  sockets: async () => (await resolveCoreSource(stateDirectory)).sockets,
});
