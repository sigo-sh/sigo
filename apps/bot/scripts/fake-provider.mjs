// 本地 provider 替身（SIGLA-1656）：把 `@sigla/model-access/testing` 的四家替身起成一个 HTTP 服务，供 `pnpm -F bot dev`
// 与模拟器验证聊天时不打真 provider、也不需要真 key。
//
// `pnpm -F bot dev` 没设真 key 时自动起它（:SIGLA_BOT_PORT+2000）并 `--var` 注入 DEEPSEEK / OPENROUTER 的 baseURL（SIGLA-2509）；
// 单独起：
//   pnpm exec tsx scripts/fake-provider.mjs   # 默认 127.0.0.1:8797（tsx：要 import 工作区 TS）
//   DEEPSEEK_BASE_URL=http://127.0.0.1:8797/deepseek   # 给 bot Worker 的 provider baseURL 覆盖
//
// 路径首段选 provider（/deepseek、/openrouter、/anthropic、/openai），其余照各家 API 路径；key 用替身认得的
// 场景词（如 `sk-ok-0123456789abcdefwxyz`，见 fakeProviders.ts）。消息里带 [slow] 慢吐、[hang] 挂住。
//
// 检索供应商同样在这里（SIGLA-1659）：`/exa`、`/tavily`，`.dev.vars` 写
//   EXA_BASE_URL=http://127.0.0.1:8797/exa  EXA_API_KEY=exa-test-key
//   TAVILY_BASE_URL=http://127.0.0.1:8797/tavily  TAVILY_API_KEY=tvly-test-key
// 场景词见 fakeWebSearch.ts（查询 / URL 带 exa-down 降级、search-down 全挂、unreadable 读不出）。
import { createServer } from "node:http";

import { handleFakeWebSearchRequest } from "@sigla/bot/testing";
import { fakeProviderHost, handleFakeProviderRequest } from "@sigla/model-access/testing";

const PROVIDERS = new Set(["anthropic", "openai", "deepseek", "openrouter"]);
const SEARCH_HOSTS = { exa: "api.exa.ai", tavily: "api.tavily.com" };
const port = Number(process.env.FAKE_PROVIDER_PORT ?? "8797");

const server = createServer(async (incoming, outgoing) => {
  const url = new URL(incoming.url ?? "/", "http://localhost");
  const [, provider, ...rest] = url.pathname.split("/");
  if (!PROVIDERS.has(provider) && !Object.hasOwn(SEARCH_HOSTS, provider)) {
    outgoing.writeHead(404).end("unknown provider");
    return;
  }
  const chunks = [];
  for await (const chunk of incoming) chunks.push(chunk);
  // 还原成替身认得的官方主机 + 原路径（DeepSeek 的 SDK 根没有 /v1 前缀，其余照 SDK 缺省根拼）。
  const search = Object.hasOwn(SEARCH_HOSTS, provider) ? SEARCH_HOSTS[provider] : undefined;
  const prefix = { anthropic: "/v1", openai: "/v1", deepseek: "", openrouter: "/api/v1" }[provider];
  const target =
    search === undefined
      ? `https://${fakeProviderHost(provider)}${prefix}/${rest.join("/")}${url.search}`
      : `https://${search}/${rest.join("/")}${url.search}`;
  const request = new Request(target, {
    method: incoming.method,
    headers: Object.fromEntries(
      Object.entries(incoming.headers).filter(([, value]) => typeof value === "string"),
    ),
    ...(chunks.length > 0 ? { body: Buffer.concat(chunks) } : {}),
  });
  const response =
    search === undefined
      ? await handleFakeProviderRequest(request)
      : ((await handleFakeWebSearchRequest(request)) ?? new Response("not found", { status: 404 }));
  outgoing.writeHead(response.status, Object.fromEntries(response.headers));
  if (response.body === null) {
    outgoing.end();
    return;
  }
  for await (const chunk of response.body) outgoing.write(chunk);
  outgoing.end();
});

server.listen(port, "127.0.0.1", () => {
  console.warn(
    `fake providers on http://127.0.0.1:${port}/{deepseek,openrouter,anthropic,openai,exa,tavily}`,
  );
});
