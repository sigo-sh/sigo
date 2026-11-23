//! 原子批签（SIGLA-1500，父票 SIGLA-1492 决策 3 / 16）：`prepare_batch` → 原生确认面 → `sign_batch` 两段。
//!
//! - `prepare_batch` 收整批**完整** payload，逐步过策略、定下每步待签 digest 与确认面 preview；任一步拒 ⇒ 整批拒。
//!   不碰私钥（读私钥要过 user presence，确认面必须先于它）。
//! - 结果是不透明句柄 `PreparedBatch`：待签内容只住在 Rust 里，`sign_batch` 只收句柄 + key blob，
//!   **没有可传入新内容的参数**——prepare 之后改 payload 在物理上无从送达。
//! - `sign_batch` 只签 prepare 时定下的内容，签完整批才返回（任一步失败不交出任何签名）；句柄一次性、
//!   有效期 `PREPARED_BATCH_TTL_MS`，key 的地址 / 角色必须与 prepare 时一致。
//!
//! 已签的后续步骤在前一步广播失败时仍然有效：内容已钉死且用户刚在原生面看过（父票决策 16 接受）。

use std::sync::{Arc, Mutex};

use alloy_consensus::{SignableTransaction, TxEip1559};
use alloy_primitives::{Address, B256};

use crate::error::KeyVaultError;
use crate::key::{KeyRole, VaultKey};
use crate::policy::bot_authorization::{self, AttestationContext};
use crate::policy::cctp::{self, AuthorizationSeed, CctpDepositIntent, PreparedCctpDeposit};
use crate::policy::evm::{self, EvmTransactionRequest};
use crate::policy::registry::Network;
use crate::policy::siwe::{self, LoginEnvironment};
use crate::policy::summary::{self, BatchSummary, RiskTier};
use crate::policy::typed_data::{AgentGrant, UserAction};
use crate::policy::{self, typed_data, PairingLoginSummary, PairingTradingGrant, PreviewNote, SigningPreview};
use crate::SignedEvmTransaction;

/// 一批最多几步（开启交易 = approveAgent + approveBuilderFee，Bot 委托授权 = 附 attestation 的 approveAgent [+ approveBuilderFee]，CCTP 入金一步，扫码登录 ≤ 3 步，设备 agent 撤销 ≤ 4 条）。
pub const MAX_BATCH_STEPS: usize = 4;

/// prepare 到 sign 之间允许的最长时间（毫秒）：覆盖用户读确认面 + user presence。超时即重新确认。
pub const PREPARED_BATCH_TTL_MS: u64 = 5 * 60 * 1000;

/// 批内一步：完整 payload，没有收 digest 的变体。
#[derive(Clone, Debug, uniffi::Enum)]
pub enum BatchStep {
    /// EIP-712 typed data JSON（HL user-signed action 等，`ReceiveWithAuthorization` 除外）。
    TypedData { typed_data_json: String },
    /// 完整 unsigned EIP-1559 交易（含 nonce / gas 三项 / chainId）。
    EvmTransaction { transaction: EvmTransactionRequest },
    /// CCTP 入金意图：授权与 calldata 由原生组装，产出一笔已签交易。
    CctpDepositIntent { intent: CctpDepositIntent },
    /// Sigla 用户登录 SIWE 原文（SIGLA-1630）：只放行本构建环境的规范登录挑战，签 EIP-191 digest。只能是一批的第一步，
    /// 后面至多跟电脑设备 agent 授权 + builder fee（ADR-0207 §4，组合规则见 `check_composition`）。
    /// `environment` 由壳从原生配置填（JS 无从指定）；`request_id` 是调用方将要兑换的挑战 ID，原文必须与之相符。
    SiweLogin { message: String, request_id: String, environment: LoginEnvironment },
    /// Sigla Bot 委托授权（SIGLA-1828，ADR-0188 §2.4 步骤 3 / 4）：`approveAgent`（`sigla-bot valid_until <ms>`）的 typed data JSON，
    /// 附服务端签发的 `BotAgentAuthorization` 请求原文（JSON）与它的 EIP-712 attestation 签名（`0x` + 130 hex）。原生验签
    /// （签发地址 ∈ 按网络登记表）并逐字核对后才放行；只能是一批的第一步，后面至多跟 `approveBuilderFee`（同网）。
    BotAgentApproval { typed_data_json: String, authorization_json: String, attestation: String },
}

/// 确认面要渲染的一步：preview + 这一步签名所绑定的 digest（0x hex）。
/// typed data 为 EIP-712 digest；EVM 交易为交易签名哈希；CCTP 意图为 EIP-3009 授权 digest——
/// 其后的交易内容除授权签名外在 prepare 时已全部定死，签名确定性（RFC 6979）故整笔交易随之唯一确定。
#[derive(Clone, Debug, PartialEq, Eq, uniffi::Record)]
pub struct PreparedStep {
    pub preview: SigningPreview,
    pub digest: String,
}

/// 一步的签名结果，与 `BatchStep` 一一对应、同序。
#[derive(Clone, Debug, PartialEq, Eq, uniffi::Enum)]
pub enum StepSignature {
    /// 65 B `r ‖ s ‖ v`（v ∈ {27, 28}）。
    TypedData { signature: Vec<u8> },
    /// 已签名交易（EVM 交易步骤与 CCTP 意图步骤都落在这里）。
    EvmTransaction { transaction: SignedEvmTransaction },
    /// 65 B `r ‖ s ‖ v`（v ∈ {27, 28}）：EIP-191 `personal_sign`（SIWE 登录步骤）。
    PersonalMessage { signature: Vec<u8> },
}

/// prepare 定下的待签内容（只住在 Rust 里）。`PreparedStep.digest` 是给确认面看的副本，签名只读这里。
enum Payload {
    TypedData(B256),
    EvmTransaction(TxEip1559),
    CctpDeposit(Box<PreparedCctpDeposit>),
    /// 登录原文的 EIP-191 digest + 挑战到期时刻（签名时再核：确认面上停留到挑战过期即作废，不签出注定被拒的签名）。
    PersonalMessage {
        digest: B256,
        expires_at_ms: u64,
    },
}

/// 预备好的批次：不透明句柄。外语言只能读 `steps()` 渲染确认面，再原样交回 `sign_batch`。
#[derive(uniffi::Object)]
pub struct PreparedBatch {
    signer: Address,
    role: KeyRole,
    prepared_at_ms: u64,
    steps: Vec<PreparedStep>,
    /// 签一次即取走：一次确认只换一次签名。
    payloads: Mutex<Option<Vec<Payload>>>,
}

#[uniffi::export]
impl PreparedBatch {
    /// 确认面要渲染的全部步骤（同序）。
    pub fn steps(&self) -> Vec<PreparedStep> {
        self.steps.clone()
    }

    /// 整批意图摘要（ADR-0250 §4）：风险档取各步最高档，`steps` 是各步意图（同序）。由 Rust 从签名内容推出。
    pub fn batch_summary(&self) -> BatchSummary {
        summary::batch_summary(self.steps.iter().map(|step| step.preview.summary.as_ref()))
    }

    /// prepare 时的签名者地址（EIP-55）。
    pub fn signer_address(&self) -> String {
        self.signer.to_checksum(None)
    }
}

impl std::fmt::Debug for PreparedBatch {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("PreparedBatch")
            .field("signer", &self.signer)
            .field("steps", &self.steps)
            .finish_non_exhaustive()
    }
}

/// prepare 的外部输入：签名时刻的原生时钟 + CCTP 授权 nonce 来源。生产路径见 `lib.rs`。
pub struct PrepareContext<'a> {
    pub now_ms: u64,
    /// 每个 CCTP 意图步骤调一次，取一个 bytes32 授权 nonce。
    pub authorization_nonce: &'a dyn Fn() -> B256,
    /// SIWE 登录步骤的设备时钟容忍度（生产 = `siwe::CLOCK_SKEW_MS`；样本对拍取 0，与服务端同口径判时效）。
    pub login_clock_skew_ms: u64,
    /// Bot 授权 attestation 的按网络登记表（生产 = `Network::bot_attesters`；测试注入测试 key 的地址）。
    pub bot_attesters: &'a dyn Fn(Network) -> Vec<Address>,
}

pub fn prepare(
    signer: Address,
    role: KeyRole,
    steps: Vec<BatchStep>,
    context: PrepareContext<'_>,
) -> Result<Arc<PreparedBatch>, KeyVaultError> {
    if steps.is_empty() || steps.len() > MAX_BATCH_STEPS {
        return Err(KeyVaultError::InvalidBatch { msg: format!("batch must have 1..={MAX_BATCH_STEPS} steps") });
    }
    let mut prepared = Vec::with_capacity(steps.len());
    let mut payloads = Vec::with_capacity(steps.len());
    let mut kinds = Vec::with_capacity(steps.len());
    for step in &steps {
        let (preview, digest, payload, kind) = match step {
            BatchStep::TypedData { typed_data_json } => {
                let context = typed_data::EvaluationContext { signer, now_ms: context.now_ms, bot: None };
                let approved = typed_data::evaluate(context, typed_data_json)?;
                let kind = StepKind::TypedData { network: approved.network, action: approved.action };
                (approved.preview, approved.digest, Payload::TypedData(approved.digest), kind)
            }
            BatchStep::BotAgentApproval { typed_data_json, authorization_json, attestation } => {
                let attestation_context =
                    AttestationContext { signer, now_ms: context.now_ms, attesters: context.bot_attesters };
                let bot = bot_authorization::verify(&attestation_context, authorization_json, attestation)?;
                let evaluation = typed_data::EvaluationContext { signer, now_ms: context.now_ms, bot: Some(&bot) };
                let mut approved = typed_data::evaluate(evaluation, typed_data_json)?;
                // attestation 只为 `approveAgent` 背书：别的 primaryType 带着它来一律拒
                let UserAction::ApproveAgent(AgentGrant::Bot { kind, valid_until_ms }) = approved.action else {
                    return Err(KeyVaultError::rejected(crate::error::PolicyRejection::AgentNotAllowed));
                };
                approved.preview.notes.push(PreviewNote::BotAgentAuthorization { kind, valid_until_ms });
                let kind = StepKind::Bot { network: bot.network, kind };
                (approved.preview, approved.digest, Payload::TypedData(approved.digest), kind)
            }
            BatchStep::EvmTransaction { transaction } => {
                let approved = evm::evaluate(transaction)?;
                let digest = approved.tx.signature_hash();
                (approved.preview, digest, Payload::EvmTransaction(approved.tx), StepKind::Other)
            }
            BatchStep::CctpDepositIntent { intent } => {
                let seed =
                    AuthorizationSeed { now_secs: context.now_ms / 1000, nonce: (context.authorization_nonce)() };
                let deposit = cctp::prepare(signer, intent, seed)?;
                let digest = deposit.authorization_digest;
                (deposit.preview.clone(), digest, Payload::CctpDeposit(Box::new(deposit)), StepKind::Other)
            }
            BatchStep::SiweLogin { message, request_id, environment } => {
                let login = siwe::LoginContext {
                    signer,
                    environment: *environment,
                    request_id,
                    now_ms: context.now_ms,
                    clock_skew_ms: context.login_clock_skew_ms,
                };
                let approved = siwe::evaluate(login, message)?;
                let payload =
                    Payload::PersonalMessage { digest: approved.digest, expires_at_ms: approved.expires_at_ms };
                (approved.preview, approved.digest, payload, StepKind::Login(*environment))
            }
        };
        policy::ensure_role_allows(role, preview.tier)?;
        prepared.push(PreparedStep { preview, digest: digest.to_string() });
        payloads.push(payload);
        kinds.push(kind);
    }
    check_composition(&kinds, &prepared)?;
    if let Some(summary) = pairing_login(signer, &kinds, &prepared) {
        prepared[0].preview.notes.push(PreviewNote::PairingLogin { summary });
    }
    Ok(Arc::new(PreparedBatch {
        signer,
        role,
        prepared_at_ms: context.now_ms,
        steps: prepared,
        payloads: Mutex::new(Some(payloads)),
    }))
}

/// 组合规则只关心的步骤语义（逐步策略已放行之后）。
enum StepKind {
    Login(LoginEnvironment),
    /// 附 attestation 的 Bot 委托授权（`BatchStep::BotAgentApproval`）。
    Bot {
        network: Network,
        kind: bot_authorization::BotAuthorizationKind,
    },
    TypedData {
        network: Option<Network>,
        action: UserAction,
    },
    Other,
}

impl StepKind {
    fn is_removal(&self) -> bool {
        matches!(
            self,
            StepKind::TypedData {
                action: UserAction::ApproveAgent(AgentGrant::DeviceRemoval { .. } | AgentGrant::Removal { .. }),
                ..
            }
        )
    }
}

fn invalid(msg: &str) -> KeyVaultError {
    KeyVaultError::InvalidBatch { msg: msg.to_owned() }
}

/// 批签组合规则（ADR-0207 §4 §6）：逐步策略之外，再按整批的形状放行。
///
/// - 含登录步骤 ⇒ 只能是扫码配对一批签完的三种形状之一：`[siweLogin]` · `[siweLogin, approveAgent]` ·
///   `[siweLogin, approveAgent, approveBuilderFee]`，且 `approveAgent` 必须是电脑设备 agent（`sigla-<6 位>`，30 天），
///   两步 HL action 的网络必须与登录挑战的构建环境一致（testnet 包的登录不顺带授权 mainnet agent）。
/// - 含设备 agent 撤销 ⇒ 整批只能是撤销（「Log out all computers」一次预签全部 removal），同网络、名字互不相同。
/// - 含 Bot 委托授权 ⇒ 只能是 `[bot]` 或 `[bot 激活 / 续签, approveBuilderFee]`（同网，ADR-0188 §2.4 步骤 3：builder fee 未批时
///   同批追加）；撤销只能单独签。
/// - 其余（通用）批次：风险档 ≥ `FundsOut` 的步骤**至多一步**（SIGLA-2116）。原生确认面首屏只展开最高风险的那一步，
///   其余步骤只列标题——第二笔资金外流 / 授权的金额与地址首屏不可见，违背所见即所签，故在信任根上整批拒。
///   撤销批是唯一例外：多步同为 `GrantOrIrreversible`，但方向只减权限。开启交易 `approveAgent` + `approveBuilderFee`、
///   CCTP 入金等合法形状均只含 ≤ 1 步高风险，不受影响。
fn check_composition(kinds: &[StepKind], steps: &[PreparedStep]) -> Result<(), KeyVaultError> {
    if let Some(StepKind::Bot { network, kind }) = kinds.first() {
        let builder_fee_ok = |step: &StepKind| matches!(step, StepKind::TypedData { network: Some(n), action: UserAction::ApproveBuilderFee } if n == network);
        let shape_ok = match kinds {
            [_] => true,
            [_, second] => *kind != bot_authorization::BotAuthorizationKind::Revoke && builder_fee_ok(second),
            _ => false,
        };
        return if shape_ok {
            Ok(())
        } else {
            Err(invalid("a bot authorization batch must be botAgentApproval [+ approveBuilderFee] on its network"))
        };
    }
    if kinds.iter().any(|kind| matches!(kind, StepKind::Bot { .. })) {
        return Err(invalid("a bot authorization step must be the first step of its batch"));
    }
    if let Some(StepKind::Login(environment)) = kinds.first() {
        let network = match environment {
            LoginEnvironment::Testnet => Network::Testnet,
            LoginEnvironment::Mainnet => Network::Mainnet,
        };
        let follows = |index: usize, wanted: fn(&UserAction) -> bool| match &kinds[index] {
            StepKind::TypedData { network: Some(n), action } => *n == network && wanted(action),
            _ => false,
        };
        let shape_ok = kinds.len() <= 3
            && (kinds.len() < 2 || follows(1, |a| matches!(a, UserAction::ApproveAgent(AgentGrant::Device { .. }))))
            && (kinds.len() < 3 || follows(2, |a| matches!(a, UserAction::ApproveBuilderFee)));
        return if shape_ok {
            Ok(())
        } else {
            Err(invalid("a login batch must be siweLogin [+ device approveAgent [+ approveBuilderFee]] on its network"))
        };
    }
    if kinds.iter().any(|kind| matches!(kind, StepKind::Login(_))) {
        return Err(invalid("a login step must be the first step of its batch"));
    }
    if kinds.iter().any(StepKind::is_removal) {
        let mut names = Vec::with_capacity(kinds.len());
        let mut networks = Vec::with_capacity(kinds.len());
        for kind in kinds {
            match kind {
                StepKind::TypedData {
                    network: Some(network),
                    action: UserAction::ApproveAgent(AgentGrant::DeviceRemoval { name } | AgentGrant::Removal { name }),
                } => {
                    names.push(name.as_str());
                    networks.push(*network);
                }
                _ => return Err(invalid("a device agent removal batch must contain only removals")),
            }
        }
        let distinct = names.iter().enumerate().all(|(i, name)| !names[..i].contains(name));
        if !distinct || networks.windows(2).any(|pair| pair[0] != pair[1]) {
            return Err(invalid("device agent removals must target distinct names on one network"));
        }
        return Ok(());
    }
    // 静默档（`Agent`）无摘要，不进确认面，按 Low 计
    let elevated = steps
        .iter()
        .filter(|step| step.preview.summary.as_ref().is_some_and(|summary| summary.risk >= RiskTier::FundsOut))
        .count();
    if elevated > 1 {
        return Err(invalid("a batch may contain at most one funds-out or grant step"));
    }
    Ok(())
}

/// 已过组合规则的登录批 ⇒ 配对登录摘要（ADR-0208 §3）。只读签名内容：签名者、设备 agent 的地址 / 名字 / 到期、是否带 builder fee。
fn pairing_login(signer: Address, kinds: &[StepKind], steps: &[PreparedStep]) -> Option<PairingLoginSummary> {
    if !matches!(kinds.first(), Some(StepKind::Login(_))) {
        return None;
    }
    let trading = match (kinds.get(1), steps.get(1)) {
        (
            Some(StepKind::TypedData {
                action: UserAction::ApproveAgent(AgentGrant::Device { name, valid_until_ms }),
                ..
            }),
            Some(step),
        ) => {
            // `approveAgent` 的规范结构必含 agentAddress（typed_data 已逐字比对）；万一缺了就不给摘要，原生按普通样式展示
            let address = step.preview.fields.iter().find(|field| field.name == "agentAddress")?;
            Some(PairingTradingGrant {
                agent_address: address.value.clone(),
                agent_name: name.clone(),
                valid_until_ms: *valid_until_ms,
                builder_fee: matches!(
                    kinds.get(2),
                    Some(StepKind::TypedData { action: UserAction::ApproveBuilderFee, .. })
                ),
            })
        }
        _ => None,
    };
    Some(PairingLoginSummary { account: signer.to_checksum(None), trading })
}

pub fn sign(prepared: &PreparedBatch, key: &VaultKey, now_ms: u64) -> Result<Vec<StepSignature>, KeyVaultError> {
    // 先取走再校验：任何一次签名尝试（含失败）都作废该句柄
    let payloads = prepared.payloads.lock().map_err(|_| KeyVaultError::SigningFailed)?.take();
    let payloads = payloads.ok_or(KeyVaultError::BatchConsumed)?;
    let age = now_ms.checked_sub(prepared.prepared_at_ms).ok_or(KeyVaultError::BatchExpired)?;
    if age > PREPARED_BATCH_TTL_MS {
        return Err(KeyVaultError::BatchExpired);
    }
    if key.address() != prepared.signer || key.role() != prepared.role {
        return Err(KeyVaultError::SignerMismatch);
    }
    if payloads
        .iter()
        .any(|payload| matches!(payload, Payload::PersonalMessage { expires_at_ms, .. } if now_ms >= *expires_at_ms))
    {
        return Err(KeyVaultError::rejected(crate::error::PolicyRejection::LoginExpired));
    }
    payloads
        .iter()
        .map(|payload| match payload {
            Payload::TypedData(digest) => {
                Ok(StepSignature::TypedData { signature: crate::sign_digest(key, digest)?.as_bytes().to_vec() })
            }
            Payload::EvmTransaction(tx) => {
                Ok(StepSignature::EvmTransaction { transaction: crate::sign_transaction(key, tx.clone())? })
            }
            Payload::CctpDeposit(deposit) => {
                let authorization = crate::sign_digest(key, &deposit.authorization_digest)?;
                Ok(StepSignature::EvmTransaction {
                    transaction: crate::sign_transaction(key, deposit.assemble(&authorization))?,
                })
            }
            Payload::PersonalMessage { digest, .. } => {
                Ok(StepSignature::PersonalMessage { signature: crate::sign_digest(key, digest)?.as_bytes().to_vec() })
            }
        })
        .collect()
}
