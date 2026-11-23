import { describe, expect, it, vi } from "vitest";

import type { Address } from "@sigla/shared-kernel";

import {
  readCoreTokenSendHistory,
  readCoreTokenSendSubAccountAddresses,
} from "./CoreTokenSendHistoryReader";

const USER = "0x1111111111111111111111111111111111111111" as Address;
const DESTINATION = "0x2222111111111111111111111111111111111111" as Address;

describe("readCoreTokenSendHistory", () => {
  it("从 HL non-funding ledger 构建账户转账读模型", async () => {
    const client = {
      userNonFundingLedgerUpdates: vi.fn().mockResolvedValue([
        {
          time: 100,
          hash: "0xhash",
          delta: {
            type: "send",
            user: USER,
            destination: DESTINATION,
            token: "USDC",
            amount: "5",
            nonce: 100,
          },
        },
      ]),
    };

    const history = await readCoreTokenSendHistory(client, USER);

    expect(client.userNonFundingLedgerUpdates).toHaveBeenCalledWith({ user: USER });
    expect(history.recentDestinations({ sender: USER })).toEqual([
      { address: DESTINATION, amount: "5", token: "USDC", time: 100 },
    ]);
  });
});

describe("readCoreTokenSendSubAccountAddresses", () => {
  it("把账户的 sub-account 地址投影成最近收款人排除集", async () => {
    const subAccountUser = "0x3333111111111111111111111111111111111111" as Address;
    const client = {
      subAccounts: vi.fn().mockResolvedValue([{ subAccountUser }, { subAccountUser: DESTINATION }]),
    };

    await expect(readCoreTokenSendSubAccountAddresses(client, USER)).resolves.toEqual([
      subAccountUser,
      DESTINATION,
    ]);
    expect(client.subAccounts).toHaveBeenCalledWith({ user: USER });
  });

  it("账户没有 sub-account 时返回空排除集", async () => {
    await expect(
      readCoreTokenSendSubAccountAddresses({ subAccounts: vi.fn().mockResolvedValue(null) }, USER),
    ).resolves.toEqual([]);
  });
});
