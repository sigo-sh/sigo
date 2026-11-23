import type { EvidenceCatalog } from "./model.types";

export const SPOT_FUNDS_PREDICTION_CATALOG = [
  {
    id: "spot.order.submit",
    title: "Spot 订单提交",
    dependsOn: ["account.trading.enable"],
    requirements: {
      kernel: {
        level: "required",
        scenarios: [
          "valid-limit-order",
          "valid-market-order",
          "invalid-order-blocked",
          "spot-balance-guard",
        ],
      },
      integration: {
        level: "required",
        scenarios: ["spot-asset-order-contract", "resting-filled-rejected-ack"],
      },
      uiState: {
        level: "required",
        scenarios: ["invalid-order", "pending-order", "accepted-order", "rejected-order"],
      },
      visual: { level: "required", scenarios: ["order-form"] },
      webJourney: {
        level: "required",
        scenarios: ["submit-limit-order", "submit-market-order"],
      },
      mobileJourney: { level: "not-applicable", scenarios: [] },
    },
  },
  {
    id: "spot.order.cancel",
    title: "Spot 订单撤销",
    dependsOn: ["account.trading.enable"],
    requirements: {
      kernel: { level: "not-applicable", scenarios: [] },
      integration: {
        level: "required",
        scenarios: ["spot-asset-cancel-contract", "cancel-result"],
      },
      uiState: {
        level: "required",
        scenarios: ["cancel-pending", "cancel-success", "cancel-error"],
      },
      visual: { level: "optional", scenarios: ["open-orders"] },
      webJourney: { level: "required", scenarios: ["cancel-open-order"] },
      mobileJourney: { level: "not-applicable", scenarios: [] },
    },
  },
  {
    id: "funds.deposit",
    title: "资金充值",
    dependsOn: ["account.session.establish"],
    requirements: {
      kernel: {
        level: "required",
        scenarios: ["amount-validation", "usdc-unit-conversion"],
      },
      integration: {
        level: "required",
        scenarios: ["bridge-transfer-contract", "deposit-credit-detection"],
      },
      uiState: {
        level: "required",
        scenarios: ["invalid-deposit", "deposit-pending", "awaiting-credit", "deposit-credited"],
      },
      visual: { level: "required", scenarios: ["deposit-dialog"] },
      webJourney: { level: "required", scenarios: ["deposit-usdc"] },
      mobileJourney: { level: "required", scenarios: ["deposit-usdc"] },
    },
  },
  {
    id: "funds.withdraw",
    title: "资金提现",
    dependsOn: ["account.session.establish"],
    requirements: {
      kernel: { level: "required", scenarios: ["amount-and-fee-validation"] },
      integration: {
        level: "required",
        scenarios: ["separate-account-withdraw-contract", "unified-account-withdraw-contract"],
      },
      uiState: {
        level: "required",
        scenarios: ["invalid-withdrawal", "withdraw-pending", "withdraw-success", "withdraw-error"],
      },
      visual: { level: "required", scenarios: ["withdraw-dialog"] },
      webJourney: { level: "required", scenarios: ["withdraw-usdc"] },
      mobileJourney: { level: "not-applicable", scenarios: [] },
    },
  },
  {
    id: "prediction.market-data.observe",
    title: "Prediction 行情观察",
    requirements: {
      kernel: {
        level: "required",
        scenarios: ["market-projection", "order-book-projection", "market-lifecycle"],
      },
      integration: {
        level: "required",
        scenarios: ["market-detail-contract", "order-book-stream-continuity"],
      },
      uiState: {
        level: "required",
        scenarios: [
          "loading-market",
          "ready-market",
          "empty-order-book",
          "ended-market",
          "market-error",
        ],
      },
      visual: {
        level: "required",
        scenarios: ["market-card", "market-detail", "order-book"],
      },
      webJourney: { level: "required", scenarios: ["browse-and-observe-market"] },
      mobileJourney: { level: "not-applicable", scenarios: [] },
    },
  },
  {
    id: "prediction.trading.enable",
    title: "Prediction 开启交易",
    dependsOn: ["account.session.establish"],
    requirements: {
      kernel: { level: "required", scenarios: ["setup-step-order", "already-ready-noop"] },
      integration: {
        level: "required",
        scenarios: [
          "wallet-deployment-contract",
          "trading-approvals-contract",
          "builder-signing-contract",
        ],
      },
      uiState: {
        level: "required",
        scenarios: ["not-ready", "setup-progress", "setup-error", "ready"],
      },
      visual: { level: "required", scenarios: ["enable-trading-dialog"] },
      webJourney: { level: "required", scenarios: ["enable-trading"] },
      mobileJourney: { level: "not-applicable", scenarios: [] },
    },
  },
  {
    id: "prediction.order.submit",
    title: "Prediction 订单提交",
    dependsOn: ["prediction.market-data.observe", "prediction.trading.enable"],
    requirements: {
      kernel: {
        level: "required",
        scenarios: [
          "limit-intent",
          "market-buy-intent",
          "market-sell-intent",
          "invalid-draft-blocked",
        ],
      },
      integration: {
        level: "required",
        scenarios: [
          "l2-credentials-and-order-signature",
          "gtc-limit-submit-contract",
          "fok-market-submit-contract",
          "builder-attribution-contract",
        ],
      },
      uiState: {
        level: "required",
        scenarios: ["invalid-order", "pending-order", "accepted-order", "rejected-order"],
      },
      visual: { level: "required", scenarios: ["order-ticket"] },
      webJourney: {
        level: "required",
        scenarios: ["submit-limit-order", "submit-market-order"],
      },
      mobileJourney: { level: "not-applicable", scenarios: [] },
    },
  },
  {
    id: "prediction.order.cancel",
    title: "Prediction 订单撤销",
    dependsOn: ["account.session.establish"],
    requirements: {
      kernel: { level: "not-applicable", scenarios: [] },
      integration: {
        level: "required",
        scenarios: ["l2-cancel-contract", "canceled-and-not-canceled-result"],
      },
      uiState: {
        level: "required",
        scenarios: ["cancel-pending", "cancel-success", "cancel-error"],
      },
      visual: { level: "optional", scenarios: ["open-orders"] },
      webJourney: { level: "required", scenarios: ["cancel-open-order"] },
      mobileJourney: { level: "not-applicable", scenarios: [] },
    },
  },
  {
    id: "prediction.deposit",
    title: "Prediction 充值",
    dependsOn: ["account.session.establish"],
    requirements: {
      kernel: {
        level: "required",
        scenarios: [
          "account-selection",
          "bridge-selection-reconciliation",
          "minimum-deposit-validation",
          "credited-by-pusd-balance-change",
          "bridge-status-does-not-credit",
          "historical-deposit-legs-filtered",
        ],
      },
      integration: {
        level: "required",
        scenarios: [
          "supported-assets-contract",
          "deposit-address-contract",
          "deposit-status-contract",
        ],
      },
      uiState: {
        level: "required",
        scenarios: ["deposit-selection", "deposit-pending", "deposit-credited", "deposit-error"],
      },
      visual: { level: "required", scenarios: ["deposit-dialog"] },
      webJourney: { level: "required", scenarios: ["deposit-to-active-account"] },
      mobileJourney: { level: "not-applicable", scenarios: [] },
    },
  },
  {
    id: "prediction.withdraw",
    title: "Prediction 提现",
    dependsOn: ["account.session.establish"],
    requirements: {
      kernel: {
        level: "required",
        scenarios: [
          "bridge-selection-reconciliation",
          "evm-only-destination-assets",
          "destination-validation",
          "balance-validation",
          "self-recipient-warning",
        ],
      },
      integration: {
        level: "required",
        scenarios: [
          "supported-assets-contract",
          "withdrawal-quote-contract",
          "withdrawal-address-contract",
          "pusd-transfer-contract",
          "withdrawal-status-contract",
        ],
      },
      uiState: {
        level: "required",
        scenarios: [
          "invalid-withdrawal",
          "withdrawal-quoting",
          "withdrawal-transferring",
          "withdrawal-completed",
          "withdrawal-error",
        ],
      },
      visual: { level: "required", scenarios: ["withdraw-dialog"] },
      webJourney: { level: "required", scenarios: ["withdraw-from-active-account"] },
      mobileJourney: { level: "not-applicable", scenarios: [] },
    },
  },
  {
    id: "prediction.settlement.read",
    title: "Prediction 结算结果读取",
    requirements: {
      kernel: {
        level: "required",
        scenarios: [
          "resolved-winner-projection",
          "unresolved-does-not-guess",
          "position-settlement-projection",
        ],
      },
      integration: {
        level: "required",
        scenarios: ["resolved-market-contract", "redeemable-position-contract"],
      },
      uiState: {
        level: "required",
        scenarios: [
          "awaiting-resolution",
          "settled-won",
          "settled-lost",
          "indeterminate-settlement",
        ],
      },
      visual: { level: "required", scenarios: ["settlement-outcome"] },
      webJourney: {
        level: "required",
        scenarios: ["observe-market-settlement", "observe-position-settlement"],
      },
      mobileJourney: { level: "not-applicable", scenarios: [] },
    },
  },
] satisfies EvidenceCatalog;
