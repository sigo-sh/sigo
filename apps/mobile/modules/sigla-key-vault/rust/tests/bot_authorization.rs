#![allow(clippy::unwrap_used)]
//! Sigla Bot 委托授权（SIGLA-1828，ADR-0188 §2.4 步骤 4）：`sigla-bot` 必须附验签通过的 attestation，签发地址 ∈ 按网络登记表，
//! master / agentAddress / agentName / 网络与请求逐字相等、原生时钟在请求窗口内、期限符合请求种类；任一不符 `AgentNotAllowed`。
//! 没有「验签失败但降级成外部设备」的路径：不带 attestation 的 `sigla-bot` 名字一律拒。
//!
//! 签发 key = 向量里的公开测试私钥（anvil #2，只登记在测试注入的 testnet 登记表里）；生产登记表的私钥只在 Secrets Store。

mod common;

use alloy_primitives::{Signature, B256};
use common::{decode_hex, master_blob, typed_data_case};
use k256::ecdsa::SigningKey;
use serde_json::{json, Value};
use sigla_key_vault::testing::{
    bot_authorization_digest, prepare_batch_at, prepare_batch_with_bot_attesters_at, sign_batch_at,
};
use sigla_key_vault::{
    BatchStep, BotAuthorizationKind, KeyRole, KeyVaultError, PolicyRejection, PreparedBatch, PreviewNote, StepSignature,
};
use std::sync::Arc;

const ANVIL0: &str = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";
const ANVIL0_KEY: &str = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
/// anvil #1：不在登记表里的签发者。
const ANVIL1_KEY: &str = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d";
const ANVIL1: &str = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";
const MINUTE_MS: u64 = 60 * 1000;
const DAY_MS: u64 = 24 * 60 * MINUTE_MS;

fn vectors() -> Value {
    serde_json::from_str(include_str!("../fixtures/bot-authorization-vectors.json")).unwrap()
}

fn request() -> Value {
    vectors()["request"].clone()
}

fn issued_at() -> u64 {
    request()["issuedAt"].as_u64().unwrap()
}

fn attester() -> String {
    vectors()["attester"].as_str().unwrap().to_owned()
}

/// 用给定私钥给请求签 attestation（`0x` + r ‖ s ‖ v，v ∈ {27, 28}）。
fn attest_with(private_key: &str, request: &Value) -> String {
    let digest = bot_authorization_digest(&request.to_string()).unwrap();
    let key = SigningKey::from_slice(&decode_hex(private_key)).unwrap();
    let (signature, recovery) = key.sign_prehash_recoverable(&digest).unwrap();
    let mut bytes = signature.to_bytes().to_vec();
    bytes.push(27 + recovery.to_byte());
    format!("0x{}", alloy_primitives::hex::encode(bytes))
}

fn attest(request: &Value) -> String {
    attest_with(vectors()["attesterPrivateKey"].as_str().unwrap(), request)
}

/// 照请求造 HL `approveAgent` typed data（testnet，`sigla-bot` 名字 + 请求的目标地址）。
fn approve_agent_for(request: &Value) -> Value {
    let mut td = typed_data_case("hl-sdk-approve-agent-testnet")["typedData"].clone();
    td["message"]["agentName"] = request["agentName"].clone();
    td["message"]["agentAddress"] = request["agentAddress"].clone();
    td["message"]["nonce"] = json!(issued_at() + 1000);
    td
}

fn as_mainnet(mut td: Value) -> Value {
    td["domain"]["chainId"] = json!(42161);
    td["message"]["hyperliquidChain"] = json!("Mainnet");
    td
}

fn bot_step(typed: &Value, request: &Value, attestation: &str) -> BatchStep {
    BatchStep::BotAgentApproval {
        typed_data_json: typed.to_string(),
        authorization_json: request.to_string(),
        attestation: attestation.to_owned(),
    }
}

/// 向量里那份合法请求 + 它的 viem attestation。
fn valid_step() -> BatchStep {
    let request = request();
    bot_step(&approve_agent_for(&request), &request, vectors()["attestation"].as_str().unwrap())
}

fn builder_fee() -> Value {
    typed_data_case("hl-sdk-approve-builder-fee-testnet")["typedData"].clone()
}

fn prepare_as(signer: &str, steps: Vec<BatchStep>, now_ms: u64) -> Result<Arc<PreparedBatch>, KeyVaultError> {
    prepare_batch_with_bot_attesters_at(signer.to_owned(), KeyRole::Master, steps, now_ms, vec![attester()])
}

fn prepare(steps: Vec<BatchStep>) -> Result<Arc<PreparedBatch>, KeyVaultError> {
    prepare_as(ANVIL0, steps, issued_at() + 1000)
}

fn assert_agent_not_allowed(label: &str, result: Result<Arc<PreparedBatch>, KeyVaultError>) {
    assert!(
        matches!(result, Err(KeyVaultError::PolicyRejected { reason: PolicyRejection::AgentNotAllowed })),
        "{label}: {result:?}"
    );
}

fn assert_invalid_batch(label: &str, result: Result<Arc<PreparedBatch>, KeyVaultError>) {
    assert!(matches!(result, Err(KeyVaultError::InvalidBatch { .. })), "{label}: {result:?}");
}

/// 改请求的一个字段并重新签 attestation（签发者合法、内容违规）：typed data 跟着请求走。
fn resigned(mutate: impl FnOnce(&mut Value)) -> BatchStep {
    let mut request = request();
    mutate(&mut request);
    bot_step(&approve_agent_for(&request), &request, &attest(&request))
}

#[test]
fn attestation_digest_and_signature_match_viem() {
    let vectors = vectors();
    let digest = bot_authorization_digest(&vectors["request"].to_string()).unwrap();
    assert_eq!(format!("0x{}", alloy_primitives::hex::encode(digest)), vectors["digest"].as_str().unwrap());
    let signature = Signature::try_from(decode_hex(vectors["attestation"].as_str().unwrap()).as_slice()).unwrap();
    let recovered = signature.recover_address_from_prehash(&B256::from(digest)).unwrap();
    assert_eq!(recovered.to_checksum(None), attester());
}

#[test]
fn an_attested_bot_approval_is_signed_by_the_master_with_bot_copy() {
    let prepared = prepare(vec![valid_step()]).unwrap();
    let steps = prepared.steps();
    assert_eq!(steps[0].preview.action, "HyperliquidTransaction:ApproveAgent");
    let valid_until = request()["validUntil"].as_u64().unwrap();
    assert_eq!(
        steps[0].preview.notes,
        [PreviewNote::BotAgentAuthorization { kind: BotAuthorizationKind::Activate, valid_until_ms: valid_until }]
    );
    let digest: B256 = steps[0].digest.parse().unwrap();
    let signatures = sign_batch_at(prepared, master_blob(ANVIL0_KEY), issued_at() + 2000).unwrap();
    let StepSignature::TypedData { signature } = &signatures[0] else { panic!("{signatures:?}") };
    let signer = Signature::try_from(signature.as_slice()).unwrap().recover_address_from_prehash(&digest).unwrap();
    assert_eq!(signer.to_checksum(None), ANVIL0);
}

#[test]
fn builder_fee_may_follow_in_the_same_batch() {
    let prepared = prepare(vec![valid_step(), BatchStep::TypedData { typed_data_json: builder_fee().to_string() }]);
    assert_eq!(prepared.unwrap().steps().len(), 2);
}

#[test]
fn sigla_bot_without_attestation_is_rejected_not_downgraded() {
    let typed = approve_agent_for(&request());
    let result = prepare(vec![BatchStep::TypedData { typed_data_json: typed.to_string() }]);
    assert_agent_not_allowed("plain typed data", result);
}

#[test]
fn production_registry_does_not_know_test_attesters() {
    let result = prepare_batch_at(ANVIL0.to_owned(), KeyRole::Master, vec![valid_step()], issued_at() + 1000, [0; 32]);
    assert_agent_not_allowed("production registry", result);
}

#[test]
fn attester_outside_the_registry_is_rejected() {
    let request = request();
    let step = bot_step(&approve_agent_for(&request), &request, &attest_with(ANVIL1_KEY, &request));
    assert_agent_not_allowed("unregistered attester", prepare(vec![step]));
}

#[test]
fn attesters_are_registered_per_network() {
    // 测试登记表只登记 testnet：mainnet 请求哪怕是同一把 key 签的也不认
    let mut request = request();
    request["network"] = json!("mainnet");
    let step = bot_step(&as_mainnet(approve_agent_for(&request)), &request, &attest(&request));
    assert_agent_not_allowed("mainnet request", prepare(vec![step]));
}

#[test]
fn tampering_with_a_signed_request_breaks_the_attestation() {
    let original = vectors()["attestation"].as_str().unwrap().to_owned();
    for (field, value) in [
        ("agentAddress", json!("0x2222222222222222222222222222222222222222")),
        ("requestId", json!("other")),
        ("kind", json!("rotate")),
    ] {
        let mut request = request();
        request[field] = value;
        let step = bot_step(&approve_agent_for(&request), &request, &original);
        assert_agent_not_allowed(field, prepare(vec![step]));
    }
    let malformed = bot_step(&approve_agent_for(&request()), &request(), "0x1234");
    assert_agent_not_allowed("malformed attestation", prepare(vec![malformed]));
}

#[test]
fn approve_agent_must_match_the_request_field_by_field() {
    let request = request();
    let attestation = vectors()["attestation"].as_str().unwrap().to_owned();
    let mut address = approve_agent_for(&request);
    address["message"]["agentAddress"] = json!("0x2222222222222222222222222222222222222222");
    let mut name = approve_agent_for(&request);
    name["message"]["agentName"] = json!(format!("sigla-bot valid_until {}", issued_at() + 30 * DAY_MS));
    let network = as_mainnet(approve_agent_for(&request));
    for (label, typed) in [("agentAddress", address), ("agentName", name), ("network", network)] {
        assert_agent_not_allowed(label, prepare(vec![bot_step(&typed, &request, &attestation)]));
    }
}

#[test]
fn master_must_be_the_signer() {
    assert_agent_not_allowed("other signer", prepare_as(ANVIL1, vec![valid_step()], issued_at() + 1000));
}

#[test]
fn native_clock_must_be_inside_the_request_window() {
    let expires_at = request()["expiresAt"].as_u64().unwrap();
    assert!(prepare_as(ANVIL0, vec![valid_step()], issued_at() - 30_000).is_ok(), "设备时钟落后 30 s 仍放行");
    assert_agent_not_allowed("too early", prepare_as(ANVIL0, vec![valid_step()], issued_at() - 2 * MINUTE_MS));
    assert!(prepare_as(ANVIL0, vec![valid_step()], expires_at).is_ok());
    assert_agent_not_allowed("expired", prepare_as(ANVIL0, vec![valid_step()], expires_at + 1));
}

#[test]
fn request_constraints_are_enforced_even_when_attested() {
    let issued = issued_at();
    let cases: Vec<(&str, BatchStep)> = vec![
        (
            "validity > 90 d",
            resigned(|r| {
                let until = issued + 90 * DAY_MS + 1;
                r["validUntil"] = json!(until);
                r["agentName"] = json!(format!("sigla-bot valid_until {until}"));
            }),
        ),
        ("ttl > 10 min", resigned(|r| r["expiresAt"] = json!(issued + 10 * MINUTE_MS + 1))),
        ("venue", resigned(|r| r["venue"] = json!("polymarket"))),
        ("unknown kind", resigned(|r| r["kind"] = json!("grant"))),
        ("name suffix", resigned(|r| r["agentName"] = json!(format!("sigla-bot valid_until {}", issued + DAY_MS)))),
        ("name base", resigned(|r| r["agentName"] = json!(format!("sigla-mobile valid_until {}", r["validUntil"])))),
    ];
    for (label, step) in cases {
        assert_agent_not_allowed(label, prepare(vec![step]));
    }
}

#[test]
fn unknown_request_fields_are_rejected() {
    // 多出的字段不进 digest：attestation 仍是原请求那份合法签名，但请求原文多了一个键 ⇒ 拒（不「尽力解析」）
    let mut request = request();
    request["extra"] = json!(true);
    let step = bot_step(&approve_agent_for(&request), &request, vectors()["attestation"].as_str().unwrap());
    assert_agent_not_allowed("extra field", prepare(vec![step]));
}

#[test]
fn attestation_only_vouches_for_sigla_bot() {
    // 合法 attestation 附在 sigla-mobile 的 approveAgent 上：名字不是 sigla-bot ⇒ 拒
    let request = request();
    let mut typed = typed_data_case("hl-sdk-approve-agent-testnet")["typedData"].clone();
    typed["message"]["agentName"] = json!(format!("sigla-mobile valid_until {}", issued_at() + 180 * DAY_MS));
    let step = bot_step(&typed, &request, vectors()["attestation"].as_str().unwrap());
    assert_agent_not_allowed("sigla-mobile", prepare(vec![step]));
    // 附在 builder fee 上
    let fee = bot_step(&builder_fee(), &request, vectors()["attestation"].as_str().unwrap());
    assert_agent_not_allowed("builder fee", prepare(vec![fee]));
}

#[test]
fn revoke_is_a_short_lived_replacement_signed_alone() {
    let issued = issued_at();
    let revoke = |validity: u64| {
        resigned(move |r| {
            r["kind"] = json!("revoke");
            r["validUntil"] = json!(issued + validity);
            r["agentName"] = json!(format!("sigla-bot valid_until {}", issued + validity));
        })
    };
    let prepared = prepare(vec![revoke(5 * MINUTE_MS)]).unwrap();
    assert!(matches!(
        prepared.steps()[0].preview.notes[..],
        [PreviewNote::BotAgentAuthorization { kind: BotAuthorizationKind::Revoke, .. }]
    ));
    assert_agent_not_allowed("revoke for 1 h", prepare(vec![revoke(60 * MINUTE_MS)]));
    let with_fee =
        prepare(vec![revoke(5 * MINUTE_MS), BatchStep::TypedData { typed_data_json: builder_fee().to_string() }]);
    assert_invalid_batch("revoke + builder fee", with_fee);
}

#[test]
fn bot_batches_have_exactly_one_shape() {
    let fee = || BatchStep::TypedData { typed_data_json: builder_fee().to_string() };
    let mobile = || {
        let mut td = typed_data_case("hl-sdk-approve-agent-testnet")["typedData"].clone();
        td["message"]["agentName"] = json!(format!("sigla-mobile valid_until {}", issued_at() + 1000 + 180 * DAY_MS));
        BatchStep::TypedData { typed_data_json: td.to_string() }
    };
    assert_invalid_batch("fee first", prepare(vec![fee(), valid_step()]));
    assert_invalid_batch("two bots", prepare(vec![valid_step(), valid_step()]));
    assert_invalid_batch("bot + mobile agent", prepare(vec![valid_step(), mobile()]));
    assert_invalid_batch("bot + fee + fee", prepare(vec![valid_step(), fee(), fee()]));
    let mainnet_fee = BatchStep::TypedData { typed_data_json: as_mainnet(builder_fee()).to_string() };
    assert_invalid_batch("cross-network fee", prepare(vec![valid_step(), mainnet_fee]));
}
