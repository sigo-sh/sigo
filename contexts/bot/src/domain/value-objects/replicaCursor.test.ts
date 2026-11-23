import { describe, expect, it } from "vitest";

import { STRIPPED_REPLICA_VERSION } from "@sigla/connectors/shell";

import { formatThreadCursor, parseThreadCursor } from "./threadSyncProtocol";

// 跨 context 契约：connectors 的「去过内容的副本」哨兵版本必须让核心的握手游标解析不过（服务端按没有副本回整帧）。

describe("去过内容的副本强制整帧同步", () => {
  it("副本版本记哨兵值：握手游标解析不过 → 服务端按没有副本回整帧", () => {
    expect(
      parseThreadCursor(
        formatThreadCursor({ lastMessageId: "m1", version: STRIPPED_REPLICA_VERSION }),
      ),
    ).toBeNull();
  });
});
