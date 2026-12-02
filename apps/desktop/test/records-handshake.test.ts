import { expect, test } from "vitest";

import { recordsHandshakeHeaders } from "../src/records-handshake.ts";

// Companion 不由桌面托管时，页面的数据通道 worker 直连它的回环 WebSocket（SIGO-289）。本机主人 cookie 只在主进程：
// 握手时由主进程补上 cookie 与 Companion 认的 Origin；只补给工作台发往当前 Companion 数据通道的握手。

const owner = { cookie: "sigo_local=abc", origin: new URL("http://127.0.0.1:4100") };
const page = {
  Origin: "sigo-local://workbench",
  "Sec-WebSocket-Protocol": "sigo.terminal-records.v1",
};

test("工作台发往当前 Companion 数据通道的握手：补上本机主人 cookie 与 Companion 的 Origin，其余头原样", () => {
  expect(
    recordsHandshakeHeaders(
      {
        url: "ws://127.0.0.1:4100/api/terminal/records",
        requestHeaders: { ...page, Cookie: "x=1" },
      },
      owner,
    ),
  ).toEqual({
    Origin: "http://127.0.0.1:4100",
    Cookie: "sigo_local=abc",
    "Sec-WebSocket-Protocol": "sigo.terminal-records.v1",
  });
});

test("别的端口、别的路径、带查询或账号、不是工作台发起的：不补，交给调用方拒绝", () => {
  for (const [url, headers] of [
    ["ws://127.0.0.1:4101/api/terminal/records", page],
    ["ws://127.0.0.1:4100/api/terminal/screen", page],
    ["ws://127.0.0.1:4100/api/terminal/records?proof=x", page],
    ["ws://user@127.0.0.1:4100/api/terminal/records", page],
    ["ws://localhost:4100/api/terminal/records", page],
    ["ws://127.0.0.1:4100/api/terminal/records", { Origin: "http://evil.example" }],
    ["ws://127.0.0.1:4100/api/terminal/records", {}],
  ] as const)
    expect(recordsHandshakeHeaders({ url, requestHeaders: headers }, owner)).toBeUndefined();
});
