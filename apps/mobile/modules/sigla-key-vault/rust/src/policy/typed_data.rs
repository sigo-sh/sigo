//! EIP-712 typed data 签名策略：按 domain 分档，primaryType 与结构定义逐条列举，表外一律拒签。
//!
//! | domain | primaryType | 档 |
//! |---|---|---|
//! | `Exchange` v1 · chainId 1337 · verifyingContract 0x0 | `Agent` | 静默档（HL L1 action phantom agent） |
//! | `HyperliquidSignTransaction` v1 · chainId 42161 / 421614 · 0x0 | 下表 `HL_USER_SIGNED` | 确认档（HL user-signed action） |
//! | `USD Coin`（任何版本 / 链） | — | 一律拒（`ReservedForIntent`）：EIP-3009 授权只由 CCTP 入金意图在原生侧生成（`cctp.rs`） |
//!
//! 结构定义按 `encodeType` 字符串逐字比对规范值——`types` 里多一个字段、改一个类型都会让确认面解出的字段
//! 与链上实际语义不一致，故拒签而不是「尽力解码」。规范值与 `@nktkas/hyperliquid` 0.33 / HL 文档一致：
//! https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/signing
//! https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint

use alloy_dyn_abi::TypedData;
use alloy_primitives::{Address, B256, U256};
use serde_json::Value;

use super::bot_authorization::{BotAuthorizationKind, VerifiedBotAuthorization, BOT_AGENT_NAME};
use super::registry::{self, Network};
use super::summary::{format_units, FlowEndpoint, IntentKind, RiskTier, HYPE_CORE_DECIMALS};
use super::{PreviewNote, PreviewSummary, SigningPreview, SigningTier};
use crate::error::{KeyVaultError, PolicyRejection};

/// 一条 HL user-signed action 规则：结构定义 + 字段级约束。
struct UserSignedAction {
    primary: &'static str,
    fields: &'static [(&'static str, &'static str)],
    check: MessageCheck,
}

const APPROVE_AGENT: &str = "HyperliquidTransaction:ApproveAgent";
const APPROVE_BUILDER_FEE: &str = "HyperliquidTransaction:ApproveBuilderFee";

/// HL user-signed action 放行清单：Sigla 实际会发的那些（`approveAgent` / `approveBuilderFee` / `spotSend` /
/// `withdraw3` / `usdClassTransfer` / `sendAsset` / `sendToEvmWithData` / staking 三件 / `linkStakingUser` /
/// `userSetAbstraction`），每条带自己的字段约束（SIGLA-1492 字段约束表，SIGLA-1499）。刻意不放：
/// `UsdSend`（无调用点，SIGLA-1499 剪掉）、`ConvertToMultiSigUser`（把账户转成多签 = 交出控制权）、`SendMultiSig`、
/// `UserDexAbstraction`、`UserPortfolioMargin`、`StakingLinkDisableTradingUser`——用到时改这里、过审计。
/// 字段语义：https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint
const HL_USER_SIGNED: &[UserSignedAction] = &[
    UserSignedAction {
        primary: APPROVE_AGENT,
        fields: &[
            ("hyperliquidChain", "string"),
            ("agentAddress", "address"),
            ("agentName", "string"),
            ("nonce", "uint64"),
        ],
        check: check_approve_agent,
    },
    UserSignedAction {
        primary: APPROVE_BUILDER_FEE,
        fields: &[
            ("hyperliquidChain", "string"),
            ("maxFeeRate", "string"),
            ("builder", "address"),
            ("nonce", "uint64"),
        ],
        check: check_approve_builder_fee,
    },
    UserSignedAction {
        primary: "HyperliquidTransaction:SpotSend",
        fields: &[
            ("hyperliquidChain", "string"),
            ("destination", "string"),
            ("token", "string"),
            ("amount", "string"),
            ("time", "uint64"),
        ],
        check: check_destination_field,
    },
    UserSignedAction {
        primary: "HyperliquidTransaction:Withdraw",
        fields: &[("hyperliquidChain", "string"), ("destination", "string"), ("amount", "string"), ("time", "uint64")],
        check: check_destination_field,
    },
    UserSignedAction {
        primary: "HyperliquidTransaction:UsdClassTransfer",
        fields: &[("hyperliquidChain", "string"), ("amount", "string"), ("toPerp", "bool"), ("nonce", "uint64")],
        check: display_only,
    },
    UserSignedAction {
        primary: "HyperliquidTransaction:SendAsset",
        fields: &[
            ("hyperliquidChain", "string"),
            ("destination", "string"),
            ("sourceDex", "string"),
            ("destinationDex", "string"),
            ("token", "string"),
            ("amount", "string"),
            ("fromSubAccount", "string"),
            ("nonce", "uint64"),
        ],
        check: check_send_asset,
    },
    UserSignedAction {
        primary: "HyperliquidTransaction:SendToEvmWithData",
        fields: &[
            ("hyperliquidChain", "string"),
            ("token", "string"),
            ("amount", "string"),
            ("sourceDex", "string"),
            ("destinationRecipient", "string"),
            ("addressEncoding", "string"),
            ("destinationChainId", "uint32"),
            ("gasLimit", "uint64"),
            ("data", "bytes"),
            ("nonce", "uint64"),
        ],
        check: check_send_to_evm_with_data,
    },
    UserSignedAction {
        primary: "HyperliquidTransaction:CDeposit",
        fields: &[("hyperliquidChain", "string"), ("wei", "uint64"), ("nonce", "uint64")],
        check: display_only,
    },
    UserSignedAction {
        primary: "HyperliquidTransaction:CWithdraw",
        fields: &[("hyperliquidChain", "string"), ("wei", "uint64"), ("nonce", "uint64")],
        check: display_only,
    },
    UserSignedAction {
        primary: "HyperliquidTransaction:TokenDelegate",
        fields: &[
            ("hyperliquidChain", "string"),
            ("validator", "address"),
            ("wei", "uint64"),
            ("isUndelegate", "bool"),
            ("nonce", "uint64"),
        ],
        check: display_only,
    },
    UserSignedAction {
        primary: "HyperliquidTransaction:LinkStakingUser",
        fields: &[("hyperliquidChain", "string"), ("user", "address"), ("isFinalize", "bool"), ("nonce", "uint64")],
        check: display_only,
    },
    UserSignedAction {
        primary: "HyperliquidTransaction:UserSetAbstraction",
        fields: &[("hyperliquidChain", "string"), ("user", "address"), ("abstraction", "string"), ("nonce", "uint64")],
        check: check_user_set_abstraction,
    },
];

const AGENT_TYPE: (&str, &[(&str, &str)]) = ("Agent", &[("source", "string"), ("connectionId", "bytes32")]);

/// 一份已过策略的 typed data：档位、确认面字段与待签 digest，以及批签组合判定要用的语义（`batch.rs`）。
pub struct ApprovedTypedData {
    pub preview: SigningPreview,
    pub digest: B256,
    /// HL user-signed action 的网络（`hyperliquidChain` 与 signatureChainId 已配对）；静默档 `Agent` 为 None。
    pub network: Option<Network>,
    /// 放行的是哪一类 user-signed action（只区分批签组合关心的那几种）。
    pub action: UserAction,
}

/// 批签组合规则要区分的 action 语义。
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum UserAction {
    ApproveAgent(AgentGrant),
    ApproveBuilderFee,
    /// 其余放行的 typed data（含静默档 `Agent`）。
    Other,
}

/// `ApproveAgent` 授权的是哪一把 named agent（ADR-0207 §5 §6）。
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum AgentGrant {
    /// `sigla-mobile valid_until <原生时钟 + 180 天 ± 10 min>`：本机金库静默档 agent。
    Mobile,
    /// `sigla-<6 位 base32> valid_until <原生时钟 + 30 天 ± 10 min>`：电脑设备会话的 agent。`name` 不含后缀。
    Device { name: String, valid_until_ms: u64 },
    /// `sigla-<6 位 base32> valid_until <原生时钟后 ≤ 1 h + 10 min>`：同名短效顶替 = 撤销该电脑的 agent。`name` 不含后缀。
    DeviceRemoval { name: String },
    /// `<任意名字> valid_until <原生时钟后 ≤ 1 h + 10 min>` 且 `agentAddress` = 零地址：撤销账户上任意一把 named agent
    /// （API Wallets，SIGLA-1394）。HL 同名重批到零地址即移除该名字、不留新 agent（SIGLA-1394 spike），故这一步
    /// 不授予任何交易权限，名字不设白名单。`name` 不含后缀。
    Removal { name: String },
    /// `sigla-bot valid_until <ms>`：Sigla Bot 委托授权（SIGLA-1828）。只在附了验签通过的 attestation 时放行，地址 / 名字 / 网络
    /// 与 attestation 请求逐字相等。
    Bot { kind: BotAuthorizationKind, valid_until_ms: u64 },
}

/// 字段约束的评估上下文。`signer` 是将要签名的地址；`now_ms` 是原生侧时钟（Unix 毫秒，`ApproveAgent` 到期窗口用），
/// 生产路径由 `lib.rs` 读系统时钟传入，JS 无从指定。`bot` = 本步附带的、已验签的 Sigla Bot 授权请求（只有 `BotAgentApproval`
/// 批步骤带；其余一律 None ⇒ `sigla-bot` 名字拒签）。
#[derive(Clone, Copy)]
pub struct EvaluationContext<'a> {
    pub signer: Address,
    pub now_ms: u64,
    pub bot: Option<&'a VerifiedBotAuthorization>,
}

/// 解析并评估 typed data。
pub fn evaluate(context: EvaluationContext<'_>, typed_data_json: &str) -> Result<ApprovedTypedData, KeyVaultError> {
    let typed: TypedData =
        serde_json::from_str(typed_data_json).map_err(|e| KeyVaultError::InvalidTypedData { msg: e.to_string() })?;
    let rule = classify(&typed)?;
    if typed.primary_type != rule.primary {
        return Err(KeyVaultError::rejected(PolicyRejection::UnknownPrimaryType));
    }
    let encoded = typed.encode_type().map_err(|_| KeyVaultError::rejected(PolicyRejection::TypeMismatch))?;
    if encoded != canonical_encode_type(rule.primary, rule.fields) {
        return Err(KeyVaultError::rejected(PolicyRejection::TypeMismatch));
    }
    let message = typed
        .message
        .as_object()
        .ok_or_else(|| KeyVaultError::InvalidTypedData { msg: "message must be an object".into() })?;
    let preview_fields = rule
        .fields
        .iter()
        .map(|(name, _)| {
            let value = message
                .get(*name)
                .ok_or_else(|| KeyVaultError::InvalidTypedData { msg: format!("missing field {name}") })?;
            Ok((*name, value))
        })
        .collect::<Result<Vec<_>, KeyVaultError>>()?;
    let message = Message { fields: &preview_fields, network: rule.network, context };
    let mut notes = Vec::new();
    for check in rule.checks {
        notes.extend(check(&message)?);
    }
    let action = match rule.primary {
        APPROVE_AGENT => UserAction::ApproveAgent(agent_grant(&message)?),
        APPROVE_BUILDER_FEE => UserAction::ApproveBuilderFee,
        _ => UserAction::Other,
    };
    let summary = summarize(rule.primary, &message, &action, &notes)?;
    let digest = typed.eip712_signing_hash().map_err(|e| KeyVaultError::InvalidTypedData { msg: e.to_string() })?;
    Ok(ApprovedTypedData {
        network: rule.network,
        action,
        preview: SigningPreview {
            tier: rule.tier,
            action: rule.primary.to_owned(),
            chain_id: rule.chain_id,
            fields: preview_fields
                .into_iter()
                .map(|(name, value)| super::PreviewField { name: name.to_owned(), value: render(value) })
                .collect(),
            notes,
            summary,
        },
        digest,
    })
}

/// 意图摘要（ADR-0250 §3 §4）。只读已过策略的字段：金额与地址的换算 / 规整都在这里，原生端不再算。
/// 静默档 `Agent`（L1 phantom agent）不进确认面，无摘要。
///
/// 风险档（SIGLA-2094）：外部设备 agent / `LinkStakingUser` / agent 移除 = 授权他人或不可撤销；
/// `Withdraw` / `SendToEvmWithData` / 到他人地址的 `SpotSend`、`SendAsset` = 资金离开账户；其余 low。
/// 到自己的 HyperEVM 地址（`OwnHyperEvmDestination`）只是账户内转移，low。
fn summarize(
    primary: &str,
    message: &Message<'_>,
    action: &UserAction,
    notes: &[PreviewNote],
) -> Result<Option<PreviewSummary>, KeyVaultError> {
    use FlowEndpoint as F;
    let address = |name: &str| message.str(name).and_then(registry::parse_strict_address);
    // HL 的 `amount` 是十进制字符串（USDC / spot token 的人类可读数值），原样透传；`wei` 是 8 位小数的 HYPE
    let amount_str = || message.str("amount").map(str::to_owned).ok_or_else(not_allowed);
    let wei = || message.uint("wei").map(|wei| format_units(wei, HYPE_CORE_DECIMALS)).ok_or_else(not_allowed);
    let token_symbol =
        || message.str("token").and_then(|token| token.split(':').next()).map(str::to_owned).ok_or_else(not_allowed);
    let summary = match primary {
        APPROVE_AGENT => match action {
            UserAction::ApproveAgent(AgentGrant::Mobile) => {
                let mut summary = PreviewSummary::new(IntentKind::EnableTrading, RiskTier::Low);
                if let Some(agent) = address("agentAddress") {
                    summary = summary.destination(agent);
                }
                summary
            }
            UserAction::ApproveAgent(AgentGrant::Device { .. }) => {
                let mut summary = PreviewSummary::new(IntentKind::AuthorizeDeviceAgent, RiskTier::GrantOrIrreversible);
                if let Some(agent) = address("agentAddress") {
                    summary = summary.destination(agent);
                }
                summary
            }
            UserAction::ApproveAgent(AgentGrant::Bot { kind, .. }) => PreviewSummary::new(
                if *kind == BotAuthorizationKind::Revoke { IntentKind::RevokeBot } else { IntentKind::AuthorizeBot },
                RiskTier::Low,
            ),
            UserAction::ApproveAgent(AgentGrant::DeviceRemoval { .. } | AgentGrant::Removal { .. }) => {
                PreviewSummary::new(IntentKind::RemoveAgent, RiskTier::GrantOrIrreversible)
            }
            _ => return Err(not_allowed()),
        },
        APPROVE_BUILDER_FEE => PreviewSummary::new(IntentKind::ApproveBuilderFee, RiskTier::Low),
        "HyperliquidTransaction:Withdraw" => PreviewSummary::new(IntentKind::WithdrawUsdc, RiskTier::FundsOut)
            .amount(amount_str()?, "USDC")
            .flow(F::Hyperliquid, F::Arbitrum)
            .destination(destination_of(message, "destination")?),
        "HyperliquidTransaction:SendToEvmWithData" => {
            PreviewSummary::new(IntentKind::WithdrawUsdcCctp, RiskTier::FundsOut)
                .amount(amount_str()?, "USDC")
                .flow(F::Hyperliquid, F::Arbitrum)
                .destination(destination_of(message, "destinationRecipient")?)
        }
        "HyperliquidTransaction:SpotSend" => PreviewSummary::new(IntentKind::SendSpotToken, RiskTier::FundsOut)
            .amount(amount_str()?, &token_symbol()?)
            .flow(F::Spot, F::Hyperliquid)
            .destination(destination_of(message, "destination")?),
        "HyperliquidTransaction:SendAsset" if notes.contains(&PreviewNote::OwnHyperEvmDestination) => {
            PreviewSummary::new(IntentKind::TransferToOwnHyperEvm, RiskTier::Low)
                .amount(amount_str()?, &token_symbol()?)
                .flow(F::Spot, F::HyperEvm)
        }
        "HyperliquidTransaction:SendAsset" => PreviewSummary::new(IntentKind::SendAsset, RiskTier::FundsOut)
            .amount(amount_str()?, &token_symbol()?)
            .flow(F::Hyperliquid, F::Hyperliquid)
            .destination(destination_of(message, "destination")?),
        "HyperliquidTransaction:UsdClassTransfer" => {
            let to_perp = message.value("toPerp").and_then(Value::as_bool).unwrap_or_default();
            let (from, to) = if to_perp { (F::Spot, F::Perps) } else { (F::Perps, F::Spot) };
            PreviewSummary::new(IntentKind::TransferBetweenPerpsAndSpot, RiskTier::Low)
                .amount(amount_str()?, "USDC")
                .flow(from, to)
        }
        "HyperliquidTransaction:CDeposit" => PreviewSummary::new(IntentKind::StakingDeposit, RiskTier::Low)
            .amount(wei()?, "HYPE")
            .flow(F::Spot, F::Staking),
        "HyperliquidTransaction:CWithdraw" => PreviewSummary::new(IntentKind::StakingWithdraw, RiskTier::Low)
            .amount(wei()?, "HYPE")
            .flow(F::Staking, F::Spot),
        "HyperliquidTransaction:TokenDelegate" => {
            let undelegate = message.value("isUndelegate").and_then(Value::as_bool).unwrap_or_default();
            let (intent, from, to) = if undelegate {
                (IntentKind::Undelegate, F::Validator, F::Staking)
            } else {
                (IntentKind::Delegate, F::Staking, F::Validator)
            };
            let mut summary = PreviewSummary::new(intent, RiskTier::Low).amount(wei()?, "HYPE").flow(from, to);
            if let Some(validator) = address("validator") {
                summary = summary.destination(validator);
            }
            summary
        }
        "HyperliquidTransaction:LinkStakingUser" => {
            let mut summary = PreviewSummary::new(IntentKind::LinkStakingAccount, RiskTier::GrantOrIrreversible);
            if let Some(user) = address("user") {
                summary = summary.destination(user);
            }
            summary
        }
        "HyperliquidTransaction:UserSetAbstraction" => {
            PreviewSummary::new(IntentKind::ChangeAccountMode, RiskTier::Low)
        }
        // 静默档 `Agent` 不进确认面
        "Agent" => return Ok(None),
        _ => return Err(not_allowed()),
    };
    Ok(Some(summary))
}

/// 一条字段约束：放行时返回要交给确认面的判定（多数为空）。
type MessageCheck = fn(&Message<'_>) -> Result<Vec<PreviewNote>, KeyVaultError>;

/// 已按规范结构取出的 message 字段（顺序 = 结构定义顺序）+ 评估上下文。
struct Message<'a> {
    fields: &'a [(&'a str, &'a Value)],
    network: Option<Network>,
    context: EvaluationContext<'a>,
}

impl Message<'_> {
    fn value(&self, name: &str) -> Option<&Value> {
        self.fields.iter().find(|(n, _)| *n == name).map(|(_, v)| *v)
    }

    fn str(&self, name: &str) -> Option<&str> {
        self.value(name).and_then(Value::as_str)
    }

    fn uint(&self, name: &str) -> Option<U256> {
        self.value(name).and_then(json_uint)
    }

    fn network(&self) -> Result<Network, KeyVaultError> {
        self.network.ok_or_else(not_allowed)
    }
}

struct Rule {
    tier: SigningTier,
    chain_id: u64,
    network: Option<Network>,
    primary: &'static str,
    fields: &'static [(&'static str, &'static str)],
    /// 按序执行，任一拒签即拒。
    checks: Vec<MessageCheck>,
}

fn classify(typed: &TypedData) -> Result<Rule, KeyVaultError> {
    let domain = &typed.domain;
    let unknown = || KeyVaultError::rejected(PolicyRejection::UnknownDomain);
    if domain.salt.is_some() {
        return Err(unknown());
    }
    let chain_id = domain.chain_id.and_then(|id| u64::try_from(id).ok()).ok_or_else(unknown)?;
    let name = domain.name.as_deref().ok_or_else(unknown)?;
    let version = domain.version.as_deref().ok_or_else(unknown)?;
    let verifying_contract = domain.verifying_contract.ok_or_else(unknown)?;

    match (name, version) {
        ("Exchange", "1") if chain_id == registry::L1_AGENT_CHAIN_ID && verifying_contract == Address::ZERO => {
            let (primary, fields) = AGENT_TYPE;
            Ok(Rule { tier: SigningTier::Silent, chain_id, network: None, primary, fields, checks: vec![check_agent] })
        }
        ("HyperliquidSignTransaction", "1") if verifying_contract == Address::ZERO => {
            let network = registry::network_of_signature_chain(chain_id).ok_or_else(unknown)?;
            let action = HL_USER_SIGNED
                .iter()
                .find(|action| action.primary == typed.primary_type)
                .ok_or(KeyVaultError::rejected(PolicyRejection::UnknownPrimaryType))?;
            Ok(Rule {
                tier: SigningTier::Confirmed,
                chain_id,
                network: Some(network),
                primary: action.primary,
                fields: action.fields,
                // 先查网络配对，再查该 action 自己的字段约束
                checks: vec![check_hyperliquid_chain, action.check],
            })
        }
        // EIP-3009 授权能被嵌进任意一笔 `receiveWithAuthorization` 调用，JS 递入的一律不签（SIGLA-1500）
        ("USD Coin", _) => Err(KeyVaultError::rejected(PolicyRejection::ReservedForIntent)),
        _ => Err(unknown()),
    }
}

fn canonical_encode_type(primary: &str, fields: &[(&str, &str)]) -> String {
    let members = fields.iter().map(|(name, ty)| format!("{ty} {name}")).collect::<Vec<_>>().join(",");
    format!("{primary}({members})")
}

fn not_allowed() -> KeyVaultError {
    KeyVaultError::rejected(PolicyRejection::FieldNotAllowed)
}

/// 字段必须是精确等于 `expected` 的字符串。
fn require_str(message: &Message<'_>, name: &str, expected: &str) -> Result<(), KeyVaultError> {
    if message.str(name) == Some(expected) {
        Ok(())
    } else {
        Err(not_allowed())
    }
}

fn require_uint(message: &Message<'_>, name: &str, expected: u64) -> Result<(), KeyVaultError> {
    if message.uint(name) == Some(U256::from(expected)) {
        Ok(())
    } else {
        Err(not_allowed())
    }
}

const NO_NOTES: Result<Vec<PreviewNote>, KeyVaultError> = Ok(Vec::new());

/// `source`：mainnet = "a"、testnet = "b"（HL L1 phantom agent）。
fn check_agent(message: &Message<'_>) -> Result<Vec<PreviewNote>, KeyVaultError> {
    match message.str("source") {
        Some("a" | "b") => NO_NOTES,
        _ => Err(not_allowed()),
    }
}

/// `hyperliquidChain` 必须与 signatureChainId 配对（Mainnet ↔ 42161、Testnet ↔ 421614），挡跨网混签。
fn check_hyperliquid_chain(message: &Message<'_>) -> Result<Vec<PreviewNote>, KeyVaultError> {
    require_str(message, "hyperliquidChain", message.network()?.hyperliquid_chain())?;
    NO_NOTES
}

/// 只展示、不钉（资金留在用户名下；`TokenDelegate.validator` 原生无可信列表、`LinkStakingUser.user` 由确认面全长展示）。
fn display_only(_: &Message<'_>) -> Result<Vec<PreviewNote>, KeyVaultError> {
    NO_NOTES
}

/// `builder` = 本网 Sigla builder、`maxFeeRate` = `"0.05%"` 精确（父票决策 4）。
fn check_approve_builder_fee(message: &Message<'_>) -> Result<Vec<PreviewNote>, KeyVaultError> {
    let builder = message.str("builder").and_then(registry::parse_strict_address);
    if builder != Some(message.network()?.sigla_builder())
        || message.str("maxFeeRate") != Some(registry::SIGLA_BUILDER_MAX_FEE_RATE)
    {
        return Err(KeyVaultError::rejected(PolicyRejection::BuilderNotAllowed));
    }
    NO_NOTES
}

/// 本机金库静默档 agent 的名字（`contexts/account` 的 `agentAuthorizationName(now, "sigla-mobile")`）。
const MOBILE_AGENT_NAME: &str = "sigla-mobile";
/// `sigla-mobile` 从授权时刻起有效 180 天（`AGENT_AUTHORIZATION_DURATION_MS`）。
const MOBILE_AGENT_VALIDITY_MS: u64 = 180 * 24 * 60 * 60 * 1000;
/// 电脑设备 agent 有效期 = 设备会话有效期 30 天（`contexts/users` 的 `COMPUTER_SESSION_TTL_MS`，ADR-0207 §5）。
const DEVICE_AGENT_VALIDITY_MS: u64 = 30 * 24 * 60 * 60 * 1000;
/// 设备 agent 撤销 = 同名顶替到无人持有的地址，有效期最长 1 h：即便目标地址并非无人持有，也只换来 1 h 的交易权限。
/// 足够覆盖 server 串行中继（每条最多 3 次 × 60 s 确认，`agentRemovalRelay.ts`）× `MAX_BATCH_STEPS` 条。
const DEVICE_REMOVAL_MAX_VALIDITY_MS: u64 = 60 * 60 * 1000;
/// JS 取名时刻与原生签名时刻之间允许的时钟偏差。
const AGENT_CLOCK_TOLERANCE_MS: u64 = 10 * 60 * 1000;
const VALID_UNTIL_SEPARATOR: &str = " valid_until ";

/// `agentName` 的放行白名单（`valid_until` 后缀语义：
/// https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#approve-an-api-wallet）：
/// - `sigla-mobile valid_until <13 位>`，原生时钟 + 180 天 ± 10 min；
/// - `sigla-<6 位 base32 小写> valid_until <13 位>`，原生时钟 + 30 天 ± 10 min（电脑设备 agent）
///   或 (原生时钟, 原生时钟 + 1 h + 10 min]（撤销该设备 agent）。
///
/// - `<任意名字> valid_until <13 位>` + `agentAddress` = 零地址：(原生时钟, 原生时钟 + 1 h + 10 min] 内放行，撤销该名字
///   的 agent（API Wallets，SIGLA-1394）——零地址无人能签，这一步不授予任何交易权限。`sigla-bot` 除外（走 attestation）。
/// - `sigla-bot valid_until <13 位>`：**必须**附验签通过的 attestation（`context.bot`），`agentAddress` / 完整 `agentName` /
///   网络与 attestation 请求逐字相等，期限约束已在验签时按请求种类核过（`bot_authorization::verify`）。attestation 只给
///   `sigla-bot` 用：附了 attestation 的步骤签别的名字一律拒。
///
/// 一律要求带后缀：不带后缀的名字 HL 默认给 90 天（SIGLA-1700 mainnet 实测），撤销也不例外。
/// 除 `sigla-bot` 外 `agentAddress` 不钉（电脑 agent 在 Web 生成；撤销目标由手机生成），本机 / 外部的判定归原生壳。
fn agent_grant(message: &Message<'_>) -> Result<AgentGrant, KeyVaultError> {
    let reject = || KeyVaultError::rejected(PolicyRejection::AgentNotAllowed);
    let (name, digits) =
        message.str("agentName").and_then(|name| name.split_once(VALID_UNTIL_SEPARATOR)).ok_or_else(reject)?;
    if digits.len() != 13 || !digits.bytes().all(|b| b.is_ascii_digit()) {
        return Err(reject());
    }
    let valid_until: u64 = digits.parse().map_err(|_| reject())?;
    if name == BOT_AGENT_NAME {
        let bot = message.context.bot.ok_or_else(reject)?;
        let agent = message.str("agentAddress").and_then(registry::parse_strict_address);
        if agent != Some(bot.agent_address)
            || message.str("agentName") != Some(bot.agent_name.as_str())
            || message.network != Some(bot.network)
        {
            return Err(reject());
        }
        return Ok(AgentGrant::Bot { kind: bot.kind, valid_until_ms: bot.valid_until_ms });
    }
    if message.context.bot.is_some() {
        return Err(reject());
    }
    let now = message.context.now_ms;
    let removal_limit = now.saturating_add(DEVICE_REMOVAL_MAX_VALIDITY_MS + AGENT_CLOCK_TOLERANCE_MS);
    let short_lived = valid_until > now && valid_until <= removal_limit;
    if message.str("agentAddress").and_then(registry::parse_strict_address) == Some(Address::ZERO) {
        return if short_lived && is_removable_agent_name(name) {
            Ok(AgentGrant::Removal { name: name.to_owned() })
        } else {
            Err(reject())
        };
    }
    let within = |validity: u64| {
        now.checked_add(validity).is_some_and(|expected| valid_until.abs_diff(expected) <= AGENT_CLOCK_TOLERANCE_MS)
    };
    if name == MOBILE_AGENT_NAME {
        return if within(MOBILE_AGENT_VALIDITY_MS) { Ok(AgentGrant::Mobile) } else { Err(reject()) };
    }
    if !is_device_agent_name(name) {
        return Err(reject());
    }
    if within(DEVICE_AGENT_VALIDITY_MS) {
        return Ok(AgentGrant::Device { name: name.to_owned(), valid_until_ms: valid_until });
    }
    if short_lived {
        return Ok(AgentGrant::DeviceRemoval { name: name.to_owned() });
    }
    Err(reject())
}

/// 撤销目标的名字：非空、不超过 HL 名字长度上限附近的 64 个字符、不含控制字符（确认面逐字展示，不让换行 / 双向控制符
/// 伪造版面），也不能再嵌一个 ` valid_until ` 后缀。
fn is_removable_agent_name(name: &str) -> bool {
    !name.is_empty()
        && name.chars().count() <= 64
        && !name.chars().any(|c| c.is_control() || is_bidi_control(c))
        && !name.contains(VALID_UNTIL_SEPARATOR.trim())
}

/// Unicode 双向控制符（U+061C、U+200E/F、U+202A–202E、U+2066–2069）：能让确认面上的名字倒着显示。
fn is_bidi_control(c: char) -> bool {
    matches!(c, '\u{061C}' | '\u{200E}' | '\u{200F}' | '\u{202A}'..='\u{202E}' | '\u{2066}'..='\u{2069}')
}

/// `^sigla-[a-z2-7]{6}$`（RFC 4648 base32 小写字母表，`contexts/users` 的 `DEVICE_AGENT_NAME_PATTERN`）。
fn is_device_agent_name(name: &str) -> bool {
    name.strip_prefix("sigla-").is_some_and(|suffix| {
        suffix.len() == 6 && suffix.bytes().all(|b| b.is_ascii_lowercase() || (b'2'..=b'7').contains(&b))
    })
}

fn check_approve_agent(message: &Message<'_>) -> Result<Vec<PreviewNote>, KeyVaultError> {
    match agent_grant(message)? {
        AgentGrant::Removal { .. } => Ok(vec![PreviewNote::AgentRemoval]),
        _ => NO_NOTES,
    }
}

/// 收款方字段的严格地址格式（非法即 `DestinationBlocked`）。
fn destination_of(message: &Message<'_>, name: &str) -> Result<Address, KeyVaultError> {
    message
        .str(name)
        .and_then(registry::parse_strict_address)
        .ok_or(KeyVaultError::rejected(PolicyRejection::DestinationBlocked))
}

/// 收款方过硬拦截清单（`registry::is_blocked_destination`）。
fn check_not_blocked(message: &Message<'_>, destination: &Address) -> Result<(), KeyVaultError> {
    if registry::is_blocked_destination(destination, &message.context.signer) {
        return Err(KeyVaultError::rejected(PolicyRejection::DestinationBlocked));
    }
    Ok(())
}

/// `Withdraw` / `SpotSend`：`destination` 过硬拦截清单。
fn check_destination_field(message: &Message<'_>) -> Result<Vec<PreviewNote>, KeyVaultError> {
    check_not_blocked(message, &destination_of(message, "destination")?)?;
    NO_NOTES
}

/// `fromSubAccount` = `""`（我方无 sub-account 能力）。`destination` 为 system address = Core→EVM（到账签名者自己的
/// HyperEVM 地址，HL 按发送方记账），此时要求 `sourceDex` = `destinationDex` = `"spot"`；否则是 Core 内转，过硬拦截清单。
/// https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/hyperevm/hypercore-less-than-greater-than-hyperevm-transfers
fn check_send_asset(message: &Message<'_>) -> Result<Vec<PreviewNote>, KeyVaultError> {
    require_str(message, "fromSubAccount", "")?;
    let destination = destination_of(message, "destination")?;
    if registry::is_hypercore_system_address(&destination) {
        require_str(message, "sourceDex", "spot")?;
        require_str(message, "destinationDex", "spot")?;
        return Ok(vec![PreviewNote::OwnHyperEvmDestination]);
    }
    check_not_blocked(message, &destination)?;
    NO_NOTES
}

/// CCTP 提现（`contexts/funds` `FundingRoute` 的 withdraw 腿）：除金额、收款方与 `sourceDex` 外全部钉死——
/// `token` = `"USDC"`、`addressEncoding` = `"hex"`、`destinationChainId` = 3（Arbitrum 的 CCTP domain）、
/// `gasLimit` = 200000、`data` = `"0x"`；`sourceDex` ∈ {`"spot"`（统一账户）, `""`（分离账户）}；`destinationRecipient` 过硬拦截清单。
fn check_send_to_evm_with_data(message: &Message<'_>) -> Result<Vec<PreviewNote>, KeyVaultError> {
    require_str(message, "token", "USDC")?;
    require_str(message, "addressEncoding", "hex")?;
    require_uint(message, "destinationChainId", 3)?;
    require_uint(message, "gasLimit", 200_000)?;
    require_str(message, "data", "0x")?;
    if !matches!(message.str("sourceDex"), Some("spot" | "")) {
        return Err(not_allowed());
    }
    check_not_blocked(message, &destination_of(message, "destinationRecipient")?)?;
    NO_NOTES
}

/// 账户模式切换只能改签名者自己：`user` = 签名者、`abstraction` ∈ {`unifiedAccount`, `portfolioMargin`, `disabled`}。
fn check_user_set_abstraction(message: &Message<'_>) -> Result<Vec<PreviewNote>, KeyVaultError> {
    let user = message.str("user").and_then(registry::parse_strict_address);
    if user != Some(message.context.signer) {
        return Err(not_allowed());
    }
    if !matches!(message.str("abstraction"), Some("unifiedAccount" | "portfolioMargin" | "disabled")) {
        return Err(not_allowed());
    }
    NO_NOTES
}

fn json_uint(value: &Value) -> Option<U256> {
    match value {
        Value::Number(n) => n.as_u64().map(U256::from),
        Value::String(s) => s.parse::<U256>().ok(),
        _ => None,
    }
}

/// 确认面展示形态：原生 view 逐字渲染（SIGLA-1502）。20 字节地址一律 EIP-55 校验和（HL 的 `string` 型地址字段多为小写原文，
/// 展示形态不影响签名——digest 按原文编码）；其余字符串原样，数字 / 布尔取 JSON 文本。
fn render(value: &Value) -> String {
    match value {
        Value::String(s) => display_address(s).unwrap_or_else(|| s.clone()),
        other => other.to_string(),
    }
}

/// 恰为 `0x` + 40 位十六进制才算地址；`0x` 空串、bytes32、`USDC:0x…` 之类原样返回 None。
fn display_address(s: &str) -> Option<String> {
    let hex = s.strip_prefix("0x")?;
    if hex.len() != 40 || !hex.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    s.parse::<Address>().ok().map(|address| address.to_checksum(None))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 文案目录的 `scopeDuration180Days` / `scopeDuration30Days` 是编译期固定文案：策略里的有效期变了，
    /// 这里先红，提醒同步改 16 份 locale（ADR-0178 决策 7，SIGLA-2094）。
    #[test]
    fn scope_duration_copy_matches_policy_validity() {
        assert_eq!(MOBILE_AGENT_VALIDITY_MS, 180 * 24 * 60 * 60 * 1000);
        assert_eq!(DEVICE_AGENT_VALIDITY_MS, 30 * 24 * 60 * 60 * 1000);
    }
}
