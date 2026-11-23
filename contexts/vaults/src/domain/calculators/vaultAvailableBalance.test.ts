import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import {
  quantizeVaultCreationAvailableBalance,
  quantizeVaultDepositAvailableBalance,
} from "./vaultAvailableBalance";

describe("Vault 可用额向下取整", () => {
  it("Deposit 保留六位协议容量，Create 保留两位，均不向上取整", () => {
    const available = new BigNumber("10066.38445039");

    expect(quantizeVaultDepositAvailableBalance(available)?.toFixed()).toBe("10066.38445");
    expect(quantizeVaultCreationAvailableBalance(available)?.toFixed()).toBe("10066.38");
    expect(available.toFixed()).toBe("10066.38445039");
  });

  it("未知可用额保持 null，不伪造为 0", () => {
    expect(quantizeVaultDepositAvailableBalance(null)).toBeNull();
    expect(quantizeVaultCreationAvailableBalance(null)).toBeNull();
  });
});
