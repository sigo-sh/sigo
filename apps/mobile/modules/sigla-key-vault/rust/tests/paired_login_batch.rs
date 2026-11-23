#![allow(clippy::unwrap_used)]
//! 扫码配对的批签组合（SIGLA-1702，ADR-0207 §4 §6）：登录批只放行三种形状，设备 agent 撤销只能成批单独签。
//!
//! 登录步骤用共享样本 `testnet-canonical`（签名者 anvil0、testnet、2026-10-22T08:01:00Z）；HL action 用 viem 向量改写
//! `agentName` / 网络，按同一时钟评估。

mod common;

use alloy_dyn_abi::TypedData;
use alloy_primitives::{eip191_hash_message, Signature};
use common::{master_blob, typed_data_case};
use serde_json::{json, Value};
use sigla_key_vault::testing::prepare_batch_strict_clock_at;
use sigla_key_vault::testing::sign_batch_at;
use sigla_key_vault::{
    BatchStep, KeyRole, KeyVaultError, LoginEnvironment, PairingLoginSummary, PairingTradingGrant, PolicyRejection,
    PreparedBatch, PreviewNote, StepSignature,
};
use std::sync::Arc;

/// 样本 `testnet-canonical` 的 `now`（2026-10-22T08:01:00.000Z）。
const NOW_MS: u64 = 1_792_656_060_000;
const DAY_MS: u64 = 24 * 60 * 60 * 1000;
const MINUTE_MS: u64 = 60 * 1000;
const ANVIL0: &str = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";

fn login_vectors() -> Value {
    serde_json::from_str(include_str!("../../../../../../docs/api/user-foundation/siwe-login-vectors.json")).unwrap()
}

fn canonical() -> (String, String) {
    let vectors = login_vectors();
    let case = vectors["vectors"].as_array().unwrap().iter().find(|c| c["name"] == "testnet-canonical").unwrap();
    (case["message"].as_str().unwrap().to_owned(), case["challengeId"].as_str().unwrap().to_owned())
}

fn signer_blob() -> Vec<u8> {
    master_blob(login_vectors()["testKeys"]["anvil0"].as_str().unwrap())
}

fn login() -> BatchStep {
    let (message, request_id) = canonical();
    BatchStep::SiweLogin { message, request_id, environment: LoginEnvironment::Testnet }
}

fn typed(value: Value) -> BatchStep {
    BatchStep::TypedData { typed_data_json: value.to_string() }
}

fn as_mainnet(mut td: Value) -> Value {
    td["domain"]["chainId"] = json!(42161);
    td["message"]["hyperliquidChain"] = json!("Mainnet");
    td
}

/// `approveAgent`（testnet）：给定名字、`valid_until` 与目标地址。
fn approve_agent(name: &str, valid_until: u64, agent: &str) -> Value {
    let mut td = typed_data_case("hl-sdk-approve-agent-testnet")["typedData"].clone();
    td["message"]["agentName"] = json!(format!("{name} valid_until {valid_until}"));
    td["message"]["agentAddress"] = json!(agent);
    td["message"]["nonce"] = json!(NOW_MS);
    td
}

fn device_agent() -> Value {
    approve_agent("sigla-abcd23", NOW_MS + 30 * DAY_MS, "0x1111111111111111111111111111111111111111")
}

fn mobile_agent() -> Value {
    approve_agent("sigla-mobile", NOW_MS + 180 * DAY_MS, "0x1111111111111111111111111111111111111111")
}

/// 撤销：同名顶替到另一地址，1 分钟后到期。
fn removal(name: &str) -> Value {
    approve_agent(name, NOW_MS + MINUTE_MS, "0x2222222222222222222222222222222222222222")
}

fn builder_fee() -> Value {
    typed_data_case("hl-sdk-approve-builder-fee-testnet")["typedData"].clone()
}

fn prepare(steps: Vec<BatchStep>) -> Result<Arc<PreparedBatch>, KeyVaultError> {
    prepare_batch_strict_clock_at(ANVIL0.to_owned(), KeyRole::Master, steps, NOW_MS)
}

fn assert_invalid_batch(label: &str, steps: Vec<BatchStep>) {
    let result = prepare(steps);
    assert!(matches!(result, Err(KeyVaultError::InvalidBatch { .. })), "{label}: {result:?}");
}

#[test]
fn the_three_paired_login_shapes_are_allowed() {
    for steps in [
        vec![login()],
        vec![login(), typed(device_agent())],
        vec![login(), typed(device_agent()), typed(builder_fee())],
    ] {
        let len = steps.len();
        assert_eq!(prepare(steps).unwrap().steps().len(), len);
    }
}

#[test]
fn a_three_step_login_batch_signs_each_payload_with_the_master_key() {
    let (message, _) = canonical();
    let payloads = [device_agent(), builder_fee()];
    let prepared = prepare(vec![login(), typed(payloads[0].clone()), typed(payloads[1].clone())]).unwrap();
    let actions: Vec<String> = prepared.steps().iter().map(|step| step.preview.action.clone()).collect();
    assert_eq!(
        actions,
        ["siglaLogin", "HyperliquidTransaction:ApproveAgent", "HyperliquidTransaction:ApproveBuilderFee"]
    );
    let signatures = sign_batch_at(prepared, signer_blob(), NOW_MS + 1000).unwrap();
    let recover =
        |bytes: &[u8], digest| Signature::try_from(bytes).unwrap().recover_address_from_prehash(&digest).unwrap();
    match &signatures[0] {
        StepSignature::PersonalMessage { signature } => {
            assert_eq!(recover(signature, eip191_hash_message(&message)).to_checksum(None), ANVIL0);
        }
        other => panic!("step 0: {other:?}"),
    }
    for (index, payload) in payloads.iter().enumerate() {
        let digest = serde_json::from_value::<TypedData>(payload.clone()).unwrap().eip712_signing_hash().unwrap();
        match &signatures[index + 1] {
            StepSignature::TypedData { signature } => {
                assert_eq!(recover(signature, digest).to_checksum(None), ANVIL0, "step {}", index + 1);
            }
            other => panic!("step {}: {other:?}", index + 1),
        }
    }
}

#[test]
fn a_login_batch_rejects_any_other_shape() {
    assert_invalid_batch("login + builder fee", vec![login(), typed(builder_fee())]);
    assert_invalid_batch("login + sigla-mobile agent", vec![login(), typed(mobile_agent())]);
    assert_invalid_batch("login + device agent removal", vec![login(), typed(removal("sigla-abcd23"))]);
    assert_invalid_batch(
        "login + builder fee + agent (wrong order)",
        vec![login(), typed(builder_fee()), typed(device_agent())],
    );
    assert_invalid_batch("login + agent + agent", vec![login(), typed(device_agent()), typed(device_agent())]);
    assert_invalid_batch("login not first", vec![typed(device_agent()), login()]);
    assert_invalid_batch("two logins", vec![login(), login()]);
    assert_invalid_batch(
        "four steps",
        vec![login(), typed(device_agent()), typed(builder_fee()), typed(builder_fee())],
    );
    let withdraw = typed_data_case("hl-sdk-withdraw3-testnet")["typedData"].clone();
    assert_invalid_batch("login + agent + withdraw", vec![login(), typed(device_agent()), typed(withdraw)]);
}

/// testnet 包的登录挑战不能顺带授权 mainnet 的 agent / builder fee：两步 HL action 的网络必须与登录环境一致。
#[test]
fn a_login_batch_rejects_hl_actions_on_another_network() {
    assert_invalid_batch("mainnet agent", vec![login(), typed(as_mainnet(device_agent()))]);
    let mainnet_fee = typed_data_case("hl-sdk-approve-builder-fee-mainnet")["typedData"].clone();
    assert_invalid_batch("mainnet builder fee", vec![login(), typed(device_agent()), typed(mainnet_fee)]);
}

/// 逐步策略先于组合规则：登录批里的 agent 名字 / 有效期越界按 `AgentNotAllowed` 拒。
#[test]
fn a_login_batch_with_an_out_of_policy_agent_is_rejected_by_the_step_policy() {
    for (label, name, valid_until) in [
        ("uppercase name", "sigla-ABCD23", NOW_MS + 30 * DAY_MS),
        ("expiry 31 days", "sigla-abcd23", NOW_MS + 31 * DAY_MS),
        ("expiry 180 days on a device name", "sigla-abcd23", NOW_MS + 180 * DAY_MS),
        ("sigla-mobile with 30 days", "sigla-mobile", NOW_MS + 30 * DAY_MS),
    ] {
        let agent = approve_agent(name, valid_until, "0x1111111111111111111111111111111111111111");
        let result = prepare(vec![login(), typed(agent)]);
        assert!(
            matches!(result, Err(KeyVaultError::PolicyRejected { reason: PolicyRejection::AgentNotAllowed })),
            "{label}: {result:?}"
        );
    }
}

#[test]
fn device_agent_removals_sign_as_a_batch_of_their_own() {
    let names = ["sigla-aaaaaa", "sigla-bbbbbb", "sigla-cccccc", "sigla-dddddd"];
    for count in 1..=names.len() {
        let steps = names[..count].iter().map(|name| typed(removal(name))).collect();
        assert_eq!(prepare(steps).unwrap().steps().len(), count);
    }
    let five = ["sigla-aaaaaa", "sigla-bbbbbb", "sigla-cccccc", "sigla-dddddd", "sigla-eeeeee"];
    assert_invalid_batch("five removals", five.iter().map(|name| typed(removal(name))).collect());
}

#[test]
fn device_agent_removals_do_not_mix_with_anything_else() {
    let remove = || typed(removal("sigla-aaaaaa"));
    assert_invalid_batch("removal + device agent", vec![remove(), typed(device_agent())]);
    assert_invalid_batch("removal + sigla-mobile agent", vec![remove(), typed(mobile_agent())]);
    assert_invalid_batch("removal + builder fee", vec![remove(), typed(builder_fee())]);
    assert_invalid_batch("same name twice", vec![remove(), remove()]);
    assert_invalid_batch("two networks", vec![remove(), typed(as_mainnet(removal("sigla-bbbbbb")))]);
}

/// 不含登录 / 撤销的批次照旧：本机开启交易，以及电脑入金后经手机待签请求开启交易。
#[test]
fn enable_trading_batches_are_unchanged() {
    assert!(prepare(vec![typed(mobile_agent()), typed(builder_fee())]).is_ok());
    assert!(prepare(vec![typed(device_agent()), typed(builder_fee())]).is_ok());
    assert!(prepare(vec![typed(device_agent())]).is_ok());
}

/// 登录批首步的配对登录摘要（ADR-0208 §3）：只出现在登录步骤上，内容全部从签名内容推出。
fn pairing_notes(prepared: &PreparedBatch) -> Vec<Vec<PreviewNote>> {
    prepared.steps().into_iter().map(|step| step.preview.notes).collect()
}

#[test]
fn an_unfunded_login_batch_is_a_pairing_login_without_trading() {
    let prepared = prepare(vec![login()]).unwrap();
    let summary = PairingLoginSummary { account: ANVIL0.to_owned(), trading: None };
    assert_eq!(pairing_notes(&prepared), vec![vec![PreviewNote::PairingLogin { summary }]]);
}

#[test]
fn a_login_batch_with_a_device_agent_summarises_the_grant() {
    for (steps, builder_fee) in [
        (vec![login(), typed(device_agent())], false),
        (vec![login(), typed(device_agent()), typed(builder_fee())], true),
    ] {
        let len = steps.len();
        let prepared = prepare(steps).unwrap();
        let summary = PairingLoginSummary {
            account: ANVIL0.to_owned(),
            trading: Some(PairingTradingGrant {
                agent_address: "0x1111111111111111111111111111111111111111".to_owned(),
                agent_name: "sigla-abcd23".to_owned(),
                valid_until_ms: NOW_MS + 30 * DAY_MS,
                builder_fee,
            }),
        };
        let mut expected = vec![vec![PreviewNote::PairingLogin { summary }]];
        expected.resize(len, Vec::new());
        assert_eq!(pairing_notes(&prepared), expected, "builder fee {builder_fee}");
    }
}

#[test]
fn batches_without_a_login_carry_no_pairing_note() {
    for steps in [
        vec![typed(device_agent()), typed(builder_fee())],
        vec![typed(mobile_agent()), typed(builder_fee())],
        vec![typed(removal("sigla-aaaaaa"))],
    ] {
        let prepared = prepare(steps).unwrap();
        assert!(pairing_notes(&prepared).iter().flatten().next().is_none());
    }
}
