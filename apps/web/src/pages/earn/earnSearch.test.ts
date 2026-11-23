import { describe, expect, it } from "vitest";

import { validateEarnSearch } from "./earnSearch";

describe("validateEarnSearch", () => {
  it("接受三个 tab", () => {
    expect(validateEarnSearch({ tab: "vaults" })).toEqual({ tab: "vaults" });
    expect(validateEarnSearch({ tab: "staking" })).toEqual({ tab: "staking" });
    expect(validateEarnSearch({ tab: "lend" })).toEqual({ tab: "lend" });
  });

  it("非法值丢弃，回落默认", () => {
    expect(validateEarnSearch({ tab: "supply" })).toEqual({});
    expect(validateEarnSearch({ tab: 1 })).toEqual({});
    expect(validateEarnSearch({})).toEqual({});
  });
});
