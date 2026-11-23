import { createConnection, type Socket } from "node:net";

const MAX_LINE_LENGTH = 4 * 1024 * 1024;
const RPC_TIMEOUT_MS = 3000;

function call(
  socket: Socket,
  id: number,
  method: string,
  params: object,
): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let pending = "";
    const timeout = setTimeout(
      () => finish(new Error("Core RPC timed out.")),
      RPC_TIMEOUT_MS,
    );

    function finish(error?: Error, result?: unknown) {
      clearTimeout(timeout);
      socket.off("data", onData);
      socket.off("error", onError);
      socket.off("close", onClose);
      if (error) reject(error);
      else resolve(result);
    }

    function onError(error: Error) {
      finish(error);
    }

    function onClose() {
      finish(new Error("Core closed the connection before replying."));
    }

    function onData(chunk: string) {
      pending += chunk;
      const newline = pending.indexOf("\n");
      if (pending.length > MAX_LINE_LENGTH) {
        finish(new Error("Core response exceeded the size limit."));
      } else if (newline !== -1) {
        try {
          const response: unknown = JSON.parse(pending.slice(0, newline));
          if (
            typeof response !== "object" ||
            response === null ||
            !("jsonrpc" in response) ||
            response.jsonrpc !== "2.0" ||
            !("id" in response) ||
            response.id !== id ||
            !("result" in response) ||
            "error" in response
          ) {
            finish(new Error(`Invalid response to ${method}.`));
            return;
          }
          finish(undefined, response.result);
        } catch {
          finish(new Error(`Invalid JSON from core for ${method}.`));
        }
      }
    }

    socket.on("data", onData);
    socket.once("error", onError);
    socket.once("close", onClose);
    socket.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
  });
}

export async function readCoreDirectory(
  path: string,
): Promise<{ hello: unknown; directory: unknown }> {
  const socket = createConnection(path).setEncoding("utf8");
  try {
    const hello = await call(socket, 1, "hello", { generation: 1 });
    if (
      typeof hello !== "object" ||
      hello === null ||
      !("generation" in hello) ||
      hello.generation !== 1
    ) {
      throw new Error("Unsupported core protocol generation.");
    }
    const directory = await call(socket, 2, "terminal.list", {});
    return { hello, directory };
  } finally {
    socket.destroy();
  }
}
