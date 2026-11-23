/**
 * fetchDepositAddresses —— **「传错地址 = 静默丢钱」的闸门测试**。
 *
 * mock 掉 `bridgeClient`，验取数契约本身（照 `data-api/fetchPositions.integration.test.ts` 模板）。
 * fixture 是**实测真响应**（2026-07-17 对 B 档那个 BEACON 账户实调，findings §9.1 同一组地址）
 * ——编造 fixture 正是本域出过事的地方。
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Address } from "@sigla/shared-kernel";

import {
  PolymarketWallet,
  type PolymarketWalletKind,
} from "../../domain/entities/PolymarketWallet";
import { bridgeClient } from "./bridgeClient";
import type { BridgeDepositDto } from "./bridgeDto";
import {
  fetchDepositAddresses,
  PredictionBridgeAddressError,
  PredictionEoaDepositTargetError,
} from "./fetchDepositAddresses";

vi.mock("./bridgeClient", () => ({
  bridgeClient: { post: vi.fn() },
}));

const mockPost = vi.mocked(bridgeClient.post);

/** B 档全新 EOA + 它的 BEACON 账户（findings §9.1）。 */
const OWNER: Address = "0xf3C8F1547d59eAc81a679d834301A3E2ad5e9Ed0";
const BEACON_ACCOUNT: Address = "0x7f25d6b5842b495D2955E62e088BCFB560b36D04";

/** 🔴 实测真响应（对上面那个账户实调 `POST /deposit` 抓取）。注意字段是 `tron` 不是文档的 `tvm`。 */
const REAL_RESPONSE: BridgeDepositDto = {
  address: {
    evm: "0xb3ce9622129A363584e372E9387B2FDa15bc69ec",
    svm: "E26CWF4qM2mtZaoKs6kbGrbNnkEC4JSuyRDt6rbfnmJ5",
    tron: "TFovXJJjbSjiBdWYc2VnFSswRwMDPLomBe",
    btc: "bc1qcvuzdrtdu8ex8pcvvv89y2uk7lk9uc97nd56gn",
  },
  note: "Only certain chains and tokens are supported. See /supported-assets for details.",
  warnings: [
    {
      code: "missing_builder_code",
      message: "Please include the X-Builder-Code header with your requests.",
    },
  ],
};

function mockResponse(dto: BridgeDepositDto): void {
  mockPost.mockImplementation(
    () => ({ json: () => Promise.resolve(dto) }) as ReturnType<typeof mockPost>,
  );
}

const wallet = (kind: PolymarketWalletKind, address: Address = BEACON_ACCOUNT) =>
  new PolymarketWallet({ address, kind, owner: OWNER });

afterEach(() => {
  mockPost.mockReset();
});

describe("fetchDepositAddresses — 🔴 收款目标防呆", () => {
  it("🔴 EOA 档直接拒绝、**根本不发请求**（EOA 上的 pUSD 不算 buying power）", async () => {
    // 类型拦不住这个：EOA 是个完全合法的 PolymarketWallet 值。只有这条业务规则能拦。
    mockResponse(REAL_RESPONSE);

    await expect(fetchDepositAddresses({ wallet: wallet("eoa", OWNER) })).rejects.toBeInstanceOf(
      PredictionEoaDepositTargetError,
    );
    expect(mockPost).not.toHaveBeenCalled();
  });

  it("🔴 API 对 EOA 也会返 201（它不校验语义）—— 所以闸必须在我们这边", async () => {
    // 这条钉的是**为什么**要有上面那道闸：实测传 owner EOA 同样成功、同样给一组地址。
    // 指望 bridge 帮我们挡住错误的收款目标 = 指望一个明确表示「我不管」的 API。
    mockResponse(REAL_RESPONSE);
    await expect(fetchDepositAddresses({ wallet: wallet("eoa", OWNER) })).rejects.toBeInstanceOf(
      PredictionEoaDepositTargetError,
    );
  });

  it("deposit wallet（BEACON）→ 放行，body 传的是**账户地址**", async () => {
    mockResponse(REAL_RESPONSE);

    await fetchDepositAddresses({ wallet: wallet("deposit-wallet-beacon") });

    expect(mockPost).toHaveBeenCalledWith(
      "deposit",
      expect.objectContaining({ json: { address: BEACON_ACCOUNT } }),
    );
  });

  it("legacy UUPS 也放行（老用户的 active 账户）", async () => {
    mockResponse(REAL_RESPONSE);
    await expect(
      fetchDepositAddresses({ wallet: wallet("deposit-wallet-uups") }),
    ).resolves.toBeDefined();
  });
});

describe("fetchDepositAddresses — 四个地址族", () => {
  it("🔴 按 `tron` 解析，不是文档写的 `tvm`", async () => {
    mockResponse(REAL_RESPONSE);
    const { addresses } = await fetchDepositAddresses({ wallet: wallet("deposit-wallet-beacon") });
    expect(addresses.tron).toBe("TFovXJJjbSjiBdWYc2VnFSswRwMDPLomBe");
  });

  it("四族齐全（EVM / Solana / Tron / Bitcoin）—— 所有 EVM 链共用同一个 EVM 地址", async () => {
    mockResponse(REAL_RESPONSE);
    const { addresses } = await fetchDepositAddresses({ wallet: wallet("deposit-wallet-beacon") });

    expect(addresses.evm).toBe("0xb3ce9622129A363584e372E9387B2FDa15bc69ec");
    expect(addresses.svm).toBe("E26CWF4qM2mtZaoKs6kbGrbNnkEC4JSuyRDt6rbfnmJ5");
    expect(addresses.btc).toBe("bc1qcvuzdrtdu8ex8pcvvv89y2uk7lk9uc97nd56gn");
  });

  it("🔴 bridge 地址 ≠ 账户地址（两者绝不能相等——相等就意味着我们把钱指回了账户自己）", async () => {
    mockResponse(REAL_RESPONSE);
    const { addresses } = await fetchDepositAddresses({ wallet: wallet("deposit-wallet-beacon") });
    expect(addresses.evm.toLowerCase()).not.toBe(BEACON_ACCOUNT.toLowerCase());
  });

  it("露出 warning code（`missing_builder_code`）供开发期提示，但不影响成功", async () => {
    mockResponse(REAL_RESPONSE);
    const { warningCodes } = await fetchDepositAddresses({
      wallet: wallet("deposit-wallet-beacon"),
    });
    expect(warningCodes).toEqual(["missing_builder_code"]);
  });

  it("🔴 缺 builder code → **开发期响一声**（PRD user story 28：不静默失去可追溯性）", async () => {
    // 这条锁的是「别让它退化回死管道」：warningCodes 曾经一路映射到底却**没有任何消费方**——
    // 而 builder code 缺失时功能完全正常（只多一条 warning），**没有任何用户可见症状会提醒我们**。
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    mockResponse(REAL_RESPONSE);

    await fetchDepositAddresses({ wallet: wallet("deposit-wallet-beacon") });

    expect(warn).toHaveBeenCalledOnce();
    expect(warn.mock.calls[0]?.[0]).toContain("X-Builder-Code");
    warn.mockRestore();
  });

  it("挂了 builder code → **不响**（有归因就没什么可提醒的）", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    mockResponse({ ...REAL_RESPONSE, warnings: [] });

    await fetchDepositAddresses({ wallet: wallet("deposit-wallet-beacon") });

    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it("无 warning（挂了 builder code）→ 空数组", async () => {
    mockResponse({ ...REAL_RESPONSE, warnings: [] });
    const { warningCodes } = await fetchDepositAddresses({
      wallet: wallet("deposit-wallet-beacon"),
    });
    expect(warningCodes).toEqual([]);
  });
});

describe("fetchDepositAddresses — 残缺响应", () => {
  it("🔴 缺任一族地址 → 整面报错，**不给半真的收款地址**", async () => {
    // 与持仓表「少一行只是少一行」不同：每个地址都是一条收款指令，半真的地址集会让用户往空白处打钱。
    mockResponse({
      address: {
        evm: "0xb3ce9622129A363584e372E9387B2FDa15bc69ec",
        svm: null,
        tron: "T…",
        btc: "bc1…",
      },
    });

    await expect(
      fetchDepositAddresses({ wallet: wallet("deposit-wallet-beacon") }),
    ).rejects.toBeInstanceOf(PredictionBridgeAddressError);
  });

  it("整个 address 缺失 → 报错", async () => {
    mockResponse({ note: "…" });
    await expect(
      fetchDepositAddresses({ wallet: wallet("deposit-wallet-beacon") }),
    ).rejects.toBeInstanceOf(PredictionBridgeAddressError);
  });

  it("空串地址视为缺失（不把空串当合法收款地址）", async () => {
    mockResponse({ address: { ...REAL_RESPONSE.address, evm: "  " } });
    await expect(
      fetchDepositAddresses({ wallet: wallet("deposit-wallet-beacon") }),
    ).rejects.toBeInstanceOf(PredictionBridgeAddressError);
  });
});

describe("fetchDepositAddresses — 取消", () => {
  it("透传 AbortSignal（换账户 / 卸载时能取消在途请求）", async () => {
    mockResponse(REAL_RESPONSE);
    const signal = new AbortController().signal;

    await fetchDepositAddresses({ wallet: wallet("deposit-wallet-beacon"), signal });

    expect(mockPost.mock.calls[0]?.[1]).toMatchObject({ signal });
  });
});
