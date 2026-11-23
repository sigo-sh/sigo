// 仅诊断进程连接 Metro；普通 App 不加载本模块。
import WebSocket from "ws";

export async function connect(port = 8081) {
  const targets = await (await fetch(`http://localhost:${port}/json/list`)).json();
  // RN 0.86.3 起 /json/list 不再广播 prefersFuseboxFrontend（capabilities 只剩 nativePageReloads /
  // nativeSourceCodeFetching / supportsMultipleDebuggers），改用两代都在的 logicalDeviceId 认页；
  // 陈旧页可能滞留，取最后一个即最新一次连接。
  const target = targets.findLast(
    (item) => item.appId === "pro.sigla.mobile.testnet" && item.reactNative?.logicalDeviceId,
  );
  if (!target) throw new Error("未找到 Sigla Hermes；先启动本 checkout 的 dev-client");
  // 用 `ws` 包并显式带 Origin：RN dev-middleware 的 inspector-proxy 对升级请求做 verifyClient——
  // 只认与 server base URL 同源或 localhost/127.0.0.1 的 Origin。Node 自带 WebSocket 不发送
  // Origin 头，直接 401（SIGLA-658 实测，Node 26.3.1），故不能沿用全局 WebSocket。
  // Origin 必须精确是 127.0.0.1:<port>，不能写 localhost：@expo/cli 57 的 createDebugMiddleware
  // 在 RN proxy 之外另挂一层 connection 钩子，Origin 的 host 与 serverBaseUrl 的 host 不全等就
  // socket.terminate()——握手已成功，客户端只看到无关闭帧的 1006（SIGLA-980 实测）。serverBaseUrl
  // 由 UrlCreator 以 hostType 'localhost' 构造，而它总把 localhost 换成 127.0.0.1。
  const socket = new WebSocket(target.webSocketDebuggerUrl, {
    headers: { Origin: `http://127.0.0.1:${port}` },
  });
  await new Promise((resolve, reject) => {
    socket.once("open", resolve);
    socket.once("error", reject);
  });
  let sequence = 0;
  const pending = new Map();
  const listeners = new Set();
  socket.on("message", (raw) => {
    const message = JSON.parse(raw.toString());
    if (!message.id) for (const listener of listeners) listener(message);
    const request = pending.get(message.id);
    if (!request) return;
    pending.delete(message.id);
    clearTimeout(request.timer);
    if (message.error) request.reject(new Error(JSON.stringify(message.error)));
    else request.resolve(message.result);
  });
  socket.on("close", () => {
    for (const request of pending.values()) {
      clearTimeout(request.timer);
      request.reject(new Error("Hermes connection closed"));
    }
    pending.clear();
  });
  function call(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++sequence;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`CDP timeout: ${method}`));
      }, 60000);
      pending.set(id, { resolve, reject, timer });
      socket.send(JSON.stringify({ id, method, params }));
    });
  }
  return {
    target,
    call,
    onEvent: (listener) => listeners.add(listener),
    close: () => socket.close(),
  };
}
