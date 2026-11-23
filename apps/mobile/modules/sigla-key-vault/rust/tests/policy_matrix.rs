#![allow(clippy::unwrap_used)]
//! 签名策略三档放行 / 拒签矩阵。每格同时走 `preview_*`（地址 + 角色，不碰私钥）与 `sign_*`（blob），两条路判定必须一致。
//! typed data 按向量时钟（`clockMs`）评估；生产入口读系统时钟另有专测（`production_entry_points_use_the_system_clock`）。

mod common;

use alloy_primitives::{address, Address, U256};
use alloy_sol_types::{sol, SolCall};
use common::{
    clock_ms, intent_case, master_blob, request_from, request_of, silent_blob, tx_case, typed_data_case, vectors,
};
use serde_json::{json, Value};
use sigla_key_vault::testing::{
    preview_evm_transaction, preview_typed_data, preview_typed_data_at, sign_evm_transaction, sign_typed_data_at,
};
use sigla_key_vault::{
    generate_silent_key, key_info, sign_typed_data, EvmTransactionRequest, KeyRole, KeyVaultError, PolicyRejection,
    PreviewNote, SigningTier,
};
use std::time::{SystemTime, UNIX_EPOCH};

sol! {
    function transfer(address to, uint256 amount) returns (bool);
    function transferFrom(address from, address to, uint256 amount) returns (bool);
    function approve(address spender, uint256 amount) returns (bool);
}

type Expected = Result<SigningTier, PolicyRejection>;
type Mutation = (&'static str, fn(&mut Value));

fn outcome<T>(result: Result<T, KeyVaultError>) -> Result<T, PolicyRejection> {
    result.map_err(|error| match error {
        KeyVaultError::PolicyRejected { reason } => reason,
        other => panic!("unexpected error {other:?}"),
    })
}

/// 同一份 typed data 分别以「预览」与「签名」两条入口评估，结论必须相同且等于预期。
fn check_typed(label: &str, blob: Vec<u8>, typed_data: &Value, expected: Expected) {
    let info = key_info(blob.clone()).unwrap();
    let json = typed_data.to_string();
    let previewed = outcome(preview_typed_data_at(info.address, info.role, json.clone(), clock_ms())).map(|p| p.tier);
    let signed = outcome(sign_typed_data_at(blob, json, clock_ms())).map(|_| ());
    assert_eq!(previewed, expected, "{label}: preview");
    assert_eq!(signed, expected.map(|_| ()), "{label}: sign");
}

fn check_tx(label: &str, blob: Vec<u8>, request: EvmTransactionRequest, expected: Expected) {
    let info = key_info(blob.clone()).unwrap();
    let previewed = outcome(preview_evm_transaction(info.address, info.role, request.clone())).map(|p| p.tier);
    let signed = outcome(sign_evm_transaction(blob, request)).map(|_| ());
    assert_eq!(previewed, expected, "{label}: preview");
    assert_eq!(signed, expected.map(|_| ()), "{label}: sign");
}

fn typed(name: &str) -> (String, Value) {
    let case = typed_data_case(name);
    (case["privateKey"].as_str().unwrap().to_owned(), case["typedData"].clone())
}

fn tx(name: &str) -> (Vec<u8>, EvmTransactionRequest) {
    let case = tx_case(name);
    (master_blob(case["privateKey"].as_str().unwrap()), request_of(&case))
}

const RANDOM: Address = address!("0x00000000000000000000000000000000deadbeef");

// ───────────── 确认档（master × HL user-signed / EIP-3009） ─────────────

/// Sigla 现有全部合法调用形态：手写向量 + HL SDK 按各 executor 调用形态现场签出的 `hl-sdk-*`（gen-viem-vectors.mjs）。
#[test]
fn confirmed_tier_allows_every_sigla_call_shape() {
    let vectors = vectors();
    let confirmed: Vec<&Value> =
        vectors["typedData"].as_array().unwrap().iter().filter(|case| case["tier"] == "confirmed").collect();
    let sdk = confirmed.iter().filter(|case| case["name"].as_str().unwrap().starts_with("hl-sdk-")).count();
    assert!(sdk >= 15, "SDK 调用形态向量 ≥ 15 条，实际 {sdk}");
    for case in confirmed {
        let name = case["name"].as_str().unwrap();
        check_typed(
            name,
            master_blob(case["privateKey"].as_str().unwrap()),
            &case["typedData"],
            Ok(SigningTier::Confirmed),
        );
    }
}

#[test]
fn send_asset_to_system_address_is_marked_own_hyperevm() {
    let notes_of = |name: &str| {
        let case = typed_data_case(name);
        let info = key_info(master_blob(case["privateKey"].as_str().unwrap())).unwrap();
        preview_typed_data_at(info.address, info.role, case["typedData"].to_string(), clock_ms()).unwrap().notes
    };
    for name in ["hl-sdk-send-asset-core-to-evm-mainnet", "hl-sdk-send-asset-hype-to-evm-testnet"] {
        assert_eq!(notes_of(name), vec![PreviewNote::OwnHyperEvmDestination], "{name}");
    }
    for name in ["hl-sdk-send-asset-core-send-perp-testnet", "hl-sdk-withdraw3-testnet", "hl-approve-agent-testnet"] {
        assert!(notes_of(name).is_empty(), "{name}");
    }
}

#[test]
fn usd_send_is_no_longer_listed() {
    // UsdSend 与 Withdraw 字段同形：把 Withdraw 向量改名即是一份结构合法的 UsdSend
    let (pk, withdraw) = typed("hl-withdraw-testnet");
    let mut usd_send = withdraw.clone();
    usd_send["types"] = json!({
        "EIP712Domain": withdraw["types"]["EIP712Domain"],
        "HyperliquidTransaction:UsdSend": withdraw["types"]["HyperliquidTransaction:Withdraw"],
    });
    usd_send["primaryType"] = json!("HyperliquidTransaction:UsdSend");
    check_typed("UsdSend", master_blob(&pk), &usd_send, Err(PolicyRejection::UnknownPrimaryType));
}

#[test]
fn confirmed_tier_rejects_unknown_domains() {
    let (pk, base) = typed("hl-approve-agent-testnet");
    let mutations: [Mutation; 5] = [
        ("hl chainId 1", |td| td["domain"]["chainId"] = json!(1)),
        ("foreign dapp name", |td| td["domain"]["name"] = json!("Uniswap")),
        ("hl version 2", |td| td["domain"]["version"] = json!("2")),
        ("nonzero verifyingContract", |td| td["domain"]["verifyingContract"] = json!(RANDOM.to_string())),
        ("salt present", |td| {
            td["domain"]["salt"] = json!(format!("0x{}", "11".repeat(32)));
            td["types"]["EIP712Domain"].as_array_mut().unwrap().push(json!({"name": "salt", "type": "bytes32"}));
        }),
    ];
    for (label, mutate) in mutations {
        let mut td = base.clone();
        mutate(&mut td);
        check_typed(label, master_blob(&pk), &td, Err(PolicyRejection::UnknownDomain));
    }
}

#[test]
fn confirmed_tier_rejects_unlisted_primary_types_and_altered_schemas() {
    let (pk, base) = typed("hl-approve-agent-testnet");

    // ConvertToMultiSigUser = 交出账户控制权，刻意不在放行清单
    let mut multisig = base.clone();
    multisig["types"] = json!({
        "EIP712Domain": base["types"]["EIP712Domain"],
        "HyperliquidTransaction:ConvertToMultiSigUser": [
            {"name": "hyperliquidChain", "type": "string"},
            {"name": "signers", "type": "string"},
            {"name": "nonce", "type": "uint64"}
        ]
    });
    multisig["primaryType"] = json!("HyperliquidTransaction:ConvertToMultiSigUser");
    multisig["message"] = json!({"hyperliquidChain": "Testnet", "signers": "{}", "nonce": 1});
    check_typed("ConvertToMultiSigUser", master_blob(&pk), &multisig, Err(PolicyRejection::UnknownPrimaryType));

    let mut extra_field = base.clone();
    extra_field["types"]["HyperliquidTransaction:ApproveAgent"]
        .as_array_mut()
        .unwrap()
        .push(json!({"name": "validUntil", "type": "uint64"}));
    extra_field["message"]["validUntil"] = json!(1);
    check_typed("extra field", master_blob(&pk), &extra_field, Err(PolicyRejection::TypeMismatch));

    let mut widened = base.clone();
    widened["types"]["HyperliquidTransaction:ApproveAgent"][3]["type"] = json!("uint256");
    check_typed("uint64 → uint256", master_blob(&pk), &widened, Err(PolicyRejection::TypeMismatch));
}

#[test]
fn confirmed_tier_rejects_out_of_policy_field_values() {
    let (pk, mut cross_network) = typed("hl-approve-agent-testnet");
    cross_network["message"]["hyperliquidChain"] = json!("Mainnet");
    check_typed(
        "Mainnet action under testnet chainId",
        master_blob(&pk),
        &cross_network,
        Err(PolicyRejection::FieldNotAllowed),
    );
}

/// EIP-3009 授权与 CCTP burn 交易只能经 CCTP 入金意图在原生侧生成（SIGLA-1500）：单条入口递入一律拒，
/// 哪怕内容与原生自己组装出来的逐字节相同。批签入口的同类断言见 `tests/batch.rs`。
#[test]
fn cctp_authorization_and_burn_are_reserved_for_the_intent() {
    for name in ["cctp-deposit-intent-arbitrum-sepolia", "cctp-deposit-intent-arbitrum-one"] {
        let case = intent_case(name);
        let blob = master_blob(case["privateKey"].as_str().unwrap());
        let authorization = case["authorization"]["typedData"].clone();
        check_typed(
            &format!("{name} · authorization"),
            blob.clone(),
            &authorization,
            Err(PolicyRejection::ReservedForIntent),
        );

        // 任何 `USD Coin` domain（换版本 / 换合约 / 换链）都不再是「未知 domain」而是保留给意图
        let mutations: [Mutation; 3] = [
            ("version 1", |td| td["domain"]["version"] = json!("1")),
            ("unknown token", |td| td["domain"]["verifyingContract"] = json!(RANDOM.to_string())),
            ("chainId 1", |td| td["domain"]["chainId"] = json!(1)),
        ];
        for (label, mutate) in mutations {
            let mut td = authorization.clone();
            mutate(&mut td);
            check_typed(&format!("{name} · {label}"), blob.clone(), &td, Err(PolicyRejection::ReservedForIntent));
        }

        let burn = request_from(&case["transactionRequest"]);
        check_tx(&format!("{name} · burn tx"), blob, burn, Err(PolicyRejection::ReservedForIntent));
    }
}

// ───────────── 确认档字段级约束（SIGLA-1492 字段约束表） ─────────────

type FieldMutation<'a> = (&'a str, &'a dyn Fn(&mut Value));

/// 对一份基准向量逐条施加改动，全部应以 `reason` 拒签。
fn reject_all(base_name: &str, reason: PolicyRejection, mutations: &[FieldMutation<'_>]) {
    let (pk, base) = typed(base_name);
    for (label, mutate) in mutations {
        let mut td = base.clone();
        mutate(&mut td);
        check_typed(&format!("{base_name} · {label}"), master_blob(&pk), &td, Err(reason));
    }
}

fn set(field: &'static str, value: Value) -> impl Fn(&mut Value) {
    move |td: &mut Value| td["message"][field] = value.clone()
}

#[test]
fn builder_fee_is_pinned_to_sigla_builder_and_rate() {
    for base in ["hl-sdk-approve-builder-fee-mainnet", "hl-sdk-approve-builder-fee-testnet"] {
        reject_all(
            base,
            PolicyRejection::BuilderNotAllowed,
            &[
                ("foreign builder", &set("builder", json!(RANDOM.to_string()))),
                ("zero builder", &set("builder", json!(Address::ZERO.to_string()))),
                ("maxFeeRate 0.1%", &set("maxFeeRate", json!("0.1%"))),
                ("maxFeeRate 0 (revoke)", &set("maxFeeRate", json!("0"))),
                ("maxFeeRate 0.050%", &set("maxFeeRate", json!("0.050%"))),
                ("maxFeeRate 0.05 (no %)", &set("maxFeeRate", json!("0.05"))),
                ("maxFeeRate 0.01%", &set("maxFeeRate", json!("0.01%"))),
                ("maxFeeRate padded", &set("maxFeeRate", json!(" 0.05%"))),
            ],
        );
    }
}

/// 对拍：Rust 放行的 builder 地址与费率 = shared-kernel `BUILDER_CONFIG`（直接读 TS 源文件，不手抄）。
/// 放行这组值 + 上一条拒掉其余一切 ⇒ 两边逐字一致。
#[test]
fn builder_pin_matches_shared_kernel_builder_config() {
    let source = include_str!("../../../../../../packages/shared-kernel/src/network/NetworkConfig.ts");
    let block = source.split("export const BUILDER_CONFIG = {").nth(1).unwrap().split('}').next().unwrap();
    let quoted = |key: &str| {
        let line = block.lines().find(|line| line.trim_start().starts_with(&format!("{key}:"))).unwrap();
        line.split('"').nth(1).unwrap().to_owned()
    };
    let (address, max_fee_rate) = (quoted("address"), quoted("maxFeeRate"));
    assert!(address.starts_with("0x") && address.len() == 42, "BUILDER_CONFIG.address = {address}");
    assert!(max_fee_rate.ends_with('%'), "BUILDER_CONFIG.maxFeeRate = {max_fee_rate}");

    for base in ["hl-sdk-approve-builder-fee-mainnet", "hl-sdk-approve-builder-fee-testnet"] {
        let (pk, mut td) = typed(base);
        td["message"]["builder"] = json!(address);
        td["message"]["maxFeeRate"] = json!(max_fee_rate);
        check_typed(&format!("{base} · BUILDER_CONFIG"), master_blob(&pk), &td, Ok(SigningTier::Confirmed));
    }
}

const DAY_MS: u64 = 24 * 60 * 60 * 1000;

/// 对拍：Rust 钉死的 agentName 前缀与 180 天有效期 = account context 实际取名的那两个常量（读 TS 源文件，不手抄）。
/// JS 改名或改有效期而 Rust 没跟，下一条用例里的放行边界就会与 JS 取名脱节——这里先红。
#[test]
fn agent_name_pin_matches_account_context() {
    let source = include_str!("../../../../../../contexts/account/src/domain/agentAuthorization.ts");
    let declaration = |name: &str| {
        source.lines().find(|line| line.starts_with(&format!("export const {name} = "))).unwrap().to_owned()
    };
    assert_eq!(declaration("MOBILE_AGENT_NAME"), r#"export const MOBILE_AGENT_NAME = "sigla-mobile";"#);
    assert_eq!(
        declaration("AGENT_AUTHORIZATION_DURATION_MS"),
        "export const AGENT_AUTHORIZATION_DURATION_MS = 180 * DAY_MS;"
    );
    assert!(source.contains("const DAY_MS = 24 * 60 * 60 * 1000;"));
    // SIGLA-1394 起有效期是参数 `validityMs`，默认值才是 180 天常量；取名仍是 `<name> valid_until <授权时刻 + 有效期>`
    assert!(source.contains("validityMs: number = AGENT_AUTHORIZATION_DURATION_MS,"));
    assert!(source.contains("return `${name} valid_until ${authorizedAt + validityMs}`;"));
}
const TEN_MIN_MS: u64 = 10 * 60 * 1000;

fn agent_name(valid_until: u64) -> Value {
    json!(format!("sigla-mobile valid_until {valid_until}"))
}

#[test]
fn approve_agent_name_is_pinned_to_sigla_mobile_with_180_day_expiry() {
    let expected = clock_ms() + 180 * DAY_MS;
    // 边界：恰好 ± 10 min 放行
    let (pk, base) = typed("hl-sdk-approve-agent-testnet");
    for valid_until in [expected - TEN_MIN_MS, expected, expected + TEN_MIN_MS] {
        let mut td = base.clone();
        td["message"]["agentName"] = agent_name(valid_until);
        check_typed(&format!("agent valid_until {valid_until}"), master_blob(&pk), &td, Ok(SigningTier::Confirmed));
    }
    reject_all(
        "hl-sdk-approve-agent-testnet",
        PolicyRejection::AgentNotAllowed,
        &[
            ("expiry 10 min + 1 ms late", &set("agentName", agent_name(expected + TEN_MIN_MS + 1))),
            ("expiry 10 min + 1 ms early", &set("agentName", agent_name(expected - TEN_MIN_MS - 1))),
            ("expiry 365 days", &set("agentName", agent_name(clock_ms() + 365 * DAY_MS))),
            ("already expired", &set("agentName", agent_name(clock_ms() - DAY_MS))),
            ("web agent name", &set("agentName", json!(format!("sigla-agent valid_until {expected}")))),
            ("capitalised prefix", &set("agentName", json!(format!("Sigla-mobile valid_until {expected}")))),
            ("no expiry suffix", &set("agentName", json!("sigla-mobile"))),
            ("trailing space", &set("agentName", json!(format!("sigla-mobile valid_until {expected} ")))),
            ("12 digits", &set("agentName", json!("sigla-mobile valid_until 177555200000"))),
            ("14 digits", &set("agentName", json!(format!("sigla-mobile valid_until 0{expected}")))),
            ("signed digits", &set("agentName", json!(format!("sigla-mobile valid_until +{}", expected / 10)))),
            ("double space", &set("agentName", json!(format!("sigla-mobile  valid_until {expected}")))),
        ],
    );
}

fn device_agent_name(name: &str, valid_until: u64) -> Value {
    json!(format!("{name} valid_until {valid_until}"))
}

/// 电脑设备 agent（ADR-0207 §5）：`sigla-<6 位 base32 小写>`，有效期 = 原生时钟 + 30 天 ± 10 min；
/// 同名短效（原生时钟后 ≤ 1 h + 10 min）= 撤销。其余一律 `AgentNotAllowed`。
#[test]
fn approve_agent_whitelists_device_agents_with_30_day_expiry_and_short_lived_removals() {
    let now = clock_ms();
    let session = now + 30 * DAY_MS;
    let removal_limit = now + 60 * 60 * 1000 + TEN_MIN_MS;
    let (pk, base) = typed("hl-sdk-approve-agent-testnet");
    for (label, name) in [
        ("device · 30 d − 10 min", device_agent_name("sigla-abcd23", session - TEN_MIN_MS)),
        ("device · 30 d", device_agent_name("sigla-z7z7z7", session)),
        ("device · 30 d + 10 min", device_agent_name("sigla-abcd23", session + TEN_MIN_MS)),
        ("removal · now + 1 ms", device_agent_name("sigla-abcd23", now + 1)),
        ("removal · now + 1 min", device_agent_name("sigla-abcd23", now + 60 * 1000)),
        ("removal · now + 1 h + 10 min", device_agent_name("sigla-abcd23", removal_limit)),
    ] {
        let mut td = base.clone();
        td["message"]["agentName"] = name;
        check_typed(label, master_blob(&pk), &td, Ok(SigningTier::Confirmed));
    }
    let name = |value: Value| set("agentName", value);
    reject_all(
        "hl-sdk-approve-agent-testnet",
        PolicyRejection::AgentNotAllowed,
        &[
            ("device · 30 d + 10 min + 1 ms", &name(device_agent_name("sigla-abcd23", session + TEN_MIN_MS + 1))),
            ("device · 30 d − 10 min − 1 ms", &name(device_agent_name("sigla-abcd23", session - TEN_MIN_MS - 1))),
            ("device · 180 d", &name(device_agent_name("sigla-abcd23", now + 180 * DAY_MS))),
            ("removal · 1 h + 10 min + 1 ms", &name(device_agent_name("sigla-abcd23", removal_limit + 1))),
            ("removal · expires now", &name(device_agent_name("sigla-abcd23", now))),
            ("removal · already expired", &name(device_agent_name("sigla-abcd23", now - DAY_MS))),
            ("bare device name (HL default 90 d)", &name(json!("sigla-abcd23"))),
            ("uppercase base32", &name(device_agent_name("sigla-ABCD23", session))),
            ("digit 0 not in base32", &name(device_agent_name("sigla-abcd20", session))),
            ("digit 8 not in base32", &name(device_agent_name("sigla-abcd28", session))),
            ("5 chars", &name(device_agent_name("sigla-abcd2", session))),
            ("7 chars", &name(device_agent_name("sigla-abcd234", session))),
            ("other prefix", &name(device_agent_name("sigla_abcd23", session))),
            ("sigla-mobile · 30 d", &name(device_agent_name("sigla-mobile", session))),
            ("sigla-mobile · short-lived", &name(device_agent_name("sigla-mobile", now + 60 * 1000))),
        ],
    );
}

/// API Wallets 撤销（SIGLA-1394）：`agentAddress` = 零地址 + 任意名字 + 短效后缀 ⇒ 放行（零地址无人能签，不授予交易权限）；
/// 零地址配长效 / 无后缀 / 已过期 / 空名 / 控制字符 / `sigla-bot`（无 attestation）一律拒；非零地址的任意名字仍按白名单拒。
#[test]
fn approve_agent_allows_zero_address_removal_of_any_named_agent() {
    let now = clock_ms();
    let removal_limit = now + 60 * 60 * 1000 + TEN_MIN_MS;
    let zero = json!("0x0000000000000000000000000000000000000000");
    let (pk, base) = typed("hl-sdk-approve-agent-testnet");
    for (label, name) in [
        ("third-party · now + 1 h", device_agent_name("my-script", now + 60 * 60 * 1000)),
        ("sigla-agent · limit", device_agent_name("sigla-agent", removal_limit)),
        ("sigla-mobile · now + 1 min", device_agent_name("sigla-mobile", now + 60 * 1000)),
        ("device name · now + 1 ms", device_agent_name("sigla-abcd23", now + 1)),
        ("unicode name", device_agent_name("交易脚本", now + 60 * 1000)),
    ] {
        let mut td = base.clone();
        td["message"]["agentAddress"] = zero.clone();
        td["message"]["agentName"] = name;
        check_typed(label, master_blob(&pk), &td, Ok(SigningTier::Confirmed));
    }
    // 原生面据 AgentRemoval 换「移除」文案（不按授权外部设备警示）
    let mut removal = base.clone();
    removal["message"]["agentAddress"] = zero.clone();
    removal["message"]["agentName"] = device_agent_name("my-script", now + 60 * 1000);
    let info = key_info(master_blob(&pk)).unwrap();
    let preview = preview_typed_data_at(info.address.clone(), info.role, removal.to_string(), clock_ms()).unwrap();
    assert_eq!(preview.notes, vec![sigla_key_vault::PreviewNote::AgentRemoval], "zero-address removal note");
    let mut grant = base.clone();
    grant["message"]["agentName"] = device_agent_name("sigla-abcd23", now + 60 * 1000);
    let preview = preview_typed_data_at(info.address, info.role, grant.to_string(), clock_ms()).unwrap();
    assert!(preview.notes.is_empty(), "burn-address device removal carries no removal note");
    let zero_with = |name: Value| {
        let zero = zero.clone();
        move |td: &mut Value| {
            td["message"]["agentAddress"] = zero.clone();
            td["message"]["agentName"] = name.clone();
        }
    };
    reject_all(
        "hl-sdk-approve-agent-testnet",
        PolicyRejection::AgentNotAllowed,
        &[
            ("zero · limit + 1 ms", &zero_with(device_agent_name("my-script", removal_limit + 1))),
            ("zero · 180 d", &zero_with(device_agent_name("sigla-mobile", now + 180 * DAY_MS))),
            ("zero · expires now", &zero_with(device_agent_name("my-script", now))),
            ("zero · bare name", &zero_with(json!("my-script"))),
            ("zero · empty name", &zero_with(device_agent_name("", now + 60 * 1000))),
            ("zero · newline in name", &zero_with(device_agent_name("a\nb", now + 60 * 1000))),
            ("zero · RLO in name", &zero_with(device_agent_name("a\u{202E}b", now + 60 * 1000))),
            ("zero · 65 chars", &zero_with(device_agent_name(&"x".repeat(65), now + 60 * 1000))),
            ("zero · sigla-bot without attestation", &zero_with(device_agent_name("sigla-bot", now + 60 * 1000))),
            ("non-zero · third-party short-lived", &set("agentName", device_agent_name("my-script", now + 60 * 1000))),
        ],
    );
}

/// 对拍：设备 agent 名字形状与有效期 = `contexts/users` 实际使用的常量（读 TS 源，不手抄）。
#[test]
fn device_agent_pin_matches_users_context() {
    let session = include_str!("../../../../../../contexts/users/src/domain/device-sessions/deviceSession.ts");
    assert!(session.contains("export const DEVICE_AGENT_NAME_PATTERN = /^sigla-[a-z2-7]{6}$/;"));
    let rules = include_str!("../../../../../../contexts/users/src/domain/userRules.ts");
    assert!(rules.contains("export const COMPUTER_SESSION_TTL_MS = 30 * DAY_MS;"));
    assert!(rules.contains("export const DAY_MS = 86_400_000;"));
}

/// 硬拦截清单每一类（两网合约都拦）+ 格式非法。`signer` 是该向量的签名者地址。
fn blocked_destinations(signer: &str) -> Vec<(String, String)> {
    let mut list: Vec<(String, String)> = [
        ("zero address", "0x0000000000000000000000000000000000000000"),
        ("USDC system address", "0x2000000000000000000000000000000000000000"),
        ("UBTC system address", "0x20000000000000000000000000000000000000c5"),
        ("system address, u64 index", "0x200000000000000000000000ffffffffffffffff"),
        ("HYPE system address", "0x2222222222222222222222222222222222222222"),
        ("mainnet Bridge2", "0x2df1c51e09aecf9cacb7bc98cb1742757f163df7"),
        ("testnet Bridge2", "0x08cfc1b6b2dcf36a1480b99353a354aa8ac56f89"),
        ("mainnet USDC", "0xaf88d065e77c8cc2239327c5edb3a432268e5831"),
        ("testnet legacy USDC", "0x1baabb04529d43a73232b713c0fe471f7c7334d5"),
        ("testnet Circle USDC", "0x75faf114eafb1bdbe2f0316df893fd58ce46aa4d"),
        ("mainnet CCTP extension", "0xa95d9c1f655341597c94393fddc30cf3c08e4fce"),
        ("testnet CCTP extension", "0x8e4e3d0e95c1bec4f3ec7f69aa48473e0ab6eb8d"),
        ("mainnet MessageTransmitterV2", "0x81d40f21f12a8f0e3252bccb954d722d4c464b64"),
        ("testnet MessageTransmitterV2", "0xe737e5cebeeba77efe34d4aa090756590b1ce275"),
        ("mainnet CCTP forwarder", "0xb21d281dedb17ae5b501f6aa8256fe38c4e45757"),
        ("testnet CCTP forwarder", "0x02e39ecb8368b41bf68ff99ff351ac9864e5e2a2"),
        ("mainnet HyperEVM USDC", "0xb88339cb7199b77e23db6e890353e22632ba630f"),
        ("testnet HyperEVM USDC", "0x2b3370ee501b4a559b57d449569354196457d8ab"),
        ("mainnet CoreDepositWallet", "0x6b9e773128f453f5c2c60935ee2de2cbc5390a24"),
        ("testnet CoreDepositWallet", "0x0b80659a4076e9e93c7dbe0f10675a16a3e5c206"),
        ("41 hex digits", "0x3c44cdddb6a900fa2b585dd299e03d12fa4293b"),
        ("43 hex digits", "0x3c44cdddb6a900fa2b585dd299e03d12fa4293bcc"),
        ("missing 0x", "3c44cdddb6a900fa2b585dd299e03d12fa4293bcaa"),
        ("non-hex", "0x3c44cdddb6a900fa2b585dd299e03d12fa4293bz"),
        ("bad EIP-55 checksum", "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293Bc"),
        ("empty", ""),
    ]
    .into_iter()
    .map(|(label, address)| (label.to_owned(), address.to_owned()))
    .collect();
    list.push(("signer (checksummed)".into(), signer.to_owned()));
    list.push(("signer (lowercase)".into(), signer.to_lowercase()));
    list.push(("signer (uppercase)".into(), format!("0x{}", signer[2..].to_uppercase())));
    list
}

#[test]
fn destinations_hit_the_hard_block_list() {
    for (base, field) in [
        ("hl-sdk-withdraw3-testnet", "destination"),
        ("hl-withdraw-testnet", "destination"),
        ("hl-sdk-spot-send-unit-testnet", "destination"),
        ("hl-sdk-send-to-evm-with-data-spot-testnet", "destinationRecipient"),
        ("hl-sdk-send-to-evm-with-data-perp-testnet", "destinationRecipient"),
        ("hl-sdk-send-asset-core-send-perp-testnet", "destination"),
        ("hl-sdk-send-asset-core-send-spot-testnet", "destination"),
    ] {
        let case = typed_data_case(base);
        let (pk, td) = (case["privateKey"].as_str().unwrap(), &case["typedData"]);
        for (label, destination) in blocked_destinations(case["address"].as_str().unwrap()) {
            // system address 在 SendAsset 上走 Core→EVM 分支（要求 spot→spot），见下一条
            if base.contains("send-asset") && (label.contains("system address")) {
                continue;
            }
            let mut mutated = td.clone();
            mutated["message"][field] = json!(destination);
            check_typed(
                &format!("{base} · {label}"),
                master_blob(pk),
                &mutated,
                Err(PolicyRejection::DestinationBlocked),
            );
        }
    }
}

#[test]
fn ordinary_destinations_pass_including_0x20_prefixed_users() {
    for (base, field) in [
        ("hl-sdk-withdraw3-testnet", "destination"),
        ("hl-sdk-send-to-evm-with-data-perp-testnet", "destinationRecipient"),
        ("hl-sdk-send-asset-core-send-perp-testnet", "destination"),
    ] {
        let (pk, base_td) = typed(base);
        // 首字节 0x20 但其后不是全零：普通用户地址，不是 system address；另含全大写（无校验和信息）写法
        for destination in ["0x20c44cdddb6a900fa2b585dd299e03d12fa4293b", "0x3C44CDDDB6A900FA2B585DD299E03D12FA4293BC"]
        {
            let mut td = base_td.clone();
            td["message"][field] = json!(destination);
            check_typed(&format!("{base} · {destination}"), master_blob(&pk), &td, Ok(SigningTier::Confirmed));
        }
    }
}

#[test]
fn send_asset_pins_sub_account_and_core_to_evm_dexes() {
    let zero_sub = "0x0000000000000000000000000000000000000000";
    for base in ["hl-sdk-send-asset-core-to-evm-mainnet", "hl-sdk-send-asset-core-send-perp-testnet"] {
        reject_all(
            base,
            PolicyRejection::FieldNotAllowed,
            &[
                ("fromSubAccount = random", &set("fromSubAccount", json!(RANDOM.to_string()))),
                ("fromSubAccount = 0x0", &set("fromSubAccount", json!(zero_sub))),
            ],
        );
    }
    for base in ["hl-sdk-send-asset-core-to-evm-mainnet", "hl-sdk-send-asset-hype-to-evm-testnet"] {
        reject_all(
            base,
            PolicyRejection::FieldNotAllowed,
            &[
                ("sourceDex perp", &set("sourceDex", json!(""))),
                ("destinationDex perp", &set("destinationDex", json!(""))),
                ("destinationDex other dex", &set("destinationDex", json!("xyz"))),
            ],
        );
    }
    // Core 内转的收款方若写成 system address，必须同样满足 spot→spot：perp 腿撞 system address 拒签
    reject_all(
        "hl-sdk-send-asset-core-send-perp-testnet",
        PolicyRejection::FieldNotAllowed,
        &[("perp leg to system address", &set("destination", json!("0x2000000000000000000000000000000000000000")))],
    );
}

#[test]
fn send_to_evm_with_data_pins_every_constant() {
    for base in ["hl-sdk-send-to-evm-with-data-spot-testnet", "hl-sdk-send-to-evm-with-data-perp-testnet"] {
        reject_all(
            base,
            PolicyRejection::FieldNotAllowed,
            &[
                ("token USDT", &set("token", json!("USDT"))),
                ("token with index", &set("token", json!("USDC:0xeb62eee3685fc4c43992febcd9e75443"))),
                ("addressEncoding base58", &set("addressEncoding", json!("base58"))),
                ("destinationChainId 0", &set("destinationChainId", json!(0))),
                ("destinationChainId 19", &set("destinationChainId", json!(19))),
                ("gasLimit 200001", &set("gasLimit", json!(200_001))),
                ("gasLimit 0", &set("gasLimit", json!(0))),
                ("data 0x00", &set("data", json!("0x00"))),
                ("data calldata", &set("data", json!("0xa9059cbb"))),
                ("sourceDex other dex", &set("sourceDex", json!("xyz"))),
            ],
        );
    }
}

#[test]
fn user_set_abstraction_only_targets_the_signer() {
    reject_all(
        "hl-sdk-user-set-abstraction-unifiedAccount-mainnet",
        PolicyRejection::FieldNotAllowed,
        &[
            ("user = someone else", &set("user", json!(RANDOM.to_string()))),
            ("abstraction dexAbstraction", &set("abstraction", json!("dexAbstraction"))),
            ("abstraction empty", &set("abstraction", json!(""))),
        ],
    );
}

#[test]
fn production_entry_points_use_the_system_clock() {
    let now_ms = u64::try_from(SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_millis()).unwrap();
    let (pk, base) = typed("hl-sdk-approve-agent-testnet");
    let blob = master_blob(&pk);
    let info = key_info(blob.clone()).unwrap();

    let mut fresh = base.clone();
    fresh["message"]["agentName"] = agent_name(now_ms + 180 * DAY_MS);
    let json = fresh.to_string();
    assert_eq!(
        outcome(preview_typed_data(info.address.clone(), info.role, json.clone())).map(|p| p.tier),
        Ok(SigningTier::Confirmed)
    );
    assert!(sign_typed_data(blob.clone(), json).is_ok());

    // 向量自带的 agentName 是按向量时钟取的名：生产入口读系统时钟，必然拒
    let json = base.to_string();
    assert_eq!(
        outcome(preview_typed_data(info.address, info.role, json.clone())).map(|p| p.tier),
        Err(PolicyRejection::AgentNotAllowed)
    );
    assert_eq!(outcome(sign_typed_data(blob, json)), Err(PolicyRejection::AgentNotAllowed));
}

// ───────────── 静默档（silent × Agent） ─────────────

#[test]
fn silent_tier_allows_only_agent_typed_data() {
    for name in ["agent-mainnet-a", "agent-testnet-b", "agent-testnet-b-2"] {
        let (pk, td) = typed(name);
        check_typed(name, silent_blob(&pk), &td, Ok(SigningTier::Silent));
    }
    let (pk, base) = typed("agent-testnet-b");

    let mut bad_source = base.clone();
    bad_source["message"]["source"] = json!("c");
    check_typed("agent source c", silent_blob(&pk), &bad_source, Err(PolicyRejection::FieldNotAllowed));

    let mut wrong_chain = base.clone();
    wrong_chain["domain"]["chainId"] = json!(1338);
    check_typed("Exchange chainId 1338", silent_blob(&pk), &wrong_chain, Err(PolicyRejection::UnknownDomain));

    let mut other_primary = base.clone();
    other_primary["primaryType"] = json!("Order");
    other_primary["types"]["Order"] = json!([{"name": "source", "type": "string"}]);
    check_typed(
        "Exchange primaryType Order",
        silent_blob(&pk),
        &other_primary,
        Err(PolicyRejection::UnknownPrimaryType),
    );
}

// ───────────── 跨档 ─────────────

#[test]
fn keys_never_cross_tiers() {
    let (agent_pk, agent_td) = typed("agent-mainnet-a");
    check_typed("master key signs Agent", master_blob(&agent_pk), &agent_td, Err(PolicyRejection::CrossTier));

    let (hl_pk, hl_td) = typed("hl-approve-agent-testnet");
    check_typed("silent key signs ApproveAgent", silent_blob(&hl_pk), &hl_td, Err(PolicyRejection::CrossTier));

    let (_, request) = tx("legacy-bridge-deposit-arbitrum-one");
    let silent = generate_silent_key();
    assert_eq!(key_info(silent.key_blob.clone()).unwrap().role, KeyRole::Silent);
    check_tx("silent key signs EVM tx", silent.key_blob, request, Err(PolicyRejection::CrossTier));
}

// ───────────── EVM 交易档 ─────────────

#[test]
fn evm_tier_allows_each_whitelisted_route() {
    for name in [
        "legacy-bridge-deposit-arbitrum-one",
        "hyperevm-usdc-approve-core-deposit-testnet",
        "hyperevm-core-deposit-mainnet",
        "hyperevm-native-hype-to-core-testnet",
    ] {
        let (blob, request) = tx(name);
        check_tx(name, blob, request, Ok(SigningTier::EvmTransaction));
    }
}

#[test]
fn evm_tier_rejects_unknown_chain_target_and_selector() {
    let (blob, legacy) = tx("legacy-bridge-deposit-arbitrum-one");

    check_tx(
        "chainId 1",
        blob.clone(),
        EvmTransactionRequest { chain_id: 1, ..legacy.clone() },
        Err(PolicyRejection::UnknownChain),
    );
    check_tx(
        "unknown contract on Arbitrum",
        blob.clone(),
        EvmTransactionRequest { to: RANDOM.to_string(), ..legacy.clone() },
        Err(PolicyRejection::UnknownTarget),
    );
    let to_stranger = transferCall { to: RANDOM, amount: U256::from(1) }.abi_encode();
    check_tx(
        "USDC transfer to non-bridge",
        blob.clone(),
        EvmTransactionRequest { data: to_stranger, ..legacy.clone() },
        Err(PolicyRejection::UnknownTarget),
    );
    let transfer_from = transferFromCall { from: RANDOM, to: RANDOM, amount: U256::from(1) }.abi_encode();
    check_tx(
        "USDC transferFrom",
        blob.clone(),
        EvmTransactionRequest { data: transfer_from, ..legacy.clone() },
        Err(PolicyRejection::UnknownSelector),
    );
    check_tx(
        "USDC call with value",
        blob.clone(),
        EvmTransactionRequest { value: "1".into(), ..legacy.clone() },
        Err(PolicyRejection::ValueNotAllowed),
    );
    let mut truncated = legacy.data.clone();
    truncated.truncate(20);
    check_tx(
        "truncated calldata",
        blob,
        EvmTransactionRequest { data: truncated, ..legacy },
        Err(PolicyRejection::MalformedCalldata),
    );

    let (blob, hype) = tx("hyperevm-native-hype-to-core-testnet");
    check_tx(
        "HYPE system address with calldata",
        blob,
        EvmTransactionRequest { data: vec![1, 2, 3, 4], ..hype },
        Err(PolicyRejection::UnknownSelector),
    );

    // ERC-20 → system address 不在白名单：原生侧无法核对合约与 token index，放行即通配
    let (blob, deposit) = tx("hyperevm-core-deposit-mainnet");
    let to_system = transferCall { to: address!("0x20000000000000000000000000000000000000c8"), amount: U256::from(1) };
    let token_to_core = EvmTransactionRequest { to: RANDOM.to_string(), data: to_system.abi_encode(), ..deposit };
    check_tx("ERC-20 transfer to system address", blob, token_to_core, Err(PolicyRejection::UnknownTarget));
}

#[test]
fn evm_tier_rejects_unbounded_or_misdirected_approvals() {
    let (blob, base) = tx("hyperevm-usdc-approve-core-deposit-testnet");
    let spender = address!("0x0B80659a4076E9E93C7DbE0f10675A16a3e5C206");
    let approve_data = |spender: Address, amount: U256| approveCall { spender, amount }.abi_encode();
    let cases = [
        ("infinite approve", approve_data(spender, U256::MAX), PolicyRejection::UnboundedApproval),
        ("approve 2^64", approve_data(spender, U256::from(1u128 << 64)), PolicyRejection::UnboundedApproval),
        ("approve 0", approve_data(spender, U256::ZERO), PolicyRejection::UnboundedApproval),
        ("infinite approve to stranger", approve_data(RANDOM, U256::MAX), PolicyRejection::UnboundedApproval),
        ("exact approve to stranger", approve_data(RANDOM, U256::from(5)), PolicyRejection::UnknownTarget),
    ];
    for (label, data, reason) in cases {
        check_tx(label, blob.clone(), EvmTransactionRequest { data, ..base.clone() }, Err(reason));
    }
    // 任意 HyperEVM 合约上的无限 approve 同样拒签
    let other_token = EvmTransactionRequest { to: RANDOM.to_string(), data: approve_data(RANDOM, U256::MAX), ..base };
    check_tx("infinite approve on unknown token", blob, other_token, Err(PolicyRejection::UnboundedApproval));
}

#[test]
fn evm_tier_bounds_gas_and_shows_it_on_the_confirmation_face() {
    let (blob, request) = tx("legacy-bridge-deposit-arbitrum-one");
    for gas_limit in [0, 1_000_001] {
        let request = EvmTransactionRequest { gas_limit, ..request.clone() };
        check_tx("gas limit out of range", blob.clone(), request, Err(PolicyRejection::GasNotAllowed));
    }
    let info = key_info(blob).unwrap();
    let preview = preview_evm_transaction(info.address, info.role, request.clone()).unwrap();
    let field = |name: &str| preview.fields.iter().find(|f| f.name == name).map(|f| f.value.clone());
    assert_eq!(field("gasLimit"), Some(request.gas_limit.to_string()));
    let max_cost = u128::from(request.gas_limit) * request.max_fee_per_gas.parse::<u128>().unwrap();
    assert_eq!(field("maxGasCost"), Some(max_cost.to_string()));
}

/// 原生确认面逐字展示 preview（SIGLA-1502）：typed data 里的地址值不论原文大小写，一律以 EIP-55 校验和形态给出；
/// 签名绑定的 digest 仍按原文编码，与展示形态无关。
#[test]
fn typed_data_preview_renders_addresses_as_checksum() {
    let checksum = |value: &str| value.parse::<Address>().unwrap().to_checksum(None);
    for (name, field) in [
        ("hl-sdk-withdraw3-testnet", "destination"),
        ("hl-sdk-approve-agent-testnet", "agentAddress"),
        ("hl-sdk-approve-builder-fee-mainnet", "builder"),
        ("hl-sdk-link-staking-user-testnet", "user"),
    ] {
        let case = typed_data_case(name);
        let info = key_info(master_blob(case["privateKey"].as_str().unwrap())).unwrap();
        let raw = case["typedData"]["message"][field].as_str().unwrap().to_owned();
        for variant in [raw.to_lowercase(), checksum(&raw)] {
            let mut typed = case["typedData"].clone();
            typed["message"][field] = json!(variant);
            let preview =
                preview_typed_data_at(info.address.clone(), info.role, typed.to_string(), clock_ms()).unwrap();
            let shown = preview.fields.iter().find(|f| f.name == field).unwrap();
            assert_eq!(shown.value, checksum(&raw), "{name}.{field} = {variant}");
        }
    }
    // 不是 20 字节地址的 0x 串原样给出（SendToEvmWithData.data、token 的 index 后缀）
    let case = typed_data_case("hl-sdk-send-to-evm-with-data-spot-testnet");
    let info = key_info(master_blob(case["privateKey"].as_str().unwrap())).unwrap();
    let preview = preview_typed_data_at(info.address, info.role, case["typedData"].to_string(), clock_ms()).unwrap();
    assert_eq!(preview.fields.iter().find(|f| f.name == "data").unwrap().value, "0x");
}
