#![allow(clippy::unwrap_used)]
//! 原生确认面文案 ↔ 策略放行表对拍（SIGLA-1501）：Rust 放行的每个动作都有标题、每个预览字段都有标签、
//! 每个判定标记与枚举值都有文案；目录里也不留放行表外的动作。
//!
//! 只读源 locale（en-US）：其余 locale 与它逐 key 相等由 codegen（`scripts/gen-native-strings.mjs`）强制，
//! 生成物与源头一致由 CI `native-strings:check` 强制——三道闸合起来才是「全部 locale 全覆盖」。

mod common;

use std::collections::BTreeSet;

use common::{authorization_nonce_of, clock_ms, intent_of, master_blob, request_from, tx_case, vectors};
use serde_json::Value;
use sigla_key_vault::testing::{
    prepare_batch_at, prepare_batch_strict_clock_at, preview_evm_transaction, preview_typed_data_at,
};
use sigla_key_vault::{
    key_info, BatchStep, FlowEndpoint, IntentKind, LoginEnvironment, PreviewNote, SigningPreview, SigningTier,
};

fn catalog() -> Value {
    serde_json::from_str(include_str!("../../i18n/native-signing/en-US.json")).unwrap()
}

/// 确认档 typed data + EVM 交易档 + CCTP 意图：向量里全部合法调用形态的预览。
fn every_allowed_preview() -> Vec<SigningPreview> {
    let vectors = vectors();
    let mut previews = Vec::new();
    for case in vectors["typedData"].as_array().unwrap().iter().filter(|case| case["tier"] == "confirmed") {
        let info = key_info(master_blob(case["privateKey"].as_str().unwrap())).unwrap();
        previews
            .push(preview_typed_data_at(info.address, info.role, case["typedData"].to_string(), clock_ms()).unwrap());
    }
    for case in vectors["transactions"].as_array().unwrap() {
        let info = key_info(master_blob(case["privateKey"].as_str().unwrap())).unwrap();
        if let Ok(preview) = preview_evm_transaction(info.address, info.role, request_from(&case["request"])) {
            previews.push(preview);
        }
    }
    for case in vectors["cctpDepositIntents"].as_array().unwrap() {
        let info = key_info(master_blob(case["privateKey"].as_str().unwrap())).unwrap();
        let steps = vec![BatchStep::CctpDepositIntent { intent: intent_of(case) }];
        let prepared =
            prepare_batch_at(info.address, info.role, steps, clock_ms(), authorization_nonce_of(case)).unwrap();
        previews.extend(prepared.steps().into_iter().map(|step| step.preview));
    }
    // Sigla 用户登录（SIGLA-1630）：共享样本的规范 testnet 原文
    let login: Value =
        serde_json::from_str(include_str!("../../../../../../docs/api/user-foundation/siwe-login-vectors.json"))
            .unwrap();
    let case = login["vectors"].as_array().unwrap().iter().find(|case| case["name"] == "testnet-canonical").unwrap();
    let info = key_info(master_blob(login["testKeys"]["anvil0"].as_str().unwrap())).unwrap();
    let step = BatchStep::SiweLogin {
        message: case["message"].as_str().unwrap().to_owned(),
        request_id: case["challengeId"].as_str().unwrap().to_owned(),
        environment: LoginEnvironment::Testnet,
    };
    // 2026-10-22T08:01:00.000Z（样本的判定时刻）
    let prepared = prepare_batch_strict_clock_at(info.address, info.role, vec![step], 1_792_656_060_000).unwrap();
    previews.extend(prepared.steps().into_iter().map(|step| step.preview));
    previews
}

/// 判定标记 → 固定文案 key。穷尽 match：新增 `PreviewNote` 变体不补文案就编译不过。
fn note_key(note: &PreviewNote) -> &'static str {
    match note {
        PreviewNote::OwnHyperEvmDestination => "ownHyperEvmDestination",
        PreviewNote::PairingLogin { .. } => "pairingTitle",
        PreviewNote::BotAgentAuthorization { .. } => "botTitle",
        PreviewNote::AgentRemoval => "agentRemovalTitle",
    }
}

#[test]
fn every_allowed_action_has_a_title_and_every_field_a_label() {
    let catalog = catalog();
    let previews = every_allowed_preview();
    let mut seen = BTreeSet::new();
    for preview in &previews {
        assert_ne!(preview.tier, SigningTier::Silent, "静默档不进原生确认面");
        let entry = &catalog["actions"][&preview.action];
        assert!(entry["title"].is_string(), "{}: 缺标题", preview.action);
        for field in &preview.fields {
            let label = entry["fields"].get(&field.name).or_else(|| catalog["fields"].get(&field.name));
            assert!(label.is_some_and(Value::is_string), "{}.{}: 缺字段标签", preview.action, field.name);
        }
        for note in &preview.notes {
            assert!(catalog["strings"][note_key(note)].is_string(), "{note:?}: 缺文案");
        }
        seen.insert(preview.action.clone());
    }
    // 反向：目录里的动作必须都还在放行表里（剪掉的动作留着文案 = 审计时误以为仍放行）
    let listed: BTreeSet<String> = catalog["actions"].as_object().unwrap().keys().cloned().collect();
    assert_eq!(listed, seen, "文案目录的动作集合 ≠ 策略放行的动作集合");
    assert_eq!(seen.len(), 18, "12 个 HL user-signed + 4 条 EVM 交易规则 + CCTP 意图 + Sigla 登录");
}

#[test]
fn shared_field_labels_are_all_used() {
    let catalog = catalog();
    let used: BTreeSet<String> =
        every_allowed_preview().iter().flat_map(|preview| preview.fields.iter().map(|f| f.name.clone())).collect();
    let listed: BTreeSet<String> = catalog["fields"].as_object().unwrap().keys().cloned().collect();
    assert_eq!(listed, used, "共享字段标签与策略实际给出的字段名不一致");
}

/// 原生要改写展示的枚举值 / 布尔值：每个策略会放行的取值都要有文案。
#[test]
fn every_allowed_enum_and_bool_value_has_display_text() {
    let catalog = catalog();
    let strings = &catalog["strings"];
    for preview in every_allowed_preview() {
        for field in &preview.fields {
            let key = match (preview.action.as_str(), field.name.as_str()) {
                ("HyperliquidTransaction:UserSetAbstraction", "abstraction") => {
                    let mut chars = field.value.chars();
                    let first = chars.next().unwrap().to_uppercase().collect::<String>();
                    format!("abstraction{first}{}", chars.as_str())
                }
                (_, "toPerp") => format!("toPerp{}", if field.value == "true" { "True" } else { "False" }),
                (_, "isUndelegate") => (if field.value == "true" { "undelegate" } else { "delegate" }).to_owned(),
                (_, "isFinalize") => {
                    (if field.value == "true" { "linkStakingFinalize" } else { "linkStakingRequest" }).to_owned()
                }
                (_, "sourceDex" | "destinationDex") if preview.action.starts_with("HyperliquidTransaction:") => {
                    match field.value.as_str() {
                        "" => "dexPerps".to_owned(),
                        "spot" => "dexSpot".to_owned(),
                        _ => continue,
                    }
                }
                (_, "fromSubAccount") if field.value.is_empty() => "noSubAccount".to_owned(),
                _ => continue,
            };
            assert!(strings[&key].is_string(), "{}.{} = {:?}: 缺文案 {key}", preview.action, field.name, field.value);
        }
    }
    for key in ["toPerpFalse", "delegate", "linkStakingFinalize", "linkStakingWarning", "agentLocal", "agentExternal"] {
        assert!(strings[key].is_string(), "缺文案 {key}");
    }
}

/// 配对登录样式（ADR-0208 §3）一屏的全部固定文案：原生面按 `PreviewNote::PairingLogin` 渲染时逐条要用。
#[test]
fn pairing_login_screen_has_all_display_text() {
    let catalog = catalog();
    for key in [
        "pairingTitle",
        "pairingConfirm",
        "pairingReportedByComputer",
        "pairingUnknownComputer",
        "pairingUnknownLocation",
        "pairingSameNetwork",
        "pairingDifferentNetwork",
        "pairingCheckComputer",
        "pairingLogsInAs",
        "pairingLogsOut",
        "pairingLimitReached",
        "pairingScopeTrade",
        "pairingScopeUnfunded",
        "pairingScopeNoFunds",
        "pairingScopeDuration",
        "pairingDetails",
    ] {
        assert!(catalog["strings"][key].is_string(), "缺文案 {key}");
    }
}

/// Sigla Bot 委托授权样式（SIGLA-1828，ADR-0188 §2.4 步骤 5）的全部固定文案：原生面按 `PreviewNote::BotAgentAuthorization` 渲染。
#[test]
fn bot_authorization_screen_has_all_display_text() {
    let catalog = catalog();
    for key in [
        "botTitle",
        "botRevokeTitle",
        "botConfirm",
        "botRevokeConfirm",
        "botScopeTrade",
        "botScopeNoFunds",
        "botScopeValidUntil",
        "botRevokeScope",
        "agentBot",
    ] {
        assert!(catalog["strings"][key].is_string(), "缺文案 {key}");
    }
}

#[test]
fn every_allowed_abstraction_value_is_exercised() {
    // 策略放行的三个值都在向量里出现过，上一条测试才算真的覆盖到（防止向量删减后测试空过）
    let values: BTreeSet<String> = every_allowed_preview()
        .iter()
        .filter(|preview| preview.action == "HyperliquidTransaction:UserSetAbstraction")
        .flat_map(|preview| preview.fields.iter().filter(|f| f.name == "abstraction").map(|f| f.value.clone()))
        .collect();
    assert_eq!(values, ["disabled", "portfolioMargin", "unifiedAccount"].map(String::from).into());
    // EVM 交易向量全部被策略放行（否则上面 `if let Ok` 会静默跳过一条规则）
    for name in [
        "legacy-bridge-deposit-arbitrum-one",
        "hyperevm-usdc-approve-core-deposit-testnet",
        "hyperevm-core-deposit-mainnet",
        "hyperevm-native-hype-to-core-testnet",
    ] {
        let case = tx_case(name);
        let info = key_info(master_blob(case["privateKey"].as_str().unwrap())).unwrap();
        assert!(preview_evm_transaction(info.address, info.role, request_from(&case["request"])).is_ok(), "{name}");
    }
}

/// 意图 → 它在原生窗上要用的全部固定文案 key（ADR-0250 §4）。穷尽 match：新增 `IntentKind` 变体不补文案就编译不过。
/// Bot / 移除 agent 沿用既有专属文案（SIGLA-1828 / SIGLA-1394），其余走 `intent<Name>Title|Cta` + scope 行。
fn intent_keys(intent: IntentKind) -> Vec<&'static str> {
    match intent {
        IntentKind::SignIn => vec!["intentSignInTitle", "intentSignInCta", "scopeSignInNoTrade", "scopeDuration30Days"],
        // 建号确认面（SIG-232，ADR-0362）：不对应签名内容，不在放行表里；首屏 = 标题 + CTA + 「不请求交易或转账权限」+ 30 天会话时长
        IntentKind::CreateAccountAndSignIn => vec![
            "intentCreateAccountAndSignInTitle",
            "intentCreateAccountAndSignInCta",
            "scopeCreateAccountNoPermissions",
            "scopeDuration30Days",
        ],
        IntentKind::EnableTrading => vec![
            "intentEnableTradingTitle",
            "intentEnableTradingCta",
            "scopeEnableTradingTrade",
            "scopeNoFunds",
            "scopeDuration180Days",
        ],
        IntentKind::AuthorizeDeviceAgent => vec![
            "intentAuthorizeDeviceAgentTitle",
            "intentAuthorizeDeviceAgentCta",
            "scopeDeviceTrade",
            "scopeNoFunds",
            "scopeDuration30Days",
            "warningGrantExternalTitle",
            "warningGrantExternalBody",
        ],
        IntentKind::AuthorizeBot => {
            vec!["botTitle", "botConfirm", "botScopeTrade", "botScopeNoFunds", "botScopeValidUntil"]
        }
        IntentKind::RevokeBot => vec!["botRevokeTitle", "botRevokeConfirm", "botRevokeScope"],
        IntentKind::RemoveAgent => {
            vec!["agentRemovalTitle", "intentRemoveAgentCta", "scopeRemoveAgent"]
        }
        IntentKind::ApproveBuilderFee => vec!["intentApproveBuilderFeeTitle", "intentApproveBuilderFeeCta"],
        IntentKind::WithdrawUsdc => {
            vec!["intentWithdrawUsdcTitle", "intentWithdrawUsdcCta", "warningWithdrawTitle", "warningWithdrawBody"]
        }
        IntentKind::WithdrawUsdcCctp => vec![
            "intentWithdrawUsdcCctpTitle",
            "intentWithdrawUsdcCctpCta",
            "warningWithdrawTitle",
            "warningWithdrawBody",
        ],
        IntentKind::SendSpotToken => {
            vec!["intentSendSpotTokenTitle", "intentSendSpotTokenCta", "warningTransferTitle", "warningTransferBody"]
        }
        IntentKind::SendAsset => {
            vec!["intentSendAssetTitle", "intentSendAssetCta", "warningTransferTitle", "warningTransferBody"]
        }
        IntentKind::TransferToOwnHyperEvm => {
            vec!["intentTransferToOwnHyperEvmTitle", "intentTransferToOwnHyperEvmCta", "ownHyperEvmDestination"]
        }
        IntentKind::TransferBetweenPerpsAndSpot => {
            vec!["intentTransferBetweenPerpsAndSpotTitle", "intentTransferBetweenPerpsAndSpotCta"]
        }
        IntentKind::StakingDeposit => vec!["intentStakingDepositTitle", "intentStakingDepositCta"],
        IntentKind::StakingWithdraw => vec!["intentStakingWithdrawTitle", "intentStakingWithdrawCta"],
        IntentKind::Delegate => vec!["intentDelegateTitle", "intentDelegateCta"],
        IntentKind::Undelegate => vec!["intentUndelegateTitle", "intentUndelegateCta"],
        IntentKind::LinkStakingAccount => {
            vec![
                "intentLinkStakingAccountTitle",
                "intentLinkStakingAccountCta",
                "warningLinkStakingTitle",
                "linkStakingWarning",
            ]
        }
        IntentKind::ChangeAccountMode => vec!["intentChangeAccountModeTitle", "intentChangeAccountModeCta"],
        IntentKind::DepositUsdc => vec!["intentDepositUsdcTitle", "intentDepositUsdcCta"],
        IntentKind::ApproveUsdcForCoreDeposit => {
            vec!["intentApproveUsdcForCoreDepositTitle", "intentApproveUsdcForCoreDepositCta"]
        }
        IntentKind::DepositUsdcToCore => vec!["intentDepositUsdcToCoreTitle", "intentDepositUsdcToCoreCta"],
        IntentKind::MoveHypeToCore => vec!["intentMoveHypeToCoreTitle", "intentMoveHypeToCoreCta"],
    }
}

fn flow_key(endpoint: FlowEndpoint) -> &'static str {
    match endpoint {
        FlowEndpoint::Hyperliquid => "flowHyperliquid",
        FlowEndpoint::Perps => "flowPerps",
        FlowEndpoint::Spot => "flowSpot",
        FlowEndpoint::Staking => "flowStaking",
        FlowEndpoint::Validator => "flowValidator",
        FlowEndpoint::Arbitrum => "flowArbitrum",
        FlowEndpoint::HyperEvm => "flowHyperEvm",
    }
}

/// 目的地址卡标签：每种意图的 `destination` 是谁，决定用哪条标签。
const DESTINATION_KEYS: [&str; 4] =
    ["destinationRecipient", "destinationAgent", "destinationValidator", "destinationAccount"];

/// 意图摘要的整套固定文案（标题 / CTA / scope 行 / 警示 / 流向 / 目的地标签 / 批次行 / 金库标识）：
/// 正向每个意图与流向端点都有文案；反向这批 key（按前缀）都被某个意图或固定版式引用，不留死文案。
#[test]
fn intent_catalog_matches_summary_surface_both_ways() {
    let catalog = catalog();
    let strings = catalog["strings"].as_object().unwrap();
    let mut used: BTreeSet<&str> = BTreeSet::new();
    for intent in IntentKind::ALL {
        for key in intent_keys(intent) {
            assert!(strings.get(key).is_some_and(Value::is_string), "{intent:?}: 缺文案 {key}");
            used.insert(key);
        }
    }
    for endpoint in [
        FlowEndpoint::Hyperliquid,
        FlowEndpoint::Perps,
        FlowEndpoint::Spot,
        FlowEndpoint::Staking,
        FlowEndpoint::Validator,
        FlowEndpoint::Arbitrum,
        FlowEndpoint::HyperEvm,
    ] {
        used.insert(flow_key(endpoint));
    }
    used.extend(DESTINATION_KEYS);
    used.extend(["vaultName", "requestExpiresIn", "batchSignatures", "batchOneFaceId"]);
    for key in &used {
        assert!(strings.get(*key).is_some_and(Value::is_string), "缺文案 {key}");
    }
    // 反向：新增目录里这几类前缀的 key 必须都被引用
    const PREFIXES: [&str; 7] = ["intent", "scope", "flow", "warning", "destination", "batch", "vault"];
    for key in strings.keys() {
        if PREFIXES.iter().any(|prefix| key.starts_with(prefix)) {
            assert!(used.contains(key.as_str()), "{key}: 文案目录里有但没有任何意图 / 版式引用");
        }
    }
}

/// 每个意图类型都有人用得上：风险档、流向都能落到文案（策略给出的摘要不会指向目录里没有的 key）。
#[test]
fn every_summary_in_vectors_resolves_to_catalog_text() {
    let catalog = catalog();
    let strings = &catalog["strings"];
    for preview in every_allowed_preview() {
        let Some(summary) = &preview.summary else { continue };
        for key in intent_keys(summary.intent) {
            assert!(strings[key].is_string(), "{}: 缺文案 {key}", preview.action);
        }
        for endpoint in [summary.from, summary.to].into_iter().flatten() {
            assert!(strings[flow_key(endpoint)].is_string(), "{}: 缺流向文案", preview.action);
        }
    }
}
