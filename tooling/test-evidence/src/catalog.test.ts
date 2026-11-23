import { describe, expect, it } from "vitest";

import { TEST_EVIDENCE_CATALOG } from "./catalog";
import { EVIDENCE_KINDS, type EvidenceKind } from "./model.types";
import { validateEvidenceSystem } from "./validator";

interface CapabilityContract {
  dependsOn?: string[];
  required: Partial<Record<EvidenceKind, string[]>>;
  optional?: EvidenceKind[];
  notApplicable?: EvidenceKind[];
}

const ACCOUNT_AND_PERPS_CONTRACT = {
  "account.session.establish": {
    required: {
      kernel: ["session-state-transitions", "wallet-role-selection"],
      integration: ["wallet-inputs-to-readiness"],
      uiState: ["signed-out", "preparing-wallet", "ready-session", "wrong-wallet-role"],
      webJourney: ["authenticate-and-establish-session"],
      mobileJourney: ["authenticate-and-establish-session"],
    },
    optional: ["visual"],
  },
  "account.network.ensure": {
    dependsOn: ["account.session.establish"],
    required: {
      integration: ["switch-target-chain", "add-unknown-chain", "switch-failure"],
      uiState: ["current-network", "network-switching"],
      webJourney: ["switch-app-network"],
      mobileJourney: ["sign-on-configured-chain"],
    },
    optional: ["visual"],
    notApplicable: ["kernel"],
  },
  "account.trading.enable": {
    dependsOn: ["account.network.ensure"],
    required: {
      kernel: [
        "missing-approval-sequence",
        "failed-step-stops-sequence",
        "retry-remaining-approval",
      ],
      integration: ["approve-agent-contract", "approve-builder-fee-contract"],
      uiState: ["approval-progress", "approval-error"],
      visual: ["signing-explainer"],
      webJourney: ["enable-trading"],
      mobileJourney: ["enable-trading"],
    },
  },
  "perps.market-data.observe": {
    required: {
      kernel: ["market-projection", "order-book-projection"],
      integration: ["snapshot-stream-continuity", "coin-switch-isolation"],
      uiState: ["loading-market", "ready-market", "market-error"],
      visual: ["market-header", "order-book"],
      webJourney: ["observe-live-market"],
      mobileJourney: [
        "observe-live-market",
        "open-recent-trade-explorer",
        "recover-recent-trades-feed",
      ],
    },
  },
  "perps.order.estimate": {
    dependsOn: ["perps.market-data.observe"],
    required: {
      kernel: ["margin-estimate", "liquidation-estimate"],
      integration: ["draft-account-market-to-estimate"],
      uiState: ["incomplete-estimate", "ready-estimate"],
      webJourney: ["review-order-estimate"],
      mobileJourney: ["review-order-estimate"],
    },
    optional: ["visual"],
  },
  "perps.order.submit": {
    dependsOn: ["account.trading.enable", "perps.order.estimate"],
    required: {
      kernel: [
        "valid-draft-action",
        "invalid-draft-blocked",
        "resting-ack",
        "filled-ack",
        "error-ack",
      ],
      integration: ["limit-resting-contract", "market-filled-contract", "rejection-contract"],
      uiState: ["invalid-order", "pending-order", "accepted-order", "rejected-order"],
      visual: ["order-form", "order-confirmation"],
      webJourney: ["submit-market-order", "submit-limit-order"],
      mobileJourney: ["submit-market-order", "submit-limit-order"],
    },
  },
  "perps.order.cancel": {
    dependsOn: ["account.trading.enable"],
    required: {
      kernel: ["pending-cancel-reconcile"],
      integration: ["cancel-action-contract"],
      uiState: ["cancel-pending", "cancel-success", "cancel-error"],
      webJourney: ["cancel-open-order"],
    },
    optional: ["visual"],
    notApplicable: ["mobileJourney"],
  },
  "perps.order.modify": {
    dependsOn: ["account.trading.enable", "perps.market-data.observe"],
    required: {
      kernel: [
        "price-modify-preserves-order",
        "size-modify-preserves-order",
        "invalid-modify-blocked",
        "unchanged-modify-noop",
      ],
      integration: ["modify-action-contract"],
      uiState: ["modify-editing", "modify-pending", "modify-rollback"],
      visual: ["inline-order-editor"],
      webJourney: ["modify-open-order"],
    },
    notApplicable: ["mobileJourney"],
  },
  "perps.position.close": {
    dependsOn: ["account.trading.enable", "perps.market-data.observe"],
    required: {
      kernel: ["market-close-reduce-only", "limit-close-reduce-only"],
      integration: ["close-action-contract"],
      uiState: ["close-review", "close-pending", "partial-close", "close-error"],
      visual: ["close-review"],
      webJourney: ["close-position"],
      mobileJourney: ["close-position"],
    },
  },
  "perps.position.tpsl": {
    dependsOn: ["account.trading.enable", "perps.market-data.observe"],
    required: {
      kernel: [
        "trigger-side-rule",
        "trigger-size-rule",
        "whole-position-tpsl",
        "fixed-position-tpsl",
      ],
      integration: ["cancel-then-submit-contract"],
      uiState: ["invalid-tpsl-draft", "ready-tpsl-draft", "tpsl-submitted"],
      visual: ["tpsl-editor"],
      webJourney: ["set-position-tpsl"],
      mobileJourney: ["set-position-tpsl"],
    },
  },
  "perps.margin.adjust": {
    dependsOn: ["account.trading.enable", "perps.market-data.observe"],
    required: {
      kernel: ["add-margin-preview", "reduce-margin-preview", "liquidation-price-preview"],
      integration: ["isolated-margin-action-contract"],
      uiState: ["invalid-margin", "ready-margin", "margin-pending", "margin-error"],
      visual: ["margin-adjustment-sheet"],
      webJourney: ["adjust-isolated-margin"],
      mobileJourney: ["adjust-isolated-margin"],
    },
  },
  "perps.position.pnl": {
    dependsOn: ["perps.market-data.observe"],
    required: {
      kernel: ["long-profit", "long-loss", "short-profit", "short-loss"],
      integration: ["snapshot-to-position-pnl"],
      uiState: ["profit-value", "loss-value", "pnl-unavailable"],
      visual: ["position-pnl"],
      webJourney: ["observe-position-pnl"],
      mobileJourney: ["observe-position-pnl"],
    },
  },
  "perps.position.liquidation": {
    dependsOn: ["perps.market-data.observe"],
    required: {
      kernel: ["liquidation-price-normalized", "missing-liquidation-price"],
      integration: ["authoritative-liquidation-price"],
      uiState: ["liquidation-value", "liquidation-unavailable"],
      visual: ["position-liquidation"],
      webJourney: ["observe-liquidation-risk"],
      mobileJourney: ["observe-liquidation-risk"],
    },
  },
} satisfies Record<string, CapabilityContract>;

const SPOT_FUNDS_AND_PREDICTION_CONTRACT = {
  "spot.order.submit": {
    dependsOn: ["account.trading.enable"],
    required: {
      kernel: [
        "valid-limit-order",
        "valid-market-order",
        "invalid-order-blocked",
        "spot-balance-guard",
      ],
      integration: ["spot-asset-order-contract", "resting-filled-rejected-ack"],
      uiState: ["invalid-order", "pending-order", "accepted-order", "rejected-order"],
      visual: ["order-form"],
      webJourney: ["submit-limit-order", "submit-market-order"],
    },
    notApplicable: ["mobileJourney"],
  },
  "spot.order.cancel": {
    dependsOn: ["account.trading.enable"],
    required: {
      integration: ["spot-asset-cancel-contract", "cancel-result"],
      uiState: ["cancel-pending", "cancel-success", "cancel-error"],
      webJourney: ["cancel-open-order"],
    },
    optional: ["visual"],
    notApplicable: ["kernel", "mobileJourney"],
  },
  "funds.deposit": {
    dependsOn: ["account.session.establish"],
    required: {
      kernel: ["amount-validation", "usdc-unit-conversion"],
      integration: ["bridge-transfer-contract", "deposit-credit-detection"],
      uiState: ["invalid-deposit", "deposit-pending", "awaiting-credit", "deposit-credited"],
      visual: ["deposit-dialog"],
      webJourney: ["deposit-usdc"],
      mobileJourney: ["deposit-usdc"],
    },
  },
  "funds.withdraw": {
    dependsOn: ["account.session.establish"],
    required: {
      kernel: ["amount-and-fee-validation"],
      integration: ["separate-account-withdraw-contract", "unified-account-withdraw-contract"],
      uiState: ["invalid-withdrawal", "withdraw-pending", "withdraw-success", "withdraw-error"],
      visual: ["withdraw-dialog"],
      webJourney: ["withdraw-usdc"],
    },
    notApplicable: ["mobileJourney"],
  },
  "prediction.market-data.observe": {
    required: {
      kernel: ["market-projection", "order-book-projection", "market-lifecycle"],
      integration: ["market-detail-contract", "order-book-stream-continuity"],
      uiState: [
        "loading-market",
        "ready-market",
        "empty-order-book",
        "ended-market",
        "market-error",
      ],
      visual: ["market-card", "market-detail", "order-book"],
      webJourney: ["browse-and-observe-market"],
    },
    notApplicable: ["mobileJourney"],
  },
  "prediction.trading.enable": {
    dependsOn: ["account.session.establish"],
    required: {
      kernel: ["setup-step-order", "already-ready-noop"],
      integration: [
        "wallet-deployment-contract",
        "trading-approvals-contract",
        "builder-signing-contract",
      ],
      uiState: ["not-ready", "setup-progress", "setup-error", "ready"],
      visual: ["enable-trading-dialog"],
      webJourney: ["enable-trading"],
    },
    notApplicable: ["mobileJourney"],
  },
  "prediction.order.submit": {
    dependsOn: ["prediction.market-data.observe", "prediction.trading.enable"],
    required: {
      kernel: ["limit-intent", "market-buy-intent", "market-sell-intent", "invalid-draft-blocked"],
      integration: [
        "l2-credentials-and-order-signature",
        "gtc-limit-submit-contract",
        "fok-market-submit-contract",
        "builder-attribution-contract",
      ],
      uiState: ["invalid-order", "pending-order", "accepted-order", "rejected-order"],
      visual: ["order-ticket"],
      webJourney: ["submit-limit-order", "submit-market-order"],
    },
    notApplicable: ["mobileJourney"],
  },
  "prediction.order.cancel": {
    dependsOn: ["account.session.establish"],
    required: {
      integration: ["l2-cancel-contract", "canceled-and-not-canceled-result"],
      uiState: ["cancel-pending", "cancel-success", "cancel-error"],
      webJourney: ["cancel-open-order"],
    },
    optional: ["visual"],
    notApplicable: ["kernel", "mobileJourney"],
  },
  "prediction.deposit": {
    dependsOn: ["account.session.establish"],
    required: {
      kernel: [
        "account-selection",
        "bridge-selection-reconciliation",
        "minimum-deposit-validation",
        "credited-by-pusd-balance-change",
        "bridge-status-does-not-credit",
        "historical-deposit-legs-filtered",
      ],
      integration: [
        "supported-assets-contract",
        "deposit-address-contract",
        "deposit-status-contract",
      ],
      uiState: ["deposit-selection", "deposit-pending", "deposit-credited", "deposit-error"],
      visual: ["deposit-dialog"],
      webJourney: ["deposit-to-active-account"],
    },
    notApplicable: ["mobileJourney"],
  },
  "prediction.withdraw": {
    dependsOn: ["account.session.establish"],
    required: {
      kernel: [
        "bridge-selection-reconciliation",
        "evm-only-destination-assets",
        "destination-validation",
        "balance-validation",
        "self-recipient-warning",
      ],
      integration: [
        "supported-assets-contract",
        "withdrawal-quote-contract",
        "withdrawal-address-contract",
        "pusd-transfer-contract",
        "withdrawal-status-contract",
      ],
      uiState: [
        "invalid-withdrawal",
        "withdrawal-quoting",
        "withdrawal-transferring",
        "withdrawal-completed",
        "withdrawal-error",
      ],
      visual: ["withdraw-dialog"],
      webJourney: ["withdraw-from-active-account"],
    },
    notApplicable: ["mobileJourney"],
  },
  "prediction.settlement.read": {
    required: {
      kernel: [
        "resolved-winner-projection",
        "unresolved-does-not-guess",
        "position-settlement-projection",
      ],
      integration: ["resolved-market-contract", "redeemable-position-contract"],
      uiState: ["awaiting-resolution", "settled-won", "settled-lost", "indeterminate-settlement"],
      visual: ["settlement-outcome"],
      webJourney: ["observe-market-settlement", "observe-position-settlement"],
    },
    notApplicable: ["mobileJourney"],
  },
} satisfies Record<string, CapabilityContract>;

function expectCatalogContract(contractByCapability: Record<string, CapabilityContract>): void {
  const catalogById = new Map(
    TEST_EVIDENCE_CATALOG.map((capability) => [capability.id, capability]),
  );

  for (const [capabilityId, contract] of Object.entries(contractByCapability)) {
    const capability = catalogById.get(capabilityId);
    expect(capability, capabilityId).toBeDefined();
    expect(capability?.dependsOn ?? []).toEqual(contract.dependsOn ?? []);

    for (const evidenceKind of EVIDENCE_KINDS) {
      const requirement = capability?.requirements[evidenceKind];
      const requiredScenarios = contract.required[evidenceKind];
      if (requiredScenarios) {
        expect(requirement, `${capabilityId}.${evidenceKind}`).toEqual({
          level: "required",
          scenarios: requiredScenarios,
        });
      } else if (contract.optional?.includes(evidenceKind)) {
        expect(requirement?.level, `${capabilityId}.${evidenceKind}`).toBe("optional");
      } else {
        expect(contract.notApplicable, `${capabilityId}.${evidenceKind}`).toContain(evidenceKind);
        expect(requirement, `${capabilityId}.${evidenceKind}`).toEqual({
          level: "not-applicable",
          scenarios: [],
        });
      }
    }
  }
}

describe("Account 与 Perps capability catalog", () => {
  it("登记全部关键用户 capability，并固定最小 requirements 与真实上游依赖", () => {
    expect(
      TEST_EVIDENCE_CATALOG.filter(
        (capability) => capability.id.startsWith("account.") || capability.id.startsWith("perps."),
      ).map((capability) => capability.id),
    ).toEqual(Object.keys(ACCOUNT_AND_PERPS_CONTRACT));

    expectCatalogContract(ACCOUNT_AND_PERPS_CONTRACT);
  });

  it("完整 catalog 依赖存在且无环", () => {
    expect(
      validateEvidenceSystem(TEST_EVIDENCE_CATALOG, {
        schemaVersion: 1,
        generatedAt: "2026-08-09T00:00:00.000Z",
        git: { sha: "catalog-contract", dirty: false },
        suites: [],
        assets: [],
        assetDiagnostics: [],
        evidence: [],
      }),
    ).toEqual([]);
  });
});

describe("Spot、Funds 与 Prediction capability catalog", () => {
  it("登记 Spot、Funds 与 Prediction 时，应固定六类证据要求与真实产品依赖", () => {
    expect(
      TEST_EVIDENCE_CATALOG.filter(
        (capability) =>
          capability.id.startsWith("spot.") ||
          capability.id.startsWith("funds.") ||
          capability.id.startsWith("prediction."),
      ).map((capability) => capability.id),
    ).toEqual(Object.keys(SPOT_FUNDS_AND_PREDICTION_CONTRACT));

    expectCatalogContract(SPOT_FUNDS_AND_PREDICTION_CONTRACT);
  });
});

describe("Mobile market selector capability catalog", () => {
  it("登记分类、二级筛选与跨进程恢复的 required Maestro scenario", () => {
    const capability = TEST_EVIDENCE_CATALOG.find(
      (candidate) => candidate.id === "mobile.market-selector.categories",
    );

    expect(capability?.requirements.mobileJourney).toEqual({
      level: "required",
      scenarios: ["category-subcategory-reopen-relaunch"],
    });
  });
});
