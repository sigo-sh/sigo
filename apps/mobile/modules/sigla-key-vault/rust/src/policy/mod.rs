//! 签名策略三档（ADR-0177 决策 3）。原生内置、JS 不可扩展；表外一律拒签。
//!
//! 档位由**内容**决定（typed data 的 domain / primaryType、交易的链与目标），再与 key 自带的角色核对：
//! `Master` key 只签确认档与 EVM 交易档，`Silent` key 只签静默档——同一把 key 永不跨档。

pub mod bot_authorization;
pub mod cctp;
pub mod evm;
pub mod registry;
pub mod siwe;
pub mod summary;
pub mod typed_data;

use crate::error::{KeyVaultError, PolicyRejection};
use crate::key::KeyRole;
pub use summary::PreviewSummary;

/// 与 `contexts/wallet` 的 `SigningTier` 同名同值域：`confirmed` / `silent` / `evmTransaction`。
#[derive(Clone, Copy, Debug, PartialEq, Eq, uniffi::Enum)]
pub enum SigningTier {
    Confirmed,
    Silent,
    EvmTransaction,
}

/// 原生确认面要展示的解码结果。字段名与值都是原始形态（文案 / 本地化归壳）。
#[derive(Clone, Debug, PartialEq, Eq, uniffi::Record)]
pub struct SigningPreview {
    pub tier: SigningTier,
    /// typed data 为 primaryType 原文；EVM 交易为白名单规则名（如 `usdcBridgeDeposit`）。
    pub action: String,
    pub chain_id: u64,
    pub fields: Vec<PreviewField>,
    /// 策略评估时得出、原生确认面要据此改写展示的判定（字段原文之外的语义）。
    pub notes: Vec<PreviewNote>,
    /// 意图摘要（ADR-0250 §4）：原生确认窗首屏的唯一信息源。静默档（不进确认面）为 None，其余档恒有。
    pub summary: Option<PreviewSummary>,
}

/// 原生确认面的判定标记。只由策略在放行时给出，JS 无从注入。
#[derive(Clone, Debug, PartialEq, Eq, uniffi::Enum)]
pub enum PreviewNote {
    /// `SendAsset` 的目的地是 HyperCore system address（`sourceDex` = `destinationDex` = `"spot"`）：
    /// 资产转到签名者**自己的** HyperEVM 地址，确认面应写「转到自己的 HyperEVM 地址」而不是展示 system address 当收款方。
    OwnHyperEvmDestination,
    /// 整批是扫码配对登录（ADR-0208 §3）：`siweLogin` [+ 设备 `approveAgent` 30 天] [+ `approveBuilderFee`]。只挂在登录步骤上，
    /// 原生面据此换成配对样式一屏；首屏摘要只取这里（全部由 Rust 从签名内容推出），签名全字段仍在各步 `fields` 里。
    /// 本机自己的 users 登录（`[siweLogin]`）与未入金的配对批逐字节相同、同样带这个标记——原生只在同时收到 JS 递入的
    /// 配对上下文时才按配对样式展示，否则按普通样式。
    PairingLogin { summary: PairingLoginSummary },
    /// 这一步是 Sigla Bot 委托授权（`approveAgent` 到 `sigla-bot`，SIGLA-1828），且服务端 attestation 已验签通过、地址 / 名字 /
    /// 网络与请求逐字相等。原生面据此换 bot 专属文案（「授权 Sigla Bot 代你下单 · 不能提现或转账 · 到期 <日期>」/ 撤销文案），
    /// 不以原始地址作主信息（ADR-0188 §2.4 步骤 5）。验签不过根本到不了确认面——没有降级成「外部设备」的路径。
    BotAgentAuthorization { kind: bot_authorization::BotAuthorizationKind, valid_until_ms: u64 },
    /// 这一步是撤销：同名 `approveAgent` 指向零地址（SIGLA-1394）。原生面据此把标题换成「移除交易密钥」、agent 地址行标
    /// 「无人——移除这把密钥」，不按「授权外部设备」警示（零地址无人能签，这一步不授予任何交易权限）。
    AgentRemoval,
}

/// 配对登录首屏摘要：登录哪个账户、是否同时授权电脑交易。电脑名 / 位置 / 网络 / 顶替对象不在这里——那是 JS 递入的
/// 非签名上下文，原生面另行标注来源，Rust 不为其背书。
#[derive(Clone, Debug, PartialEq, Eq, uniffi::Record)]
pub struct PairingLoginSummary {
    /// 签名者（EIP-55）。
    pub account: String,
    /// 未入金的批只有 `siweLogin`：None（入金后再在电脑上开启交易）。
    pub trading: Option<PairingTradingGrant>,
}

/// 登录批里授权给电脑的设备 agent（策略已钉：`sigla-<6 位>` + 原生时钟 30 天 ± 10 min，与登录同网）。
#[derive(Clone, Debug, PartialEq, Eq, uniffi::Record)]
pub struct PairingTradingGrant {
    /// EIP-55。
    pub agent_address: String,
    /// 去掉 ` valid_until` 后缀的名字：同名即顶替该名下的旧电脑（原生面据此核对 JS 报来的顶替对象）。
    pub agent_name: String,
    pub valid_until_ms: u64,
    /// 同批签了 Sigla builder fee（`0.05%`，策略已钉）。
    pub builder_fee: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, uniffi::Record)]
pub struct PreviewField {
    pub name: String,
    pub value: String,
}

pub(crate) fn preview_field(name: &str, value: String) -> PreviewField {
    PreviewField { name: name.to_owned(), value }
}

/// 跨档闸：内容档位必须落在 key 角色允许的档位里。
pub fn ensure_role_allows(role: KeyRole, tier: SigningTier) -> Result<(), KeyVaultError> {
    let allowed = match role {
        KeyRole::Master => matches!(tier, SigningTier::Confirmed | SigningTier::EvmTransaction),
        KeyRole::Silent => tier == SigningTier::Silent,
    };
    if allowed {
        Ok(())
    } else {
        Err(KeyVaultError::rejected(PolicyRejection::CrossTier))
    }
}
