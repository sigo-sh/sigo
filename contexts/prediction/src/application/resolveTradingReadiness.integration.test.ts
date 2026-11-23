/**
 * resolveTradingReadiness —— 编排层集成测（注入 fake port，不打真链）。
 *
 * 盯两条判据：
 * 1. **未部署路径零 signer**：不调 `resolveApprovalsMissing`（未部署 ⟹ 必然缺授权，无须查）。
 * 2. 已部署时才查授权缺口，并正确折成门 + 步骤。
 */
import { describe, expect, it, vi } from "vitest";

import { asAddress } from "@sigla/shared-kernel";

import { PolymarketWallet } from "../domain/entities/PolymarketWallet";
import { PredictionAccount } from "../domain/entities/PredictionAccount";
import { resolveTradingReadiness } from "./resolveTradingReadiness";

const OWNER = asAddress("0xf3C8F154abFD7Ce8Dc860C2Fe9Ddc0F6CE0E9c4f");
const WALLET = asAddress("0x7f25d6b5842b495d2955e62e088bcfb560b36d04");

const active = new PredictionAccount({
  wallet: new PolymarketWallet({ address: WALLET, kind: "deposit-wallet-beacon", owner: OWNER }),
  deployed: false,
  pusdUnits: "2200000",
});

describe("resolveTradingReadiness", () => {
  it("active === null → NotReady，零 I/O（不查 relayer、不查授权）", async () => {
    const fetchDeployed = vi.fn();
    const resolveApprovalsMissing = vi.fn();
    const result = await resolveTradingReadiness({ fetchDeployed, resolveApprovalsMissing }, null);

    expect(result).toEqual({ gate: "NotReady", steps: [], active: null });
    expect(fetchDeployed).not.toHaveBeenCalled();
    expect(resolveApprovalsMissing).not.toHaveBeenCalled();
  });

  it("🔴 未部署 → [deploy, approve] + NeedsEnableTrading，且**不查授权**（零 signer）", async () => {
    const fetchDeployed = vi.fn(() => Promise.resolve(false));
    const resolveApprovalsMissing = vi.fn(() => Promise.resolve(false));

    const result = await resolveTradingReadiness(
      { fetchDeployed, resolveApprovalsMissing },
      active,
    );

    expect(result.gate).toBe("NeedsEnableTrading");
    expect(result.steps).toEqual(["deploy", "approve"]);
    expect(fetchDeployed).toHaveBeenCalledWith(WALLET);
    // 未部署路径绝不触碰需 signer 的授权查询。
    expect(resolveApprovalsMissing).not.toHaveBeenCalled();
  });

  it("已部署 + 缺授权 → [approve] + NeedsEnableTrading", async () => {
    const result = await resolveTradingReadiness(
      {
        fetchDeployed: () => Promise.resolve(true),
        resolveApprovalsMissing: () => Promise.resolve(true),
      },
      active,
    );

    expect(result.gate).toBe("NeedsEnableTrading");
    expect(result.steps).toEqual(["approve"]);
  });

  it("已部署 + 授权齐 → Ready + []（已在官网设置过的用户）", async () => {
    const result = await resolveTradingReadiness(
      {
        fetchDeployed: () => Promise.resolve(true),
        resolveApprovalsMissing: () => Promise.resolve(false),
      },
      active,
    );

    expect(result.gate).toBe("Ready");
    expect(result.steps).toEqual([]);
  });
});
