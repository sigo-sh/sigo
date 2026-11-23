import { describe, expect, it } from "vitest";

import { isSelectorEntryKind } from "./selectorEntry";

describe("isSelectorEntryKind", () => {
  it("按 facets.kind 判别", () => {
    const entry = { facets: { kind: "spot" }, ticker: null } as unknown as Parameters<
      typeof isSelectorEntryKind
    >[0];
    expect(isSelectorEntryKind(entry, "spot")).toBe(true);
    expect(isSelectorEntryKind(entry, "perp")).toBe(false);
  });
});
