import { fetch } from "expo/fetch";

import {
  EnvironmentError,
  type EnvironmentConnection,
  type EnvironmentReply,
} from "./connection.ts";
import { loadDevice } from "./device-key.ts";
import { joinEnvironment } from "./join.ts";

// 直连：终端链接里的 HTTPS origin（开发构建另放行 http://127.0.0.1）。设备先用邀请码配对，
// AccessSession 是环境下发的 cookie，由系统网络栈保存。

async function post(origin: string, path: string, body: object, signal: AbortSignal) {
  const response = await fetch(origin + path, {
    method: "POST",
    headers: { Origin: origin, "Content-Type": "application/json" },
    credentials: "include",
    redirect: "error",
    body: JSON.stringify(body),
    signal,
  });
  const reply: EnvironmentReply = {
    status: response.status,
    async *chunks() {
      if (!response.body) return;
      const reader = response.body.getReader();
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) return;
          yield value;
        }
      } finally {
        await reader.cancel().catch(() => undefined);
        reader.releaseLock();
      }
    },
    async discard() {
      await response.body?.cancel().catch(() => undefined);
    },
  };
  return reply;
}

export function directConnection(origin: string): EnvironmentConnection {
  const connection: EnvironmentConnection = {
    id: origin,
    post: (path, body, signal) => post(origin, path, body, signal),
    device: () => loadDevice(origin),
    async join(signal) {
      const device = await loadDevice(origin);
      if (!device) throw new EnvironmentError(401);
      await joinEnvironment(connection.post, device, undefined, signal);
    },
  };
  return connection;
}
