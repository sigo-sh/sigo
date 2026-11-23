import { createServer } from "node:http";

// eslint-disable-next-line import-x/no-extraneous-dependencies -- spike 探针，ws 由运行环境提供，不进依赖
import { WebSocket, WebSocketServer } from "ws";

const events = [];
const http = createServer((request, response) => {
  response.setHeader("Content-Type", "application/json");
  if (request.url === "/events") return response.end(JSON.stringify(events));
  if (request.url === "/reset") events.splice(0);
  if (request.url !== "/reset") {
    for (const client of sockets.clients)
      if (client.readyState === WebSocket.OPEN) client.send(request.url.slice(1));
  }
  response.end(JSON.stringify({ clients: sockets.clients.size }));
});
const sockets = new WebSocketServer({ server: http });
sockets.on("connection", (client) =>
  client.on("message", (raw) => {
    const value = JSON.parse(raw);
    events.push(value);
    console.log(JSON.stringify(value));
  }),
);
http.listen(8094, "127.0.0.1", () => console.log("probe telemetry ready :8094"));
