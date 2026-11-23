// SIGLA-1987 spike：把一次 fetch 放到 isolate 或按 locationHint 放置的 DO 里跑，回报状态 / 耗时 / 出口 colo。
import { DurableObject } from "cloudflare:workers";

const PREVIEW_CHARS = 1500;

async function egressColo() {
  try {
    const r = await fetch("https://1.1.1.1/cdn-cgi/trace");
    return /colo=(\w+)/.exec(await r.text())?.[1] ?? null;
  } catch {
    return null;
  }
}

async function relay(spec) {
  // SIGLA-1996：rebinding 轮次要在同一 invocation 内拉开间隔。
  if (spec.delayMs) await new Promise((r) => setTimeout(r, spec.delayMs));
  const started = Date.now();
  try {
    const res = await fetch(spec.url, {
      method: spec.method ?? "GET",
      headers: spec.headers ?? {},
      body: spec.body,
      redirect: spec.redirect ?? "follow",
      signal: AbortSignal.timeout(spec.timeoutMs ?? 30_000),
    });
    const ttfbMs = Date.now() - started;
    const text = await res.text();
    return {
      ok: true,
      status: res.status,
      ttfbMs,
      totalMs: Date.now() - started,
      redirected: res.redirected,
      finalUrl: res.url,
      location: res.headers.get("location"),
      server: res.headers.get("server"),
      cfRay: res.headers.get("cf-ray"),
      preview: text.slice(0, spec.previewChars ?? PREVIEW_CHARS),
    };
  } catch (error) {
    return { ok: false, ms: Date.now() - started, error: String(error) };
  }
}

export class RelayDO extends DurableObject {
  async run(specs) {
    const colo = await egressColo();
    const results = [];
    // 顺序跑：第一个样本带建连开销，后面看连接复用后的值。
    for (const spec of specs) results.push(await relay(spec));
    return { colo, results };
  }
}

// eslint-disable-next-line import-x/no-default-export -- Workers 入口只认 default export
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    // 公开探针：被别的部署 fetch 时回报来源可见的信息（不回显 Authorization 值，只回是否存在）。
    if (url.pathname === "/echo") {
      return Response.json({
        echoed: true,
        hasAuthorization: request.headers.has("authorization"),
      });
    }
    if (url.pathname === "/redirect") {
      return new Response(null, {
        status: 302,
        headers: { location: url.searchParams.get("to") ?? "/" },
      });
    }
    if (request.headers.get("x-spike-token") !== env.SPIKE_TOKEN)
      return new Response("forbidden", { status: 403 });
    const { hint, specs } = await request.json();
    if (hint) {
      const id = env.RELAY.idFromName(hint);
      const stub = env.RELAY.get(id, { locationHint: hint });
      return Response.json(await stub.run(specs));
    }
    const colo = await egressColo();
    const results = [];
    for (const spec of specs) results.push(await relay(spec));
    return Response.json({ colo, results });
  },
};
