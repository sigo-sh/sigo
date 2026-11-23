#![allow(clippy::unwrap_used)]
//! Sigla 用户登录 SIWE 受限签名（SIGLA-1630）↔ 服务端共享正反向样本对拍。
//!
//! 样本唯一源：`docs/api/user-foundation/siwe-login-vectors.json`（服务端 `contexts/users` 的 `siweLoginVectors.test.ts`
//! 对拍同一份）。原生侧的判定口径：签名者 = 样本 `walletAddress` 的 master key、待兑换挑战 ID = `challengeId`、
//! 构建环境 = `env`、时钟 = `now`（时钟容忍度取 0，与服务端同口径）。
//! - `accept`：原生放行，且用同一把 key 签出的签名与样本签名逐字节相等（RFC 6979 确定性）；
//! - `reject`：原生拒签——唯独 `signature` 拒因（原文合法、只是样本签名来自另一把 key）原生放行，
//!   但签出的签名 ≠ 样本签名，服务端据此拒绝。

mod common;

use alloy_primitives::{eip191_hash_message, Signature};
use common::{decode_hex, master_blob, typed_data_case};
use serde_json::Value;
use sigla_key_vault::testing::{
    login_trusted_config, prepare_batch_at, prepare_batch_strict_clock_at, sign_batch_at, LOGIN_CHALLENGE_TTL_MS,
    LOGIN_CLOCK_SKEW_MS, LOGIN_STATEMENT,
};
use sigla_key_vault::{
    generate_silent_key, key_info, BatchStep, KeyRole, KeyVaultError, LoginEnvironment, PolicyRejection, StepSignature,
};

fn login_vectors() -> Value {
    serde_json::from_str(include_str!("../../../../../../docs/api/user-foundation/siwe-login-vectors.json")).unwrap()
}

fn environment(name: &str) -> LoginEnvironment {
    match name {
        "testnet" => LoginEnvironment::Testnet,
        "mainnet" => LoginEnvironment::Mainnet,
        other => panic!("unknown env {other}"),
    }
}

fn iso_ms(value: &str) -> u64 {
    // 只给样本用：借 chrono 之外最简单的方式——样本时刻都在 2026-10-22，按当日 0 点偏移算
    let day_start = 1_792_627_200_000u64; // 2026-10-22T00:00:00.000Z
    assert!(value.starts_with("2026-10-22T") || value.starts_with("2026-10-21T"), "{value}");
    let (h, m, s, ms) = (&value[11..13], &value[14..16], &value[17..19], &value[20..23]);
    let offset = ((h.parse::<u64>().unwrap() * 60 + m.parse::<u64>().unwrap()) * 60 + s.parse::<u64>().unwrap()) * 1000
        + ms.parse::<u64>().unwrap();
    if value.starts_with("2026-10-21T") {
        day_start - 86_400_000 + offset
    } else {
        day_start + offset
    }
}

fn login_step(message: &str, request_id: &str, env: LoginEnvironment) -> BatchStep {
    BatchStep::SiweLogin { message: message.to_owned(), request_id: request_id.to_owned(), environment: env }
}

fn signer_key(vectors: &Value, name: &str) -> Vec<u8> {
    master_blob(vectors["testKeys"][name].as_str().unwrap())
}

/// 原生对一条样本的判定：放行 ⇒ 签出的 65 B 签名；拒 ⇒ 拒因。
fn judge(vectors: &Value, case: &Value) -> Result<Vec<u8>, KeyVaultError> {
    // 签名者 = 服务端挑战绑定的地址（样本里恒为 anvil0）
    let wallet = case["walletAddress"].as_str().unwrap();
    let key_name = ["anvil0", "anvil1"]
        .into_iter()
        .find(|name| vectors["signerAddresses"][name].as_str().unwrap().eq_ignore_ascii_case(wallet))
        .unwrap();
    let blob = signer_key(vectors, key_name);
    let info = key_info(blob.clone()).unwrap();
    let now = iso_ms(case["now"].as_str().unwrap());
    let step = login_step(
        case["message"].as_str().unwrap(),
        case["challengeId"].as_str().unwrap(),
        environment(case["env"].as_str().unwrap()),
    );
    let prepared = prepare_batch_strict_clock_at(info.address, info.role, vec![step], now)?;
    let signatures = sign_batch_at(prepared, blob, now)?;
    match signatures.as_slice() {
        [StepSignature::PersonalMessage { signature }] => Ok(signature.clone()),
        other => panic!("unexpected signatures {other:?}"),
    }
}

#[test]
fn trusted_configs_match_the_shared_vector_file() {
    let vectors = login_vectors();
    for (name, env) in [("testnet", LoginEnvironment::Testnet), ("mainnet", LoginEnvironment::Mainnet)] {
        let expected = &vectors["trustedConfigs"][name];
        let (domain, uri, chain_id, open) = login_trusted_config(env);
        assert_eq!(domain, expected["domain"].as_str().unwrap(), "{name}.domain");
        assert_eq!(uri, expected["uri"].as_str().unwrap(), "{name}.uri");
        assert_eq!(chain_id, expected["chainId"].as_u64().unwrap(), "{name}.chainId");
        assert_eq!(open, expected["open"].as_bool().unwrap(), "{name}.open");
        assert_eq!(LOGIN_STATEMENT, expected["statement"].as_str().unwrap(), "{name}.statement");
        assert_eq!(expected["version"].as_str().unwrap(), "1");
        assert_eq!(LOGIN_CHALLENGE_TTL_MS, expected["challengeTtlMs"].as_u64().unwrap(), "{name}.ttl");
        assert_eq!(format!("https://{domain}"), expected["origin"].as_str().unwrap(), "{name}.origin");
    }
}

#[test]
fn native_judgement_matches_every_shared_vector() {
    let vectors = login_vectors();
    let cases = vectors["vectors"].as_array().unwrap();
    assert!(cases.len() >= 23, "样本被删减：{}", cases.len());
    for case in cases {
        let name = case["name"].as_str().unwrap();
        let expected_signature = decode_hex(case["signature"].as_str().unwrap());
        let result = judge(&vectors, case);
        let closed = case["env"] == "mainnet" && !vectors["trustedConfigs"]["mainnet"]["open"].as_bool().unwrap();
        match (case["expect"].as_str().unwrap(), case["reason"].as_str()) {
            // 入口未开放的环境：服务端样本仍判 accept（契约本身合法），原生按 `open: false` 整体拒签
            ("accept", _) if closed => assert!(
                matches!(result, Err(KeyVaultError::PolicyRejected { reason: PolicyRejection::LoginNotAllowed })),
                "{name}: closed environment must be rejected, got {result:?}"
            ),
            ("accept", _) => assert_eq!(result.unwrap(), expected_signature, "{name}: signature != shared vector"),
            ("reject", Some("signature")) => {
                assert_ne!(result.unwrap(), expected_signature, "{name}: foreign signature reproduced")
            }
            ("reject", reason) => assert!(
                matches!(result, Err(KeyVaultError::PolicyRejected { .. })),
                "{name} ({reason:?}): native signed a rejected vector: {result:?}"
            ),
            (other, _) => panic!("{name}: unknown expect {other}"),
        }
    }
}

#[test]
fn time_rejections_are_reported_as_expired() {
    let vectors = login_vectors();
    for name in ["expired", "not-yet-valid", "ttl-longer-than-5-minutes", "issued-at-mismatch"] {
        let case = vectors["vectors"].as_array().unwrap().iter().find(|case| case["name"] == name).unwrap();
        assert!(
            matches!(
                judge(&vectors, case),
                Err(KeyVaultError::PolicyRejected { reason: PolicyRejection::LoginExpired })
            ),
            "{name}"
        );
    }
}

fn canonical_case(vectors: &Value) -> &Value {
    vectors["vectors"].as_array().unwrap().iter().find(|case| case["name"] == "testnet-canonical").unwrap()
}

#[test]
fn production_clock_tolerates_a_device_clock_behind_the_server_only() {
    let vectors = login_vectors();
    let case = canonical_case(&vectors);
    let blob = signer_key(&vectors, "anvil0");
    let info = key_info(blob.clone()).unwrap();
    let issued = iso_ms("2026-10-22T08:00:00.000Z");
    let expires = issued + LOGIN_CHALLENGE_TTL_MS;
    let step = || {
        login_step(case["message"].as_str().unwrap(), case["challengeId"].as_str().unwrap(), LoginEnvironment::Testnet)
    };
    let prepare = |now| prepare_batch_at(info.address.clone(), info.role, vec![step()], now, [0; 32]);
    // 设备时钟落后服务端 ≤ 容忍度：放行；再早 1 ms：拒
    assert!(prepare(issued - LOGIN_CLOCK_SKEW_MS).is_ok());
    assert!(matches!(
        prepare(issued - LOGIN_CLOCK_SKEW_MS - 1),
        Err(KeyVaultError::PolicyRejected { reason: PolicyRejection::LoginExpired })
    ));
    // 到期一侧不放宽
    assert!(matches!(prepare(expires), Err(KeyVaultError::PolicyRejected { reason: PolicyRejection::LoginExpired })));
}

#[test]
fn signs_the_eip191_digest_of_the_exact_message_with_the_master_key() {
    let vectors = login_vectors();
    let case = canonical_case(&vectors);
    let message = case["message"].as_str().unwrap();
    let signature = judge(&vectors, case).unwrap();
    let recovered = Signature::try_from(signature.as_slice())
        .unwrap()
        .recover_address_from_prehash(&eip191_hash_message(message))
        .unwrap();
    assert!(recovered.to_string().eq_ignore_ascii_case(case["walletAddress"].as_str().unwrap()));

    // 确认面 preview：全部可变内容逐项展示
    let blob = signer_key(&vectors, "anvil0");
    let info = key_info(blob).unwrap();
    let now = iso_ms(case["now"].as_str().unwrap());
    let step = login_step(message, case["challengeId"].as_str().unwrap(), LoginEnvironment::Testnet);
    let prepared = prepare_batch_strict_clock_at(info.address, info.role, vec![step], now).unwrap();
    let steps = prepared.steps();
    let preview = &steps[0].preview;
    assert_eq!(preview.action, "siglaLogin");
    assert_eq!(steps[0].digest, eip191_hash_message(message).to_string());
    let fields: Vec<(&str, &str)> =
        preview.fields.iter().map(|field| (field.name.as_str(), field.value.as_str())).collect();
    assert_eq!(
        fields,
        vec![
            ("siweDomain", "api.testnet.sigla.pro"),
            ("siweAddress", "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266"),
            ("siweStatement", LOGIN_STATEMENT),
            ("siweUri", "https://api.testnet.sigla.pro/api/user/v1/auth/session"),
            ("siweVersion", "1"),
            ("chainId", "11155111"),
            ("nonce", "4df86a3a06694e51929aa43ad36e51b3"),
            ("siweIssuedAt", "2026-10-22T08:00:00.000Z"),
            ("siweExpirationTime", "2026-10-22T08:05:00.000Z"),
            ("siweRequestId", "6f41ba52-44f2-4d60-9719-83c34a63d84d"),
        ]
    );
}

#[test]
fn agent_keys_wrong_challenge_and_mixed_batches_are_rejected() {
    let vectors = login_vectors();
    let case = canonical_case(&vectors);
    let message = case["message"].as_str().unwrap();
    let request_id = case["challengeId"].as_str().unwrap();
    let now = iso_ms(case["now"].as_str().unwrap());
    let master = key_info(signer_key(&vectors, "anvil0")).unwrap();

    // 静默档（交易 agent）key：即使地址对得上也跨档拒
    let silent = common::silent_blob(vectors["testKeys"]["anvil0"].as_str().unwrap());
    let silent_info = key_info(silent).unwrap();
    assert_eq!(silent_info.role, KeyRole::Silent);
    let rejected = prepare_batch_strict_clock_at(
        silent_info.address,
        silent_info.role,
        vec![login_step(message, request_id, LoginEnvironment::Testnet)],
        now,
    );
    assert!(matches!(rejected, Err(KeyVaultError::PolicyRejected { reason: PolicyRejection::CrossTier })));
    let random_agent = key_info(generate_silent_key().key_blob).unwrap();
    assert!(prepare_batch_strict_clock_at(
        random_agent.address,
        random_agent.role,
        vec![login_step(message, request_id, LoginEnvironment::Testnet)],
        now,
    )
    .is_err());

    // 待兑换的挑战 ID 与原文 Request ID 不符：拒
    let other_challenge = "00000000-0000-4000-8000-000000000000";
    assert!(matches!(
        prepare_batch_strict_clock_at(
            master.address.clone(),
            master.role,
            vec![login_step(message, other_challenge, LoginEnvironment::Testnet)],
            now
        ),
        Err(KeyVaultError::PolicyRejected { reason: PolicyRejection::LoginNotAllowed })
    ));

    // 构建环境与原文环境不符（mainnet 包签 testnet 原文）：拒
    assert!(prepare_batch_strict_clock_at(
        master.address.clone(),
        master.role,
        vec![login_step(message, request_id, LoginEnvironment::Mainnet)],
        now
    )
    .is_err());

    // 登录步骤必须独占一批
    let typed = typed_data_case("hl-approve-builder-fee-mainnet");
    let mixed = vec![
        login_step(message, request_id, LoginEnvironment::Testnet),
        BatchStep::TypedData { typed_data_json: typed["typedData"].to_string() },
    ];
    assert!(matches!(
        prepare_batch_strict_clock_at(master.address, master.role, mixed, now),
        Err(KeyVaultError::InvalidBatch { .. })
    ));
}

#[test]
fn a_login_left_on_the_confirmation_until_the_challenge_expires_is_not_signed() {
    let vectors = login_vectors();
    let case = canonical_case(&vectors);
    let blob = signer_key(&vectors, "anvil0");
    let info = key_info(blob.clone()).unwrap();
    let issued = iso_ms("2026-10-22T08:00:00.000Z");
    let step =
        login_step(case["message"].as_str().unwrap(), case["challengeId"].as_str().unwrap(), LoginEnvironment::Testnet);
    let prepared = prepare_batch_strict_clock_at(info.address, info.role, vec![step], issued + 1000).unwrap();
    // 批句柄自身 TTL 未到，但挑战已到期：不签出注定被服务端拒的签名
    let expired = sign_batch_at(prepared.clone(), blob.clone(), issued + LOGIN_CHALLENGE_TTL_MS);
    assert!(matches!(expired, Err(KeyVaultError::PolicyRejected { reason: PolicyRejection::LoginExpired })));
    // 一次确认只换一次签名：失败的尝试同样作废句柄
    assert!(matches!(sign_batch_at(prepared, blob, issued + 2000), Err(KeyVaultError::BatchConsumed)));
}
