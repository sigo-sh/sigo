import type { TerminalLink } from "../terminal-link.ts";
import type { EnvironmentConnection } from "./connection.ts";
import { directConnection } from "./direct.ts";
import { relayConnectionFor } from "./relay.ts";

const direct = new Map<string, EnvironmentConnection>();

/** 终端链接对应的环境连接；同一环境复用同一个对象，视图的 effect 不会因重渲染而重连。 */
export function connectionForLink(link: TerminalLink): EnvironmentConnection {
  if (link.kind === "relay") return relayConnectionFor(link.service, link.environmentId);
  let connection = direct.get(link.origin);
  if (!connection) {
    connection = directConnection(link.origin);
    direct.set(link.origin, connection);
  }
  return connection;
}
