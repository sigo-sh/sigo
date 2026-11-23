// 本地「所有者自加 MCP」替身（SIGLA-2405）：把 `@sigla/bot/testing` 的自加 MCP 替身起成一个 HTTP 服务，供本地 bot
// 跑通「添加 → 复核 → 调用 / 确认卡 / 漂移」全链路。生产不存在这个后门：bot 只在 SIGLA_ENV=local 认回环 origin。
//
//   pnpm exec tsx scripts/fake-mcp.mjs               # 默认 127.0.0.1:8796（tsx：要 import 工作区 TS）
//
// bot 本地起时带（只认 SIGLA_ENV=local，部署环境带了即忽略）：
//   --var CUSTOM_MCP_DEV_LOOPBACK_ORIGIN:http://127.0.0.1:8796
//
// 添加时 URL 填 http://127.0.0.1:8796/mcp（无认证）、/k/<key>/mcp（URL 带 key）、/h/mcp（header key）或 /o/mcp（OAuth，
// 授权服务器在同一 origin 的 /as，SIGLA-2406）；
// 控制面 /__fake/reset · /__fake/config?drift=&add=&remove=&key=&expire=1 · /__fake/stats。
import { createServer } from "node:http";

import { handleFakeCustomMcpRequest } from "@sigla/bot/testing";

const port = Number(process.env.FAKE_MCP_PORT ?? "8796");

const server = createServer(async (incoming, outgoing) => {
  const chunks = [];
  for await (const chunk of incoming) chunks.push(chunk);
  const request = new Request(`http://127.0.0.1:${port}${incoming.url ?? "/"}`, {
    method: incoming.method,
    headers: Object.fromEntries(
      Object.entries(incoming.headers).filter(([, value]) => typeof value === "string"),
    ),
    ...(chunks.length > 0 ? { body: Buffer.concat(chunks) } : {}),
  });
  const response =
    (await handleFakeCustomMcpRequest(request, { loopback: true })) ??
    new Response("not found", { status: 404 });
  outgoing.writeHead(response.status, Object.fromEntries(response.headers));
  outgoing.end(Buffer.from(await response.arrayBuffer()));
});

server.listen(port, "127.0.0.1", () => {
  console.log(`fake MCP on http://127.0.0.1:${port}`);
});
