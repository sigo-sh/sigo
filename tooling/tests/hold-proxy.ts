import { createServer, request, type IncomingMessage } from "node:http";
import { connect, type AddressInfo, type Socket } from "node:net";

// 验收用的同机反向代理（SIGO-300）：页面从代理地址打开，HTTP 与 WebSocket 原样转给 Companion（Origin 改写成
// Companion 的地址，它只认本机页面来源）。`hold()` 之后，指定路径上 WebSocket 的下行字节先扣在代理里，
// `release()` 时按原顺序放行——在 TCP 层扣，不拆帧，顺序与内容不变。数据通道在 worker 里，Playwright 的
// WebSocket 路由看不到它，所以用代理。

export interface HoldProxy {
  origin: string;
  hold(): void;
  release(): void;
  close(): Promise<void>;
}

export async function startHoldProxy(target: string, holdPath: string): Promise<HoldProxy> {
  const upstream = new URL(target);
  const port = Number(upstream.port);
  let holding = false;
  const gates = new Set<{ flush(): void }>();
  const sockets = new Set<Socket>();

  const rewrite = (incoming: IncomingMessage) => {
    const headers = { ...incoming.headers, host: upstream.host };
    if (headers.origin) headers.origin = upstream.origin;
    return headers;
  };

  const server = createServer((incoming, outgoing) => {
    const forward = request(
      {
        host: upstream.hostname,
        port,
        method: incoming.method,
        path: incoming.url,
        headers: rewrite(incoming),
      },
      (response) => {
        outgoing.writeHead(response.statusCode ?? 502, response.headers);
        response.pipe(outgoing);
      },
    );
    forward.on("error", () => outgoing.destroy());
    incoming.pipe(forward);
  });

  server.on("upgrade", (incoming, client: Socket, head: Buffer) => {
    const backend = connect(port, upstream.hostname);
    sockets.add(client).add(backend);
    const lines = [`${incoming.method} ${incoming.url} HTTP/1.1`];
    for (const [name, value] of Object.entries(rewrite(incoming)))
      for (const item of Array.isArray(value) ? value : [value]) lines.push(`${name}: ${item}`);
    backend.write(lines.join("\r\n") + "\r\n\r\n");
    if (head.length) backend.write(head);
    client.pipe(backend);
    const gated = new URL(incoming.url ?? "/", "http://proxy").pathname === holdPath;
    const held: Buffer[] = [];
    const gate = {
      flush() {
        for (const chunk of held.splice(0)) client.write(chunk);
      },
    };
    if (gated) gates.add(gate);
    backend.on("data", (chunk: Buffer) => {
      if (gated && holding) held.push(chunk);
      else client.write(chunk);
    });
    const end = () => {
      gates.delete(gate);
      client.destroy();
      backend.destroy();
    };
    backend.on("close", end).on("error", end);
    client.on("close", end).on("error", end);
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as AddressInfo;
  return {
    origin: `http://127.0.0.1:${address.port}`,
    hold() {
      holding = true;
    },
    release() {
      holding = false;
      for (const gate of gates) gate.flush();
    },
    async close() {
      for (const socket of sockets) socket.destroy();
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
