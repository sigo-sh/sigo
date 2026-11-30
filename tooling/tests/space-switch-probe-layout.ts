import { expect } from "@playwright/test";

import { layoutRpc } from "./core-fixture.ts";

/** 每个 Space 放一个不同的真实 PTY，输入是否串台由独立探针确认。 */
export async function writeProbeSpaces(socket: string, ids: string[], addresses: string[]) {
  expect(addresses).toHaveLength(ids.length);
  const spaces = ids.map((id, index) => ({
    id,
    name: id,
    folder: "",
    tabs: [
      {
        id: id + "-tab",
        name: id,
        root: { type: "block", id: id + "-pane", content: { terminal: addresses[index] } },
      },
    ],
  }));
  const { version } = (await layoutRpc(socket, "doc.get")).result;
  expect((await layoutRpc(socket, "doc.set", { version, value: { spaces } })).result).toEqual({
    version: version + 1,
  });
}
