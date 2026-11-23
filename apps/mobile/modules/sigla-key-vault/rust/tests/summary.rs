#![allow(clippy::unwrap_used)]
//! 意图摘要 `PreviewSummary`（ADR-0250 §3 §4，SIGLA-2094）：向量里每个放行的调用都有摘要，
//! 意图类型 / 风险档 / 人类可读金额 / 流向 / 目的地址全由 Rust 从签名内容推出。

mod common;

use common::{
    authorization_nonce_of, clock_ms, intent_case, intent_of, master_blob, request_of, tx_case, typed_data_case,
    vectors,
};
use sigla_key_vault::testing::{prepare_batch_at, preview_evm_transaction, preview_typed_data_at};
use sigla_key_vault::{
    key_info, BatchStep, FlowEndpoint, IntentKind, KeyRole, PreviewSummary, RiskTier, SigningTier, SummaryAmount,
};

fn typed(name: &str) -> PreviewSummary {
    let case = typed_data_case(name);
    let info = key_info(master_blob(case["privateKey"].as_str().unwrap())).unwrap();
    preview_typed_data_at(info.address, info.role, case["typedData"].to_string(), clock_ms())
        .unwrap()
        .summary
        .unwrap_or_else(|| panic!("{name}: 缺摘要"))
}

fn amount(value: &str, unit: &str) -> Option<SummaryAmount> {
    Some(SummaryAmount { value: value.to_owned(), unit: unit.to_owned() })
}

#[test]
fn every_confirmed_typed_data_vector_has_a_summary_and_silent_has_none() {
    for case in vectors()["typedData"].as_array().unwrap() {
        let info = key_info(master_blob(case["privateKey"].as_str().unwrap())).unwrap();
        let name = case["name"].as_str().unwrap();
        let role = if case["tier"] == "silent" { KeyRole::Silent } else { KeyRole::Master };
        let preview =
            preview_typed_data_at(info.address.clone(), role, case["typedData"].to_string(), clock_ms()).unwrap();
        match preview.tier {
            SigningTier::Confirmed => assert!(preview.summary.is_some(), "{name}: 确认档必须有摘要"),
            SigningTier::Silent => assert!(preview.summary.is_none(), "{name}: 静默档不进确认面"),
            SigningTier::EvmTransaction => unreachable!(),
        }
    }
}

#[test]
fn withdraw_is_funds_out_with_checksummed_destination() {
    let summary = typed("hl-withdraw-testnet");
    assert_eq!(summary.intent, IntentKind::WithdrawUsdc);
    assert_eq!(summary.risk, RiskTier::FundsOut);
    assert_eq!(summary.amount, amount("12.5", "USDC"));
    assert_eq!((summary.from, summary.to), (Some(FlowEndpoint::Hyperliquid), Some(FlowEndpoint::Arbitrum)));
    // HL 的 destination 是小写原文，摘要给 EIP-55
    assert_eq!(summary.destination.as_deref(), Some("0x70997970C51812dc3A010C7d01b50e0d17dc79C8"));
}

#[test]
fn cctp_withdraw_and_spot_send_and_send_asset_to_others_are_funds_out() {
    let cctp = typed("hl-sdk-send-to-evm-with-data-spot-testnet");
    assert_eq!((cctp.intent, cctp.risk), (IntentKind::WithdrawUsdcCctp, RiskTier::FundsOut));
    assert_eq!(cctp.amount, amount("25", "USDC"));
    let spot = typed("hl-sdk-spot-send-unit-testnet");
    assert_eq!((spot.intent, spot.risk), (IntentKind::SendSpotToken, RiskTier::FundsOut));
    assert_eq!(spot.destination.as_deref(), Some("0x90F79bf6EB2c4f870365E785982E1f101E93b906"));
    let send = typed("hl-sdk-send-asset-core-send-perp-testnet");
    assert_eq!((send.intent, send.risk), (IntentKind::SendAsset, RiskTier::FundsOut));
    assert!(send.destination.is_some());
}

#[test]
fn send_asset_to_own_hyperevm_is_low_and_has_no_destination_card() {
    for name in ["hl-sdk-send-asset-core-to-evm-mainnet", "hl-sdk-send-asset-hype-to-evm-testnet"] {
        let summary = typed(name);
        assert_eq!((summary.intent, summary.risk), (IntentKind::TransferToOwnHyperEvm, RiskTier::Low), "{name}");
        assert_eq!(summary.destination, None, "{name}: system address 不当收款方展示");
        assert_eq!((summary.from, summary.to), (Some(FlowEndpoint::Spot), Some(FlowEndpoint::HyperEvm)));
    }
}

#[test]
fn class_transfer_direction_and_staking_amounts_are_converted_in_rust() {
    let transfer = typed("hl-sdk-usd-class-transfer-mainnet");
    assert_eq!(transfer.intent, IntentKind::TransferBetweenPerpsAndSpot);
    assert_eq!((transfer.from, transfer.to), (Some(FlowEndpoint::Spot), Some(FlowEndpoint::Perps)));
    assert_eq!(transfer.risk, RiskTier::Low);
    // wei = 100000000，HYPE 8 位小数 = 1
    let deposit = typed("hl-sdk-c-deposit-mainnet");
    assert_eq!((deposit.intent, deposit.risk), (IntentKind::StakingDeposit, RiskTier::Low));
    assert_eq!(deposit.amount, amount("1", "HYPE"));
    let withdraw = typed("hl-sdk-c-withdraw-mainnet");
    assert_eq!(withdraw.intent, IntentKind::StakingWithdraw);
    let delegate = typed("hl-sdk-token-delegate-testnet");
    assert_eq!(delegate.amount, amount("1", "HYPE"));
    assert!(matches!(delegate.intent, IntentKind::Delegate | IntentKind::Undelegate));
    assert!(delegate.destination.is_some(), "validator 必须在首屏");
}

#[test]
fn link_staking_user_is_grant_or_irreversible_with_counterparty() {
    let summary = typed("hl-sdk-link-staking-user-testnet");
    assert_eq!((summary.intent, summary.risk), (IntentKind::LinkStakingAccount, RiskTier::GrantOrIrreversible));
    assert!(summary.destination.is_some());
}

#[test]
fn account_mode_and_builder_fee_are_low() {
    for name in [
        "hl-sdk-user-set-abstraction-unifiedAccount-mainnet",
        "hl-sdk-user-set-abstraction-portfolioMargin-mainnet",
        "hl-sdk-user-set-abstraction-disabled-mainnet",
    ] {
        let summary = typed(name);
        assert_eq!((summary.intent, summary.risk), (IntentKind::ChangeAccountMode, RiskTier::Low), "{name}");
    }
    let fee = typed("hl-approve-builder-fee-mainnet");
    assert_eq!((fee.intent, fee.risk), (IntentKind::ApproveBuilderFee, RiskTier::Low));
}

fn evm(name: &str) -> PreviewSummary {
    let case = tx_case(name);
    let info = key_info(master_blob(case["privateKey"].as_str().unwrap())).unwrap();
    preview_evm_transaction(info.address, info.role, request_of(&case)).unwrap().summary.unwrap()
}

#[test]
fn evm_rules_convert_base_units_to_human_readable() {
    let bridge = evm("legacy-bridge-deposit-arbitrum-one");
    assert_eq!((bridge.intent, bridge.risk), (IntentKind::DepositUsdc, RiskTier::Low));
    assert_eq!((bridge.from, bridge.to), (Some(FlowEndpoint::Arbitrum), Some(FlowEndpoint::Hyperliquid)));
    assert!(bridge.amount.as_ref().is_some_and(|a| a.unit == "USDC" && !a.value.contains("000000")));
    let approve = evm("hyperevm-usdc-approve-core-deposit-testnet");
    assert_eq!(approve.intent, IntentKind::ApproveUsdcForCoreDeposit);
    let deposit = evm("hyperevm-core-deposit-mainnet");
    assert_eq!(deposit.intent, IntentKind::DepositUsdcToCore);
    let hype = evm("hyperevm-native-hype-to-core-testnet");
    assert_eq!((hype.intent, hype.risk), (IntentKind::MoveHypeToCore, RiskTier::Low));
    assert_eq!(hype.amount.as_ref().map(|a| a.unit.as_str()), Some("HYPE"));
}

#[test]
fn cctp_deposit_intent_summary_uses_6_decimals() {
    let case = intent_case("cctp-deposit-intent-arbitrum-one");
    let info = key_info(master_blob(case["privateKey"].as_str().unwrap())).unwrap();
    let steps = vec![BatchStep::CctpDepositIntent { intent: intent_of(&case) }];
    let prepared = prepare_batch_at(info.address, info.role, steps, clock_ms(), authorization_nonce_of(&case)).unwrap();
    let summary = prepared.steps()[0].preview.summary.clone().unwrap();
    assert_eq!((summary.intent, summary.risk), (IntentKind::DepositUsdc, RiskTier::Low));
    assert_eq!(summary.amount, amount("1000", "USDC")); // 1_000_000_000 base units
    let batch = prepared.batch_summary();
    assert_eq!((batch.risk, batch.steps), (RiskTier::Low, vec![IntentKind::DepositUsdc]));
}

const DAY_MS: u64 = 24 * 60 * 60 * 1000;

fn approve_agent(name: &str, valid_until: u64, agent: &str) -> PreviewSummary {
    let case = typed_data_case("hl-sdk-approve-agent-testnet");
    let info = key_info(master_blob(case["privateKey"].as_str().unwrap())).unwrap();
    let mut typed_data = case["typedData"].clone();
    typed_data["message"]["agentName"] = serde_json::json!(format!("{name} valid_until {valid_until}"));
    typed_data["message"]["agentAddress"] = serde_json::json!(agent);
    preview_typed_data_at(info.address, info.role, typed_data.to_string(), clock_ms()).unwrap().summary.unwrap()
}

#[test]
fn agent_grants_are_risk_tiered_by_who_receives_trading_rights() {
    let agent = "0x1111111111111111111111111111111111111111";
    let now = clock_ms();
    let mobile = approve_agent("sigla-mobile", now + 180 * DAY_MS, agent);
    assert_eq!((mobile.intent, mobile.risk), (IntentKind::EnableTrading, RiskTier::Low));
    let device = approve_agent("sigla-abcd23", now + 30 * DAY_MS, agent);
    assert_eq!((device.intent, device.risk), (IntentKind::AuthorizeDeviceAgent, RiskTier::GrantOrIrreversible));
    assert_eq!(device.destination.as_deref(), Some(agent), "外部 agent 地址必须在首屏");
    let device_removal = approve_agent("sigla-abcd23", now + 60 * 1000, agent);
    assert_eq!((device_removal.intent, device_removal.risk), (IntentKind::RemoveAgent, RiskTier::GrantOrIrreversible));
    let zero = "0x0000000000000000000000000000000000000000";
    let removal = approve_agent("my-script", now + 60 * 1000, zero);
    assert_eq!((removal.intent, removal.risk), (IntentKind::RemoveAgent, RiskTier::GrantOrIrreversible));
}
