import { describe, expect, it } from "vitest";

import { closedConnectorsOf, releaseGatesOf } from "./releaseGate";

const OWNER = "7a1f5c2e-3b4d-4e5f-8a9b-0c1d2e3f4a5b";
const OTHER = "0f9e8d7c-6b5a-4f3e-9d2c-1b0a9f8e7d6c";

describe("releaseGatesOf", () => {
  it("带闸 connector 缺省关，其余缺省开（缺键 / 读失败 / 形状不对同）", () => {
    for (const raw of [undefined, null, {}, { v: 1 }, { releaseGates: [] }, "x"]) {
      const gates = releaseGatesOf(raw, { honorAllowlist: true });
      expect(gates.isOpen("gmail", true, OWNER)).toBe(false);
      expect(gates.isOpen("google_calendar", false, OWNER)).toBe(true);
    }
  });

  it("open / closed 对带闸与首发 connector 都生效（紧急关停）", () => {
    const gates = releaseGatesOf(
      { v: 1, releaseGates: { gmail: "open", google_calendar: "closed" } },
      { honorAllowlist: false },
    );
    expect(gates.isOpen("gmail", true, OWNER)).toBe(true);
    expect(gates.isOpen("google_calendar", false, OWNER)).toBe(false);
  });

  it("所有者白名单只在非生产认", () => {
    const raw = { releaseGates: { gmail: { state: "closed", allowOwners: [OWNER] } } };
    expect(releaseGatesOf(raw, { honorAllowlist: true }).isOpen("gmail", true, OWNER)).toBe(true);
    expect(releaseGatesOf(raw, { honorAllowlist: true }).isOpen("gmail", true, OTHER)).toBe(false);
    expect(releaseGatesOf(raw, { honorAllowlist: false }).isOpen("gmail", true, OWNER)).toBe(false);
  });

  it("写坏的条目按关，只影响它自己", () => {
    const gates = releaseGatesOf(
      { releaseGates: { google_drive: "shut", gmail: { state: "open" }, notion: "open" } },
      { honorAllowlist: true },
    );
    expect(gates.isOpen("google_drive", false, OWNER)).toBe(false);
    expect(gates.isOpen("gmail", true, OWNER)).toBe(false);
    expect(gates.isOpen("notion", false, OWNER)).toBe(true);
  });

  it("closedConnectorsOf 列出对该所有者关着的", () => {
    const gates = releaseGatesOf({ releaseGates: { notion: "closed" } }, { honorAllowlist: true });
    expect([
      ...closedConnectorsOf(
        gates,
        [{ id: "gmail", releaseGated: true }, { id: "notion" }, { id: "google_calendar" }],
        OWNER,
      ),
    ]).toEqual(["gmail", "notion"]);
  });
});
