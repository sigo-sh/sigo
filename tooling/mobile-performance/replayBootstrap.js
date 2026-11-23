// 只由独立诊断入口加载。外部网络替换保留 SDK、transport、repository 与真实壳。
// run.mjs 据此认出 CDP 连上的是回放 runtime，而不是滞留的普通入口页或尚未执行完初始化的新页。
globalThis.__siglaReplayRuntime = true;
const nativeFetch = globalThis.fetch;
const NativeSocket = globalThis.WebSocket;
const endpoint = /^https:\/\/api\.hyperliquid(?:-testnet)?\.xyz\/(info|exchange)$/;
globalThis.fetch = (input, init) => {
  const url = typeof input === "string" ? input : (input.url ?? input.toString());
  const match = endpoint.exec(url);
  return nativeFetch(match ? `http://localhost:9898/${match[1]}` : input, init);
};
globalThis.WebSocket = class extends NativeSocket {
  constructor(url, protocols, options) {
    super(
      /^wss:\/\/api\.hyperliquid(?:-testnet)?\.xyz\/ws$/.test(url) ? "ws://localhost:9898/ws" : url,
      protocols,
      options,
    );
  }
};
