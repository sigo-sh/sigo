// 本地 Notion 远端 MCP 替身（SIGLA-2399）：把 `@sigla/bot/testing` 的 Notion OAuth 授权服务器 + MCP endpoint 替身起成一个 HTTP 服务，供本地 bot
// 跑通「连接 Notion → 读页 / 建页」全链路（真 Notion 只在 staging 验）。
//
//   pnpm exec tsx scripts/fake-notion.mjs            # 默认 127.0.0.1:8799（tsx：要 import 工作区 TS）
//
// bot 本地起时带（只认 SIGLA_ENV=local，部署环境带了 NOTION_MCP_BASE_URL 即按未配置处理）：
//   --var NOTION_MCP_BASE_URL:http://127.0.0.1:8799
//
// 同一 origin 下：/.well-known/*（RFC 9728 / 8414 元数据）、/register（DCR）、/authorize（同意页，可选 workspace / 拒绝）、/token、
// /revoke、/mcp（MCP）、/__fake/*（控制面）。
import { createServer } from "node:http";

import { handleFakeNotionRequest } from "@sigla/bot/testing";

const port = Number(process.env.FAKE_NOTION_PORT ?? "8799");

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
    (await handleFakeNotionRequest(request, { loopback: true })) ??
    new Response("not found", { status: 404 });
  outgoing.writeHead(response.status, Object.fromEntries(response.headers));
  outgoing.end(Buffer.from(await response.arrayBuffer()));
});

server.listen(port, "127.0.0.1", () => {
  console.log(`fake Notion on http://127.0.0.1:${port}`);
});
