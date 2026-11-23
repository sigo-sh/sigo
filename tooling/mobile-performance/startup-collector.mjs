// 冷启动打点采集端（SIG-155）：收 `apps/mobile/src/platform/startup/startupTrace.ts` POST 来的 JSON，逐行追加到 NDJSON。
// 用法：node tooling/mobile-performance/startup-collector.mjs <out.ndjson> [port=8172]
// App 侧用 `EXPO_PUBLIC_STARTUP_TRACE=http://localhost:<port>/` 构建 / 起 metro。
import { appendFileSync } from "node:fs";
import { createServer } from "node:http";

const [out, port = "8172"] = process.argv.slice(2);
if (!out) {
  console.error("usage: startup-collector.mjs <out.ndjson> [port]");
  process.exit(1);
}

createServer((request, response) => {
  let body = "";
  request.on("data", (chunk) => (body += chunk));
  request.on("end", () => {
    if (request.method === "POST" && body) appendFileSync(out, `${body}\n`);
    response.writeHead(204).end();
  });
}).listen(Number(port), () => console.log(`startup collector on :${port} → ${out}`));
