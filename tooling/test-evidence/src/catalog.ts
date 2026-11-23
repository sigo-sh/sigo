import type { EvidenceCatalog } from "./model.types";
import { SPOT_FUNDS_PREDICTION_CATALOG } from "./spot-funds-prediction-catalog";

export const TEST_EVIDENCE_CATALOG = [
  {
    id: "account.session.establish",
    title: "Account 登录会话建立",
    requirements: {
      kernel: {
        level: "required",
        scenarios: ["session-state-transitions", "wallet-role-selection"],
      },
      integration: { level: "required", scenarios: ["wallet-inputs-to-readiness"] },
      uiState: {
        level: "required",
        scenarios: ["signed-out", "preparing-wallet", "ready-session", "wrong-wallet-role"],
      },
      visual: { level: "optional", scenarios: ["sign-in-surface"] },
      webJourney: { level: "required", scenarios: ["authenticate-and-establish-session"] },
      mobileJourney: { level: "required", scenarios: ["authenticate-and-establish-session"] },
    },
  },
  {
    id: "account.network.ensure",
    title: "Account 目标网络确保",
    dependsOn: ["account.session.establish"],
    requirements: {
      kernel: { level: "not-applicable", scenarios: [] },
      integration: {
        level: "required",
        scenarios: ["switch-target-chain", "add-unknown-chain", "switch-failure"],
      },
      uiState: { level: "required", scenarios: ["current-network", "network-switching"] },
      visual: { level: "optional", scenarios: ["network-selector"] },
      webJourney: { level: "required", scenarios: ["switch-app-network"] },
      mobileJourney: { level: "required", scenarios: ["sign-on-configured-chain"] },
    },
  },
  {
    id: "account.trading.enable",
    title: "Account 开启交易",
    dependsOn: ["account.network.ensure"],
    requirements: {
      kernel: {
        level: "required",
        scenarios: [
          "missing-approval-sequence",
          "failed-step-stops-sequence",
          "retry-remaining-approval",
        ],
      },
      integration: {
        level: "required",
        scenarios: ["approve-agent-contract", "approve-builder-fee-contract"],
      },
      uiState: { level: "required", scenarios: ["approval-progress", "approval-error"] },
      visual: { level: "required", scenarios: ["signing-explainer"] },
      webJourney: { level: "required", scenarios: ["enable-trading"] },
      mobileJourney: { level: "required", scenarios: ["enable-trading"] },
    },
  },
  {
    id: "perps.market-data.observe",
    title: "Perps 行情观察",
    requirements: {
      kernel: { level: "required", scenarios: ["market-projection", "order-book-projection"] },
      integration: {
        level: "required",
        scenarios: ["snapshot-stream-continuity", "coin-switch-isolation"],
      },
      uiState: { level: "required", scenarios: ["loading-market", "ready-market", "market-error"] },
      visual: { level: "required", scenarios: ["market-header", "order-book"] },
      webJourney: { level: "required", scenarios: ["observe-live-market"] },
      mobileJourney: {
        level: "required",
        scenarios: [
          "observe-live-market",
          "open-recent-trade-explorer",
          "recover-recent-trades-feed",
        ],
      },
    },
  },
  {
    id: "mobile.market-selector.categories",
    title: "Mobile 市场分类选择与恢复",
    requirements: {
      kernel: { level: "not-applicable", scenarios: [] },
      integration: { level: "not-applicable", scenarios: [] },
      uiState: {
        level: "optional",
        scenarios: ["preference-normalization", "market-membership-projection"],
      },
      visual: { level: "optional", scenarios: ["market-selector-categories"] },
      webJourney: { level: "not-applicable", scenarios: [] },
      mobileJourney: {
        level: "required",
        scenarios: ["category-subcategory-reopen-relaunch"],
      },
    },
  },
  {
    id: "perps.order.estimate",
    title: "Perps 订单估算",
    dependsOn: ["perps.market-data.observe"],
    requirements: {
      kernel: { level: "required", scenarios: ["margin-estimate", "liquidation-estimate"] },
      integration: { level: "required", scenarios: ["draft-account-market-to-estimate"] },
      uiState: { level: "required", scenarios: ["incomplete-estimate", "ready-estimate"] },
      visual: { level: "optional", scenarios: ["order-estimate"] },
      webJourney: { level: "required", scenarios: ["review-order-estimate"] },
      mobileJourney: { level: "required", scenarios: ["review-order-estimate"] },
    },
  },
  {
    id: "perps.order.submit",
    title: "Perps 订单提交",
    dependsOn: ["account.trading.enable", "perps.order.estimate"],
    requirements: {
      kernel: {
        level: "required",
        scenarios: [
          "valid-draft-action",
          "invalid-draft-blocked",
          "resting-ack",
          "filled-ack",
          "error-ack",
        ],
      },
      integration: {
        level: "required",
        scenarios: ["limit-resting-contract", "market-filled-contract", "rejection-contract"],
      },
      uiState: {
        level: "required",
        scenarios: ["invalid-order", "pending-order", "accepted-order", "rejected-order"],
      },
      visual: { level: "required", scenarios: ["order-form", "order-confirmation"] },
      webJourney: { level: "required", scenarios: ["submit-market-order", "submit-limit-order"] },
      mobileJourney: {
        level: "required",
        scenarios: ["submit-market-order", "submit-limit-order"],
      },
    },
  },
  {
    id: "perps.order.cancel",
    title: "Perps 订单撤销",
    dependsOn: ["account.trading.enable"],
    requirements: {
      kernel: { level: "required", scenarios: ["pending-cancel-reconcile"] },
      integration: { level: "required", scenarios: ["cancel-action-contract"] },
      uiState: {
        level: "required",
        scenarios: ["cancel-pending", "cancel-success", "cancel-error"],
      },
      visual: { level: "optional", scenarios: ["cancel-confirmation"] },
      webJourney: { level: "required", scenarios: ["cancel-open-order"] },
      mobileJourney: { level: "not-applicable", scenarios: [] },
    },
  },
  {
    id: "perps.order.modify",
    title: "Perps 订单修改",
    dependsOn: ["account.trading.enable", "perps.market-data.observe"],
    requirements: {
      kernel: {
        level: "required",
        scenarios: [
          "price-modify-preserves-order",
          "size-modify-preserves-order",
          "invalid-modify-blocked",
          "unchanged-modify-noop",
        ],
      },
      integration: { level: "required", scenarios: ["modify-action-contract"] },
      uiState: {
        level: "required",
        scenarios: ["modify-editing", "modify-pending", "modify-rollback"],
      },
      visual: { level: "required", scenarios: ["inline-order-editor"] },
      webJourney: { level: "required", scenarios: ["modify-open-order"] },
      mobileJourney: { level: "not-applicable", scenarios: [] },
    },
  },
  {
    id: "perps.position.close",
    title: "Perps 仓位平仓",
    dependsOn: ["account.trading.enable", "perps.market-data.observe"],
    requirements: {
      kernel: {
        level: "required",
        scenarios: ["market-close-reduce-only", "limit-close-reduce-only"],
      },
      integration: { level: "required", scenarios: ["close-action-contract"] },
      uiState: {
        level: "required",
        scenarios: ["close-review", "close-pending", "partial-close", "close-error"],
      },
      visual: { level: "required", scenarios: ["close-review"] },
      webJourney: { level: "required", scenarios: ["close-position"] },
      mobileJourney: { level: "required", scenarios: ["close-position"] },
    },
  },
  {
    id: "perps.position.tpsl",
    title: "Perps 仓位止盈止损",
    dependsOn: ["account.trading.enable", "perps.market-data.observe"],
    requirements: {
      kernel: {
        level: "required",
        scenarios: [
          "trigger-side-rule",
          "trigger-size-rule",
          "whole-position-tpsl",
          "fixed-position-tpsl",
        ],
      },
      integration: { level: "required", scenarios: ["cancel-then-submit-contract"] },
      uiState: {
        level: "required",
        scenarios: ["invalid-tpsl-draft", "ready-tpsl-draft", "tpsl-submitted"],
      },
      visual: { level: "required", scenarios: ["tpsl-editor"] },
      webJourney: { level: "required", scenarios: ["set-position-tpsl"] },
      mobileJourney: { level: "required", scenarios: ["set-position-tpsl"] },
    },
  },
  {
    id: "perps.margin.adjust",
    title: "Perps 逐仓保证金调整",
    dependsOn: ["account.trading.enable", "perps.market-data.observe"],
    requirements: {
      kernel: {
        level: "required",
        scenarios: ["add-margin-preview", "reduce-margin-preview", "liquidation-price-preview"],
      },
      integration: { level: "required", scenarios: ["isolated-margin-action-contract"] },
      uiState: {
        level: "required",
        scenarios: ["invalid-margin", "ready-margin", "margin-pending", "margin-error"],
      },
      visual: { level: "required", scenarios: ["margin-adjustment-sheet"] },
      webJourney: { level: "required", scenarios: ["adjust-isolated-margin"] },
      mobileJourney: { level: "required", scenarios: ["adjust-isolated-margin"] },
    },
  },
  {
    id: "perps.position.pnl",
    title: "Perps 仓位 PnL",
    dependsOn: ["perps.market-data.observe"],
    requirements: {
      kernel: {
        level: "required",
        scenarios: ["long-profit", "long-loss", "short-profit", "short-loss"],
      },
      integration: { level: "required", scenarios: ["snapshot-to-position-pnl"] },
      uiState: { level: "required", scenarios: ["profit-value", "loss-value", "pnl-unavailable"] },
      visual: { level: "required", scenarios: ["position-pnl"] },
      webJourney: { level: "required", scenarios: ["observe-position-pnl"] },
      mobileJourney: { level: "required", scenarios: ["observe-position-pnl"] },
    },
  },
  {
    id: "perps.position.liquidation",
    title: "Perps 仓位强平风险",
    dependsOn: ["perps.market-data.observe"],
    requirements: {
      kernel: {
        level: "required",
        scenarios: ["liquidation-price-normalized", "missing-liquidation-price"],
      },
      integration: { level: "required", scenarios: ["authoritative-liquidation-price"] },
      uiState: {
        level: "required",
        scenarios: ["liquidation-value", "liquidation-unavailable"],
      },
      visual: { level: "required", scenarios: ["position-liquidation"] },
      webJourney: { level: "required", scenarios: ["observe-liquidation-risk"] },
      mobileJourney: { level: "required", scenarios: ["observe-liquidation-risk"] },
    },
  },
  ...SPOT_FUNDS_PREDICTION_CATALOG,
] satisfies EvidenceCatalog;
