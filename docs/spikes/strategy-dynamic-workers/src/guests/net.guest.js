// 验收 1：断网。分别试 fetch() 与 connect()（cloudflare:sockets），原样记录抛出的错误。
import { connect } from "cloudflare:sockets";
import { WorkerEntrypoint } from "cloudflare:workers";

const describe = (e) => ({
  name: e?.name,
  ctor: e?.constructor?.name,
  message: String(e?.message ?? e),
  // workerd 的 RPC / 平台错误可能带额外标记
  remote: e?.remote,
  retryable: e?.retryable,
});

async function probeFetch(url) {
  try {
    const r = await fetch(url);
    await r.body?.cancel();
    return { ok: true, status: r.status };
  } catch (e) {
    return { ok: false, error: describe(e) };
  }
}

async function probeConnect(hostname, port) {
  let socket;
  // connect() 可能同步抛，也可能在 opened 上 reject，两段分开记
  try {
    socket = connect({ hostname, port });
  } catch (e) {
    return { ok: false, phase: "sync", error: describe(e) };
  }
  try {
    const info = await socket.opened;
    await socket.close();
    return { ok: true, info: { remoteAddress: info?.remoteAddress } };
  } catch (e) {
    return { ok: false, phase: "opened", error: describe(e) };
  }
}

// eslint-disable-next-line import-x/no-default-export -- Dynamic Worker 的默认入口必须 default export
export default class extends WorkerEntrypoint {
  async probe() {
    return {
      fetchHttps: await probeFetch("https://example.com/"),
      fetchHttp: await probeFetch("http://example.com/"),
      connectTcp443: await probeConnect("example.com", 443),
      connectTcp80: await probeConnect("example.com", 80),
    };
  }
}
