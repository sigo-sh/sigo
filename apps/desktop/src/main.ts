import { randomUUID } from "node:crypto";
import {
  Agent,
  createServer,
  request as httpRequest,
  type RequestOptions,
} from "node:http";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, ipcMain, protocol, session } from "electron";
import {
  handleWorkbenchApi,
  MAX_WORKBENCH_BODY_BYTES,
} from "@herdbeat/companion/workbench";
import {
  CoreSessions,
  discoverLocalCoreSockets,
  loadEnvironmentId,
} from "@herdbeat/environment/server";
import { listTerminals, TerminalControl } from "@herdbeat/terminals/server";
import sirv from "sirv";

const scheme = "herdbeat-local";
const host = "workbench";
const workbenchUrl = `${scheme}://${host}/`;
const directoryChannel = "discover-local-environment";

function isWorkbench(url: string) {
  const parsed = URL.parse(url);
  return (
    parsed?.protocol === scheme + ":" &&
    parsed.host === host &&
    !parsed.username &&
    !parsed.password
  );
}

async function readBody(request: Request) {
  if (!request.body) return new Uint8Array(0);
  const reader = request.body.getReader();
  const buffer = new Uint8Array(MAX_WORKBENCH_BODY_BYTES);
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return buffer.subarray(0, length);
      if (length + value.byteLength > buffer.byteLength) {
        await reader.cancel();
        return undefined;
      }
      buffer.set(value, length);
      length += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }
}

function requestWorkbench(
  destination: URL,
  options: RequestOptions,
  body?: Uint8Array,
): Promise<Response> {
  return new Promise((resolve, reject) => {
    const outgoing = httpRequest(destination, options, (incoming) => {
      const headers = new Headers();
      for (const name of [
        "cache-control",
        "content-security-policy",
        "content-type",
        "etag",
        "x-content-type-options",
      ]) {
        const value = incoming.headers[name];
        if (typeof value === "string") headers.set(name, value);
      }
      resolve(
        new Response(Readable.toWeb(incoming), {
          status: incoming.statusCode ?? 503,
          headers,
        }),
      );
    });
    outgoing.once("error", reject);
    outgoing.end(body);
  });
}

protocol.registerSchemesAsPrivileged([
  {
    scheme,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
      codeCache: true,
    },
  },
]);

app.setName("Herdbeat");
void app
  .whenReady()
  .then(start)
  .catch((error: unknown) => {
    console.error(error);
    app.exit(1);
  });

async function start() {
  const environmentId = loadEnvironmentId(
    process.env.HERDBEAT_STATE_DIR || join(homedir(), ".herdbeat"),
  );
  const coreSessions = new CoreSessions(discoverLocalCoreSockets);
  const terminalControl = new TerminalControl(coreSessions, environmentId);
  const assets = dirname(
    fileURLToPath(import.meta.resolve("@herdbeat/web/assets")),
  );
  const serveAssets = sirv(assets, { etag: true });

  // 私有监听只为复用 Companion 的流式响应。令牌由主进程添加，渲染进程无法读取。
  const privateToken = randomUUID();
  const directAgent = new Agent();
  let window:
    { view: BrowserWindow; lifetime: AbortController; id: string } | undefined;
  const server = createServer(
    { requestTimeout: 10_000, headersTimeout: 5_000 },
    (request, response) => {
      const current = window;
      if (
        !current ||
        request.headers.authorization !== privateToken ||
        request.headers["x-herdbeat-window"] !== current.id ||
        current.lifetime.signal.aborted
      ) {
        response.writeHead(403).end();
        return;
      }
      const { signal } = current.lifetime;
      response.setHeader("X-Content-Type-Options", "nosniff");
      response.setHeader(
        "Content-Security-Policy",
        "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; base-uri 'none'; frame-ancestors 'none'; frame-src 'none'; form-action 'self'",
      );
      if (request.method === "GET" && !request.url?.startsWith("/api/")) {
        serveAssets(request, response, () => {
          response.writeHead(404).end();
        });
        return;
      }
      void handleWorkbenchApi(
        request,
        response,
        { coreSessions, terminalControl, environmentId },
        {
          controlScopeId: current.id,
          active: () => !signal.aborted,
          authorize: () => undefined,
          watch(controller) {
            const abort = () => controller.abort();
            if (signal.aborted) abort();
            else signal.addEventListener("abort", abort, { once: true });
            return () => signal.removeEventListener("abort", abort);
          },
        },
      ).catch((error: unknown) => {
        console.error(error);
        if (!response.headersSent) response.writeHead(500);
        response.end();
      });
    },
  );
  const port = await new Promise<number>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (address && typeof address === "object") resolve(address.port);
      else reject(new Error("Local workbench listener unavailable."));
    });
  });

  const desktopSession = session.fromPartition("persist:herdbeat-workbench");
  desktopSession.setPermissionRequestHandler(
    (_contents, _permission, callback) => callback(false),
  );
  desktopSession.setPermissionCheckHandler(() => false);
  desktopSession.protocol.handle(scheme, async (request) => {
    const current = window;
    const url = new URL(request.url);
    const api = url.pathname.startsWith("/api/");
    if (
      !current ||
      !isWorkbench(request.url) ||
      request.method !== (api ? "POST" : "GET")
    )
      return new Response(null, { status: 403 });

    // 固定出站目标、方法和请求头。自定义协议的 URL 无法指定其他本地服务。
    const destination = new URL(`http://127.0.0.1:${port}`);
    destination.pathname = url.pathname;
    const contentType = request.headers.get("content-type");
    const headers = {
      authorization: privateToken,
      "x-herdbeat-window": current.id,
      ...(contentType && { "content-type": contentType }),
    };
    const { signal } = current.lifetime;
    try {
      const body = api ? await readBody(request) : undefined;
      if (api && body === undefined) return new Response(null, { status: 413 });
      return await requestWorkbench(
        destination,
        { method: request.method, headers, signal, agent: directAgent },
        body,
      );
    } catch {
      return new Response(null, { status: 503 });
    }
  });

  ipcMain.handle(directoryChannel, async (event) => {
    if (
      !window ||
      event.sender !== window.view.webContents ||
      event.senderFrame !== event.sender.mainFrame ||
      !event.senderFrame ||
      !isWorkbench(event.senderFrame.url)
    )
      throw new Error("Invalid local workbench sender.");
    return listTerminals(coreSessions, environmentId);
  });

  function openWindow() {
    const view = new BrowserWindow({
      title: "Herdbeat",
      width: 1280,
      height: 900,
      webPreferences: {
        session: desktopSession,
        preload: fileURLToPath(new URL("./preload.cjs", import.meta.url)),
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
      },
    });
    const lifetime = new AbortController();
    window = { view, lifetime, id: randomUUID() };
    view.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    view.webContents.on("will-navigate", (event, url) => {
      if (!isWorkbench(url)) event.preventDefault();
    });
    view.once("closed", () => {
      lifetime.abort();
      window = undefined;
    });
    void view.loadURL(workbenchUrl).catch((error: unknown) => {
      if (!lifetime.signal.aborted) console.error(error);
    });
  }

  app.on("activate", () => {
    if (!window) openWindow();
  });
  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
  app.once("will-quit", () => {
    directAgent.destroy();
    server.close();
    server.closeAllConnections();
  });
  openWindow();
}
