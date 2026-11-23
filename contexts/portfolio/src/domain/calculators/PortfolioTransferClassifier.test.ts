import { describe, expect, it } from "vitest";

import type { Address } from "@sigla/shared-kernel";

import {
  classifyTransferDelta,
  USDC_HYPEREVM_BRIDGE_ADDRESS,
  type AcrossBridgeContext,
  type PortfolioLedgerDelta,
  type UsdcBridgeContext,
} from "./PortfolioTransferClassifier";

const USER = "0x7fea6971eb1663623690edbb779a05dd9440d824" as Address;
const PEER = "0x9169000000000000000000000000000000003788" as Address;
const USDC_EVM_CONTRACT = "0x0b8000000000000000000000000000000000c206" as Address;
const NO_BRIDGE: UsdcBridgeContext = { evmContractAddress: null };
const WITH_BRIDGE: UsdcBridgeContext = { evmContractAddress: USDC_EVM_CONTRACT };

describe("classifyTransferDelta", () => {
  it("deposit：+usdc，Arbitrum → Trading", () => {
    const delta: PortfolioLedgerDelta = { kind: "deposit", usdc: "500" };
    expect(classifyTransferDelta(delta, USER, NO_BRIDGE)).toEqual({
      amount: "500",
      asset: "USDC",
      actionToken: "deposit",
      actionKind: "deposit",
      source: "arbitrum",
      destination: "trading",
      counterpartyAddress: null,
      feeAmount: null,
      feeAsset: "USDC",
      status: "completed",
      bridgeExplorerTxUrl: null,
    });
  });

  it("welcomeBonus：+usdc，两端 Trading", () => {
    const delta: PortfolioLedgerDelta = { kind: "welcomeBonus", usdc: "10" };
    const result = classifyTransferDelta(delta, USER, NO_BRIDGE);
    expect(result?.actionToken).toBe("welcomeBonus");
    expect(result?.actionKind).toBe("deposit");
    expect(result?.amount).toBe("10");
  });

  it("withdraw：-usdc，fee 原样，Trading → Arbitrum（不再是 Bridge）", () => {
    const delta: PortfolioLedgerDelta = { kind: "withdraw", usdc: "2", fee: "0.2" };
    const result = classifyTransferDelta(delta, USER, NO_BRIDGE);
    expect(result).toMatchObject({
      amount: "-2",
      actionToken: "withdrawal",
      actionKind: "withdrawal",
      source: "trading",
      destination: "arbitrum",
      feeAsset: "USDC",
    });
    expect(result?.feeAmount?.toFixed()).toBe("0.2");
  });

  it("vaultCreate：-usdc，fee 原样", () => {
    const delta: PortfolioLedgerDelta = { kind: "vaultCreate", usdc: "100", fee: "1" };
    const result = classifyTransferDelta(delta, USER, NO_BRIDGE);
    expect(result?.amount).toBe("-100");
    expect(result?.actionToken).toBe("vaultCreate");
  });

  it("vaultDeposit：-usdc", () => {
    const delta: PortfolioLedgerDelta = { kind: "vaultDeposit", usdc: "5" };
    expect(classifyTransferDelta(delta, USER, NO_BRIDGE)?.amount).toBe("-5");
  });

  it("vaultDistribution：+usdc", () => {
    const delta: PortfolioLedgerDelta = { kind: "vaultDistribution", usdc: "3" };
    expect(classifyTransferDelta(delta, USER, NO_BRIDGE)?.amount).toBe("3");
  });

  it("vaultWithdraw：+(netWithdrawnUsd + commission)", () => {
    const delta: PortfolioLedgerDelta = {
      kind: "vaultWithdraw",
      netWithdrawnUsd: "5",
      commission: "0.01",
    };
    const result = classifyTransferDelta(delta, USER, NO_BRIDGE);
    expect(result?.amount).toBe("5.01");
    expect(result?.actionToken).toBe("vaultWithdrawal");
  });

  it("vaultLeaderCommission（拆行合成类型）：-commission", () => {
    const delta: PortfolioLedgerDelta = { kind: "vaultLeaderCommission", usdc: "0.01" };
    const result = classifyTransferDelta(delta, USER, NO_BRIDGE);
    expect(result?.amount).toBe("-0.01");
    expect(result?.actionToken).toBe("vaultCommission");
  });

  it("liquidation：accountValue 增值（l>0）不出行", () => {
    const delta: PortfolioLedgerDelta = { kind: "liquidation", accountValue: "-100" };
    expect(classifyTransferDelta(delta, USER, NO_BRIDGE)).toBeNull();
  });

  it("liquidation：accountValue 减值出行", () => {
    const delta: PortfolioLedgerDelta = { kind: "liquidation", accountValue: "100" };
    const result = classifyTransferDelta(delta, USER, NO_BRIDGE);
    expect(result?.amount).toBe("-100");
    expect(result?.actionToken).toBe("liquidation");
  });

  it("hip3LiquidatorDeposit / Withdraw：amount 带符号，token 计价", () => {
    const deposit: PortfolioLedgerDelta = {
      kind: "hip3LiquidatorDeposit",
      amount: "10",
      token: "HYPE",
    };
    const withdraw: PortfolioLedgerDelta = {
      kind: "hip3LiquidatorWithdraw",
      amount: "10",
      token: "HYPE",
    };
    expect(classifyTransferDelta(deposit, USER, NO_BRIDGE)?.amount).toBe("10");
    expect(classifyTransferDelta(withdraw, USER, NO_BRIDGE)?.amount).toBe("-10");
  });

  it("accountClassTransfer：toPerp=true → +usdc，两端 Trading", () => {
    const delta: PortfolioLedgerDelta = { kind: "accountClassTransfer", usdc: "30", toPerp: true };
    const result = classifyTransferDelta(delta, USER, NO_BRIDGE);
    expect(result).toMatchObject({
      amount: "30",
      actionToken: "transfer",
      actionKind: "transfer",
      source: "trading",
      destination: "trading",
    });
  });

  it("accountClassTransfer：toPerp=false → -usdc", () => {
    const delta: PortfolioLedgerDelta = { kind: "accountClassTransfer", usdc: "30", toPerp: false };
    expect(classifyTransferDelta(delta, USER, NO_BRIDGE)?.amount).toBe("-30");
  });

  it("cStakingTransfer：isDeposit=true → -amount，Trading → Staking", () => {
    const delta: PortfolioLedgerDelta = {
      kind: "cStakingTransfer",
      amount: "0.1",
      token: "HYPE",
      isDeposit: true,
    };
    const result = classifyTransferDelta(delta, USER, NO_BRIDGE);
    expect(result).toMatchObject({
      amount: "-0.1",
      asset: "HYPE",
      actionToken: "transfer",
      source: "trading",
      destination: "staking",
    });
  });

  it("cStakingTransfer：isDeposit=false → +amount，Staking → Trading", () => {
    const delta: PortfolioLedgerDelta = {
      kind: "cStakingTransfer",
      amount: "0.1",
      token: "HYPE",
      isDeposit: false,
    };
    const result = classifyTransferDelta(delta, USER, NO_BRIDGE);
    expect(result).toMatchObject({ amount: "0.1", source: "staking", destination: "trading" });
  });

  it.each([
    ["supply", "earnSupply", "trading", "earn", "-100"],
    ["repay", "earnRepay", "trading", "earn", "-100"],
    ["borrow", "earnBorrow", "earn", "trading", "100"],
    ["withdraw", "earnWithdraw", "earn", "trading", "100"],
  ] as const)(
    "borrowLend operation=%s → %s，%s → %s，amount=%s",
    (operation, actionToken, source, destination, amount) => {
      const delta: PortfolioLedgerDelta = {
        kind: "borrowLend",
        operation,
        amount: "100",
        token: "USDC",
      };
      const result = classifyTransferDelta(delta, USER, NO_BRIDGE);
      expect(result).toMatchObject({ actionToken, source, destination, amount });
    },
  );

  it("spotGenesis：+amount", () => {
    const delta: PortfolioLedgerDelta = { kind: "spotGenesis", amount: "1000", token: "FOO" };
    expect(classifyTransferDelta(delta, USER, NO_BRIDGE)?.amount).toBe("1000");
  });

  it("deployGasAuction / gossipPriorityGasAuction：-amount", () => {
    const deploy: PortfolioLedgerDelta = { kind: "deployGasAuction", amount: "1", token: "HYPE" };
    const priority: PortfolioLedgerDelta = {
      kind: "gossipPriorityGasAuction",
      amount: "1",
      token: "HYPE",
    };
    expect(classifyTransferDelta(deploy, USER, NO_BRIDGE)?.amount).toBe("-1");
    expect(classifyTransferDelta(priority, USER, NO_BRIDGE)?.amount).toBe("-1");
  });

  it("rewardsClaim：+amount，token 缺省回落 USDC", () => {
    const delta: PortfolioLedgerDelta = { kind: "rewardsClaim", amount: "5", token: null };
    const result = classifyTransferDelta(delta, USER, NO_BRIDGE);
    expect(result?.amount).toBe("5");
    expect(result?.asset).toBe("USDC");
  });

  it("accountActivationGas：-amount", () => {
    const delta: PortfolioLedgerDelta = {
      kind: "accountActivationGas",
      amount: "0.01",
      token: "HYPE",
    };
    expect(classifyTransferDelta(delta, USER, NO_BRIDGE)?.amount).toBe("-0.01");
  });

  it("activateDexAbstraction：+amount", () => {
    const delta: PortfolioLedgerDelta = {
      kind: "activateDexAbstraction",
      amount: "10",
      dex: "xyz",
      token: "USDC",
    };
    expect(classifyTransferDelta(delta, USER, NO_BRIDGE)?.amount).toBe("10");
  });

  it("internalTransfer：入向 +(usdc-fee)，出向 -usdc，action=send", () => {
    const incoming: PortfolioLedgerDelta = {
      kind: "internalTransfer",
      user: PEER,
      destination: USER,
      usdc: "10",
      fee: "1",
    };
    const outgoing: PortfolioLedgerDelta = {
      kind: "internalTransfer",
      user: USER,
      destination: PEER,
      usdc: "10",
      fee: "1",
    };
    expect(classifyTransferDelta(incoming, USER, NO_BRIDGE)).toMatchObject({
      amount: "9",
      actionToken: "send",
      counterpartyAddress: PEER,
    });
    expect(classifyTransferDelta(outgoing, USER, NO_BRIDGE)).toMatchObject({
      amount: "-10",
      counterpartyAddress: PEER,
    });
  });

  it("subAccountTransfer：±usdc，action=subAccountTransfer", () => {
    const delta: PortfolioLedgerDelta = {
      kind: "subAccountTransfer",
      user: PEER,
      destination: USER,
      usdc: "5",
    };
    expect(classifyTransferDelta(delta, USER, NO_BRIDGE)).toMatchObject({
      amount: "5",
      actionToken: "subAccountTransfer",
      counterpartyAddress: PEER,
    });
  });

  describe("spotTransfer", () => {
    it("普通点对点：action=send，两端 Trading", () => {
      const delta: PortfolioLedgerDelta = {
        kind: "spotTransfer",
        user: USER,
        destination: PEER,
        token: "HYPE",
        amount: "1",
        fee: "0",
        feeToken: "",
      };
      expect(classifyTransferDelta(delta, USER, NO_BRIDGE)).toMatchObject({
        amount: "-1",
        actionToken: "send",
        source: "trading",
        destination: "trading",
      });
    });

    it("一端是 HyperEVM 系统地址：action=transfer，该端折 HyperEVM", () => {
      const delta: PortfolioLedgerDelta = {
        kind: "spotTransfer",
        user: USDC_HYPEREVM_BRIDGE_ADDRESS,
        destination: USER,
        token: "USDC",
        amount: "1",
        fee: "0",
        feeToken: "",
      };
      expect(classifyTransferDelta(delta, USER, NO_BRIDGE)).toMatchObject({
        actionToken: "transfer",
        source: "hyperevm",
        destination: "trading",
      });
    });
  });

  describe("send", () => {
    it("官方实测 #1：0.000001 USDC 从 USDC evmContract 入账 → Deposit · HyperEVM → Trading", () => {
      const delta: PortfolioLedgerDelta = {
        kind: "send",
        user: USDC_EVM_CONTRACT,
        destination: USER,
        destinationDex: "",
        token: "USDC",
        amount: "0.000001",
        fee: "0",
        feeToken: "",
        nativeTokenFee: null,
        nonce: null,
      };
      expect(classifyTransferDelta(delta, USER, WITH_BRIDGE)).toMatchObject({
        amount: "0.000001",
        actionToken: "deposit",
        actionKind: "deposit",
        source: "hyperevm",
        destination: "trading",
      });
    });

    it("官方实测 #2：-1 HYPE 普通点对点 → Send · Trading → Trading", () => {
      const delta: PortfolioLedgerDelta = {
        kind: "send",
        user: USER,
        destination: PEER,
        destinationDex: "",
        token: "HYPE",
        amount: "1",
        fee: "0",
        feeToken: "",
        nativeTokenFee: null,
        nonce: null,
      };
      expect(classifyTransferDelta(delta, USER, NO_BRIDGE)).toMatchObject({
        amount: "-1",
        asset: "HYPE",
        actionToken: "send",
        actionKind: "transfer",
        source: "trading",
        destination: "trading",
      });
    });

    it("官方实测 #3：来源为泛系统地址（非 USDC evmContract）→ Transfer · HyperEVM → Trading", () => {
      const delta: PortfolioLedgerDelta = {
        kind: "send",
        user: "0x2000000000000000000000000000000000000099" as Address,
        destination: USER,
        destinationDex: "",
        token: "USDC",
        amount: "1",
        fee: "0",
        feeToken: "",
        nativeTokenFee: null,
        nonce: null,
      };
      expect(classifyTransferDelta(delta, USER, WITH_BRIDGE)).toMatchObject({
        actionToken: "transfer",
        actionKind: "transfer",
        source: "hyperevm",
        destination: "trading",
      });
    });

    it("出账到 USDC 系统桥地址 + destinationDex=spot → Withdrawal · Trading → HyperEVM", () => {
      const delta: PortfolioLedgerDelta = {
        kind: "send",
        user: USER,
        destination: USDC_HYPEREVM_BRIDGE_ADDRESS,
        destinationDex: "spot",
        token: "USDC",
        amount: "2",
        fee: "0.2",
        feeToken: "",
        nativeTokenFee: null,
        nonce: null,
      };
      expect(classifyTransferDelta(delta, USER, NO_BRIDGE)).toMatchObject({
        amount: "-2",
        actionToken: "withdrawal",
        actionKind: "withdrawal",
        source: "trading",
        destination: "hyperevm",
      });
    });

    it("nativeTokenFee 非零时费用计价改 HYPE", () => {
      const delta: PortfolioLedgerDelta = {
        kind: "send",
        user: USER,
        destination: PEER,
        destinationDex: "",
        token: "HYPE",
        amount: "1",
        fee: "0",
        feeToken: "",
        nativeTokenFee: "0.001",
        nonce: null,
      };
      const result = classifyTransferDelta(delta, USER, NO_BRIDGE);
      expect(result?.feeAsset).toBe("HYPE");
      expect(result?.feeAmount?.toFixed()).toBe("0.001");
    });

    it("evmContract 缺失时存款判别退回 Send（不误判 Deposit）", () => {
      const delta: PortfolioLedgerDelta = {
        kind: "send",
        user: USDC_EVM_CONTRACT,
        destination: USER,
        destinationDex: "",
        token: "USDC",
        amount: "1",
        fee: "0",
        feeToken: "",
        nativeTokenFee: null,
        nonce: null,
      };
      expect(classifyTransferDelta(delta, USER, NO_BRIDGE)?.actionToken).toBe("send");
    });

    describe("Across 桥腿（SIGLA-1305，字段值取 testnet 实测：0x7fea…d824 账户 nonce 1791617802745）", () => {
      const WITHDRAWAL_NONCE = 1791617802745;
      const NO_ACROSS: AcrossBridgeContext = {
        depositsByNonce: new Map(),
        withdrawalsByNonce: new Map(),
      };

      it("出账 nonce 匹配到 Across out 记录 → Withdrawal · Trading → Arbitrum，带 explorer 链接 + 桥费", () => {
        const delta: PortfolioLedgerDelta = {
          kind: "send",
          user: USER,
          destination: USDC_HYPEREVM_BRIDGE_ADDRESS,
          destinationDex: "spot",
          token: "USDC",
          amount: "0.3",
          fee: "0",
          feeToken: "",
          nativeTokenFee: "0.00002",
          nonce: WITHDRAWAL_NONCE,
        };
        const acrossBridge: AcrossBridgeContext = {
          depositsByNonce: new Map(),
          withdrawalsByNonce: new Map([
            [
              String(WITHDRAWAL_NONCE),
              {
                nonce: String(WITHDRAWAL_NONCE),
                originChainId: 998,
                destinationChainId: 421614,
                depositTxnRef: null,
                fillTxnRef: "0xd190fcff24285668d30a042b58da2e01040014e4bf2b753a7559a851e32c3053",
              },
            ],
          ]),
        };
        const result = classifyTransferDelta(delta, USER, NO_BRIDGE, acrossBridge);
        expect(result).toMatchObject({
          actionToken: "withdrawal",
          destination: "arbitrum",
          status: "completed",
          feeAsset: "USDC",
          bridgeExplorerTxUrl:
            "https://sepolia.arbiscan.io/tx/0xd190fcff24285668d30a042b58da2e01040014e4bf2b753a7559a851e32c3053",
        });
        // 官方实测该账户同笔 Arbitrum 提现费用恒 0.2 USDC（默认桥费，arbitrum 不在专门费率表里）。
        expect(result?.feeAmount?.toFixed()).toBe("0.2");
      });

      it("出账 nonce 未匹配到 Across 记录 → 维持既有 hyperevm 泛化语义，status 为 pending", () => {
        const delta: PortfolioLedgerDelta = {
          kind: "send",
          user: USER,
          destination: USDC_HYPEREVM_BRIDGE_ADDRESS,
          destinationDex: "spot",
          token: "USDC",
          amount: "2",
          fee: "0.2",
          feeToken: "",
          nativeTokenFee: null,
          nonce: WITHDRAWAL_NONCE,
        };
        const result = classifyTransferDelta(delta, USER, NO_BRIDGE, NO_ACROSS);
        expect(result).toMatchObject({
          actionToken: "withdrawal",
          destination: "hyperevm",
          status: "pending",
          bridgeExplorerTxUrl: null,
        });
        expect(result?.feeAmount?.toFixed()).toBe("0.2");
      });

      it("入账 nonce 匹配到 Across in 记录 → Deposit 的 source 换真实源链，带 explorer 链接", () => {
        const delta: PortfolioLedgerDelta = {
          kind: "send",
          user: USDC_EVM_CONTRACT,
          destination: USER,
          destinationDex: "",
          token: "USDC",
          amount: "5",
          fee: "0",
          feeToken: "",
          nativeTokenFee: null,
          nonce: 3849273,
        };
        const acrossBridge: AcrossBridgeContext = {
          depositsByNonce: new Map([
            [
              "3849273",
              {
                nonce: "3849273",
                originChainId: 42161,
                destinationChainId: 1337,
                depositTxnRef: "0xc1fe3d41eb31f931f3c74696a6a23dac7e4ba6ddc8fc26b899a1f2c53935499b",
                fillTxnRef: null,
              },
            ],
          ]),
          withdrawalsByNonce: new Map(),
        };
        const result = classifyTransferDelta(delta, USER, WITH_BRIDGE, acrossBridge);
        expect(result).toMatchObject({
          actionToken: "deposit",
          source: "arbitrum",
          status: "completed",
          bridgeExplorerTxUrl:
            "https://arbiscan.io/tx/0xc1fe3d41eb31f931f3c74696a6a23dac7e4ba6ddc8fc26b899a1f2c53935499b",
        });
      });

      it("入账 nonce 未匹配到 Across 记录 → 维持既有 hyperevm 泛化语义，status 为 pending", () => {
        const delta: PortfolioLedgerDelta = {
          kind: "send",
          user: USDC_EVM_CONTRACT,
          destination: USER,
          destinationDex: "",
          token: "USDC",
          amount: "0.000001",
          fee: "0",
          feeToken: "",
          nativeTokenFee: null,
          nonce: 999,
        };
        const result = classifyTransferDelta(delta, USER, WITH_BRIDGE, NO_ACROSS);
        expect(result).toMatchObject({
          actionToken: "deposit",
          source: "hyperevm",
          status: "pending",
        });
      });
    });
  });
});
