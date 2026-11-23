import { describe, expect, expectTypeOf, it } from "vitest";

import { isUlid } from "../id/ulid";
import { withOperationId, type IdempotentCommand } from "./idempotentCommand";

describe("withOperationId", () => {
  it("原字段不动，补一个 ULID operationId", () => {
    const cmd = { kind: "follow", targetUserId: "u1" };
    const stamped = withOperationId(cmd);
    expect(stamped.kind).toBe("follow");
    expect(stamped.targetUserId).toBe("u1");
    expect(isUlid(stamped.operationId)).toBe(true);
    expectTypeOf(stamped).toMatchTypeOf<IdempotentCommand>();
  });

  it("不改入参、每次盖戳各不相同", () => {
    const cmd = { kind: "follow" };
    const a = withOperationId(cmd);
    const b = withOperationId(cmd);
    expect("operationId" in cmd).toBe(false);
    expect(a.operationId).not.toBe(b.operationId);
  });

  it("已盖戳的命令不能再盖（类型层拒掉二次盖戳）", () => {
    const stamped = withOperationId({ kind: "follow" });
    // @ts-expect-error — 重试要原样重发首次的 operationId，再盖一次就是另一个操作
    withOperationId(stamped);
  });
});
