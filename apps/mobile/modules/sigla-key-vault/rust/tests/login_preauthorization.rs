#![allow(clippy::unwrap_used)]
//! 建号登录预授权（SIG-232，ADR-0362 §3）：建号确认面一次 user presence 换一张预授权——仅限该 master 地址、仅一次、
//! 60 s、只用于 `SignIn`。凭它签 SIWE 时 Rust 照旧逐字节核对规范登录原文、地址、key；任一不符即拒，且**任何一次**
//! 签名尝试（含失败）都作废预授权——失败后拿对的输入重来也签不出。

mod common;

use common::master_blob;
use serde_json::Value;
use sigla_key_vault::testing::{issue_login_preauthorization_at, sign_preauthorized_login_at};
use sigla_key_vault::{
    account_creation_summary, generate_silent_key, issue_login_preauthorization, BatchStep, IntentKind, KeyVaultError,
    LoginEnvironment, PolicyRejection, RiskTier, StepSignature, LOGIN_PREAUTHORIZATION_TTL_MS,
};

/// 样本 `testnet-canonical` 的判定时刻 2026-10-22T08:01:00.000Z。
const NOW_MS: u64 = 1_792_656_060_000;

fn login_vectors() -> Value {
    serde_json::from_str(include_str!("../../../../../../docs/api/user-foundation/siwe-login-vectors.json")).unwrap()
}

struct Fixture {
    /// anvil0（规范原文绑定的地址）。
    signer: String,
    signer_blob: Vec<u8>,
    /// anvil1：别的账户。
    other: String,
    other_blob: Vec<u8>,
    message: String,
    request_id: String,
    expected_signature: Vec<u8>,
}

fn fixture() -> Fixture {
    let vectors = login_vectors();
    let case = vectors["vectors"].as_array().unwrap().iter().find(|case| case["name"] == "testnet-canonical").unwrap();
    Fixture {
        signer: vectors["signerAddresses"]["anvil0"].as_str().unwrap().to_owned(),
        signer_blob: master_blob(vectors["testKeys"]["anvil0"].as_str().unwrap()),
        other: vectors["signerAddresses"]["anvil1"].as_str().unwrap().to_owned(),
        other_blob: master_blob(vectors["testKeys"]["anvil1"].as_str().unwrap()),
        message: case["message"].as_str().unwrap().to_owned(),
        request_id: case["challengeId"].as_str().unwrap().to_owned(),
        expected_signature: common::decode_hex(case["signature"].as_str().unwrap()),
    }
}

impl Fixture {
    fn login(&self) -> Vec<BatchStep> {
        vec![BatchStep::SiweLogin {
            message: self.message.clone(),
            request_id: self.request_id.clone(),
            environment: LoginEnvironment::Testnet,
        }]
    }
}

fn signature_of(result: Vec<StepSignature>) -> Vec<u8> {
    match result.as_slice() {
        [StepSignature::PersonalMessage { signature }] => signature.clone(),
        other => panic!("unexpected signatures {other:?}"),
    }
}

/// 失败那次之后，拿完全正确的输入重来也必须拒（预授权已作废）。
fn assert_voided(f: &Fixture, preauthorization: std::sync::Arc<sigla_key_vault::LoginPreauthorization>) {
    let retry = sign_preauthorized_login_at(preauthorization, f.login(), f.signer_blob.clone(), NOW_MS + 1);
    assert!(matches!(retry, Err(KeyVaultError::BatchConsumed)), "预授权未作废：{retry:?}");
}

#[test]
fn signs_the_canonical_login_once_within_the_window() {
    let f = fixture();
    let preauthorization = issue_login_preauthorization_at(f.signer.clone(), NOW_MS).unwrap();
    assert_eq!(preauthorization.signer_address(), f.signer);
    let signed =
        sign_preauthorized_login_at(preauthorization, f.login(), f.signer_blob.clone(), NOW_MS + 59_000).unwrap();
    // 与确认面路径签出的逐字节相同（RFC 6979 确定性，同一份规范原文）
    assert_eq!(signature_of(signed), f.expected_signature);
}

#[test]
fn second_use_is_rejected() {
    let f = fixture();
    let preauthorization = issue_login_preauthorization_at(f.signer.clone(), NOW_MS).unwrap();
    sign_preauthorized_login_at(preauthorization.clone(), f.login(), f.signer_blob.clone(), NOW_MS).unwrap();
    assert_voided(&f, preauthorization);
}

#[test]
fn expired_preauthorization_is_rejected_and_voided() {
    let f = fixture();
    let preauthorization = issue_login_preauthorization_at(f.signer.clone(), NOW_MS).unwrap();
    let late = sign_preauthorized_login_at(
        preauthorization.clone(),
        f.login(),
        f.signer_blob.clone(),
        NOW_MS + LOGIN_PREAUTHORIZATION_TTL_MS + 1,
    );
    assert!(matches!(late, Err(KeyVaultError::BatchExpired)), "{late:?}");
    assert_voided(&f, preauthorization);
}

#[test]
fn clock_running_backwards_is_rejected() {
    let f = fixture();
    let preauthorization = issue_login_preauthorization_at(f.signer.clone(), NOW_MS).unwrap();
    let early = sign_preauthorized_login_at(preauthorization.clone(), f.login(), f.signer_blob.clone(), NOW_MS - 1);
    assert!(matches!(early, Err(KeyVaultError::BatchExpired)), "{early:?}");
    assert_voided(&f, preauthorization);
}

#[test]
fn ttl_is_sixty_seconds() {
    assert_eq!(LOGIN_PREAUTHORIZATION_TTL_MS, 60_000);
    assert_eq!(sigla_key_vault::login_preauthorization_ttl_ms(), LOGIN_PREAUTHORIZATION_TTL_MS);
}

#[test]
fn key_of_another_address_is_rejected_and_voided() {
    let f = fixture();
    // 预授权给 anvil0、原文也是 anvil0，签名 key 却是 anvil1
    let preauthorization = issue_login_preauthorization_at(f.signer.clone(), NOW_MS).unwrap();
    let wrong_key = sign_preauthorized_login_at(preauthorization.clone(), f.login(), f.other_blob.clone(), NOW_MS);
    assert!(matches!(wrong_key, Err(KeyVaultError::SignerMismatch)), "{wrong_key:?}");
    assert_voided(&f, preauthorization);
}

#[test]
fn preauthorization_for_another_address_is_rejected_and_voided() {
    let f = fixture();
    // 预授权给 anvil1（刚建的号），拿去签 anvil0（老账户）的登录原文 + anvil0 的 key
    let preauthorization = issue_login_preauthorization_at(f.other.clone(), NOW_MS).unwrap();
    let other_account = sign_preauthorized_login_at(preauthorization.clone(), f.login(), f.signer_blob.clone(), NOW_MS);
    assert!(
        matches!(other_account, Err(KeyVaultError::PolicyRejected { reason: PolicyRejection::LoginNotAllowed })),
        "{other_account:?}"
    );
    let retry = sign_preauthorized_login_at(preauthorization, f.login(), f.other_blob.clone(), NOW_MS);
    assert!(matches!(retry, Err(KeyVaultError::BatchConsumed)), "{retry:?}");
}

#[test]
fn silent_key_is_rejected() {
    let f = fixture();
    let preauthorization = issue_login_preauthorization_at(f.signer.clone(), NOW_MS).unwrap();
    let silent = generate_silent_key();
    let result = sign_preauthorized_login_at(preauthorization.clone(), f.login(), silent.key_blob.clone(), NOW_MS);
    assert!(matches!(result, Err(KeyVaultError::SignerMismatch)), "{result:?}");
    assert_voided(&f, preauthorization);
}

#[test]
fn non_sign_in_steps_are_rejected_and_voided() {
    let f = fixture();
    let typed_data = common::typed_data_case("hl-sdk-approve-builder-fee-testnet");
    let cases: Vec<(&str, Vec<BatchStep>)> = vec![
        ("empty", vec![]),
        ("typed data only", vec![BatchStep::TypedData { typed_data_json: typed_data["typedData"].to_string() }]),
        (
            "login + builder fee",
            [f.login(), vec![BatchStep::TypedData { typed_data_json: typed_data["typedData"].to_string() }]].concat(),
        ),
        ("two logins", [f.login(), f.login()].concat()),
    ];
    for (name, steps) in cases {
        let preauthorization = issue_login_preauthorization_at(f.signer.clone(), NOW_MS).unwrap();
        let result = sign_preauthorized_login_at(preauthorization.clone(), steps, f.signer_blob.clone(), NOW_MS);
        assert!(matches!(result, Err(KeyVaultError::InvalidBatch { .. })), "{name}: {result:?}");
        assert_voided(&f, preauthorization);
    }
}

#[test]
fn non_canonical_message_is_rejected_and_voided() {
    let f = fixture();
    let tampered: Vec<(&str, BatchStep)> = vec![
        (
            "trailing newline",
            BatchStep::SiweLogin {
                message: format!("{}\n", f.message),
                request_id: f.request_id.clone(),
                environment: LoginEnvironment::Testnet,
            },
        ),
        (
            "other purpose",
            BatchStep::SiweLogin {
                message: f.message.replace("/api/user/v1/auth/session", "/api/notifications/v1"),
                request_id: f.request_id.clone(),
                environment: LoginEnvironment::Testnet,
            },
        ),
        (
            "request id mismatch",
            BatchStep::SiweLogin {
                message: f.message.clone(),
                request_id: "00000000-0000-4000-8000-000000000000".to_owned(),
                environment: LoginEnvironment::Testnet,
            },
        ),
        (
            "mainnet (not open)",
            BatchStep::SiweLogin {
                message: f.message.clone(),
                request_id: f.request_id.clone(),
                environment: LoginEnvironment::Mainnet,
            },
        ),
    ];
    for (name, step) in tampered {
        let preauthorization = issue_login_preauthorization_at(f.signer.clone(), NOW_MS).unwrap();
        let result = sign_preauthorized_login_at(preauthorization.clone(), vec![step], f.signer_blob.clone(), NOW_MS);
        assert!(
            matches!(result, Err(KeyVaultError::PolicyRejected { reason: PolicyRejection::LoginNotAllowed })),
            "{name}: {result:?}"
        );
        assert_voided(&f, preauthorization);
    }
}

#[test]
fn revoked_preauthorization_cannot_sign() {
    let f = fixture();
    let preauthorization = issue_login_preauthorization_at(f.signer.clone(), NOW_MS).unwrap();
    preauthorization.revoke();
    assert_voided(&f, preauthorization);
}

#[test]
fn issuing_requires_a_well_formed_address() {
    assert!(matches!(issue_login_preauthorization("0x1234".to_owned()), Err(KeyVaultError::InvalidBatch { .. })));
    assert!(issue_login_preauthorization(fixture().signer).is_ok());
}

#[test]
fn account_creation_intent_is_low_risk_sign_in() {
    let summary = account_creation_summary();
    assert_eq!(summary.intent, IntentKind::CreateAccountAndSignIn);
    assert_eq!(summary.risk, RiskTier::Low);
    assert!(summary.amount.is_none() && summary.destination.is_none() && summary.from.is_none());
}
