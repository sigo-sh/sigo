import { describe, expect, it, vi } from "vitest";

import type { Cloid } from "@sigla/shared-kernel";

import type { OrderSession } from "../../../domain/entities/OrderSession";
import { createChaseUnknownResolver } from "./chaseUnknownResolver";

const cloid = "0x00000000000000000000000000000001" as Cloid;

function session() {
  return {
    confirmOpen: vi.fn(),
    markFilled: vi.fn(),
    markAccepted: vi.fn(),
    markRejected: vi.fn(),
  } as unknown as OrderSession;
}

describe("createChaseUnknownResolver", () => {
  it.each([
    { authority: { status: "unknownOid" as const }, expected: { status: "unknown" } },
    {
      authority: { status: "existing" as const, orderStatus: "open", oid: 101 },
      expected: { status: "open", oid: 101 },
    },
    {
      authority: { status: "existing" as const, orderStatus: "filled", remainingSize: "0" },
      expected: { status: "terminal", remainingSize: "0" },
    },
    {
      authority: { status: "rejected" as const, orderStatus: "rejected", reason: "bad order" },
      expected: { status: "rejected", reason: "bad order" },
    },
  ])("把 authority $authority.status 收敛为 Chase resolution", async ({ authority, expected }) => {
    const aggregate = session();
    const resolver = createChaseUnknownResolver({
      session: aggregate,
      readAuthority: vi.fn().mockResolvedValue(authority),
    });

    await expect(resolver.resolve({} as never, cloid)).resolves.toEqual(expected);

    if (expected.status === "open") expect(aggregate.confirmOpen).toHaveBeenCalledWith(cloid, 101);
    if (authority.status === "existing" && authority.orderStatus === "filled") {
      expect(aggregate.markFilled).toHaveBeenCalledWith(cloid);
    }
    if (expected.status === "rejected") expect(aggregate.markRejected).toHaveBeenCalledWith(cloid);
  });

  it.each([
    [{ status: "unknownOid" as const }, false],
    [{ status: "existing" as const, orderStatus: "open", oid: 101 }, true],
    // 缺剩余量时 runner 仍按 unknown 续查，但权威已看到这条腿：落没落地已有结论。
    [{ status: "existing" as const, orderStatus: "filled" }, true],
    [{ status: "rejected" as const, orderStatus: "rejected" }, true],
  ])(
    "authority %o ⇒ onConcluded 调用 = %s（ADR-0204 解除未决写尝试）",
    async (authority, called) => {
      const onConcluded = vi.fn();
      const resolver = createChaseUnknownResolver({
        session: session(),
        readAuthority: vi.fn().mockResolvedValue(authority),
        onConcluded,
      });

      await resolver.resolve({} as never, cloid);

      if (called) expect(onConcluded).toHaveBeenCalledWith(cloid);
      else expect(onConcluded).not.toHaveBeenCalled();
    },
  );
});
