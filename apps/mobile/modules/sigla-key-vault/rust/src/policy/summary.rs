//! 意图摘要 `PreviewSummary`（ADR-0250 §3 §4，SIGLA-2094）：原生确认窗首屏的唯一信息源。
//!
//! 全部由 Rust 从**签名内容**推出——意图类型、人类可读金额 + 单位、流向两端、目的地址（EIP-55）、风险档。
//! base units（USDC 6 位、HYPE 8 位 / 18 位 wei）→ 十进制字符串的换算只在这里做，原生端不做任何金融算术，
//! 也不从 JS 取摘要（被攻破的 JS 可以展示 A、签 B，ADR-0178 L-1）。原生端按 [`IntentKind`] 查编译期文案，
//! 不做字符串插值：标题是固定文案，金额 / 地址各自是独立 label。
//!
//! 刻意不含「Network fee / You receive」：HL 官方文档没有写明提现费用（bridge2 / fees / how-to-start-trading
//! 三页均无金额与扣收口径，仅「may be small gas fees」），Rust 也无法从签名内容或协议常量推出，故不显示（票面要求）。
//! https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/bridge2

use alloy_primitives::{Address, U256};

/// 意图类型：一个值对应文案目录里的一组固定文案（标题 / CTA / scope 行 / 警示）。
/// 穷尽枚举：放行表新增动作而不补意图，`summary` 构造点编译不过。
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, uniffi::Enum)]
pub enum IntentKind {
    /// Sigla 用户登录（SIWE）。
    SignIn,
    /// 创建 / 添加账户并登录 Sigla（SIG-232，ADR-0362）：建号确认面，不对应任何签名内容；确认即签发登录预授权。
    CreateAccountAndSignIn,
    /// 本机开启交易：授权 `sigla-mobile` 静默档 agent。
    EnableTrading,
    /// 授权另一台设备（电脑）的 agent 交易。
    AuthorizeDeviceAgent,
    /// 授权 / 续签 Sigla Bot。
    AuthorizeBot,
    /// 关闭 Sigla Bot 交易。
    RevokeBot,
    /// 移除一把 named agent（同名顶替到零地址）。
    RemoveAgent,
    ApproveBuilderFee,
    /// HL `withdraw3`：USDC 提到 Arbitrum。
    WithdrawUsdc,
    /// HL `sendToEvmWithData`：USDC 经 CCTP 提到 Arbitrum。
    WithdrawUsdcCctp,
    /// `spotSend` 到他人地址。
    SendSpotToken,
    /// `sendAsset` 到他人地址。
    SendAsset,
    /// `sendAsset` 到 HyperCore system address = 转到自己的 HyperEVM 地址。
    TransferToOwnHyperEvm,
    /// Perps ↔ Spot 划转（方向见 `from` / `to`）。
    TransferBetweenPerpsAndSpot,
    StakingDeposit,
    StakingWithdraw,
    Delegate,
    Undelegate,
    LinkStakingAccount,
    ChangeAccountMode,
    /// Arbitrum → Hyperliquid 入金（legacy bridge 或 CCTP）。
    DepositUsdc,
    ApproveUsdcForCoreDeposit,
    /// HyperEVM USDC → HyperCore。
    DepositUsdcToCore,
    /// HyperEVM 原生 HYPE → HyperCore。
    MoveHypeToCore,
}

impl IntentKind {
    /// 全部意图（文案目录对拍用）。新增变体必须同步这里，`tests/native_strings.rs` 会逐个核对文案。
    pub const ALL: [IntentKind; 24] = [
        IntentKind::SignIn,
        IntentKind::CreateAccountAndSignIn,
        IntentKind::EnableTrading,
        IntentKind::AuthorizeDeviceAgent,
        IntentKind::AuthorizeBot,
        IntentKind::RevokeBot,
        IntentKind::RemoveAgent,
        IntentKind::ApproveBuilderFee,
        IntentKind::WithdrawUsdc,
        IntentKind::WithdrawUsdcCctp,
        IntentKind::SendSpotToken,
        IntentKind::SendAsset,
        IntentKind::TransferToOwnHyperEvm,
        IntentKind::TransferBetweenPerpsAndSpot,
        IntentKind::StakingDeposit,
        IntentKind::StakingWithdraw,
        IntentKind::Delegate,
        IntentKind::Undelegate,
        IntentKind::LinkStakingAccount,
        IntentKind::ChangeAccountMode,
        IntentKind::DepositUsdc,
        IntentKind::ApproveUsdcForCoreDeposit,
        IntentKind::DepositUsdcToCore,
        IntentKind::MoveHypeToCore,
    ];
}

/// 风险档（ADR-0250 §3），由 Rust 判定。原生端据此选图标底色、目的地址卡描边、主按钮样式与警示。
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, uniffi::Enum)]
pub enum RiskTier {
    /// 中性图标，accent 主按钮。
    Low,
    /// 资金离开账户：目的地址卡 + 「不可撤回」warning。
    FundsOut,
    /// 授权他人或不可撤销：红色图标底、目的地址卡描红、danger 主按钮。
    GrantOrIrreversible,
}

/// 资金流向的一端（固定文案 key，不带任何插值内容）。
#[derive(Clone, Copy, Debug, PartialEq, Eq, uniffi::Enum)]
pub enum FlowEndpoint {
    Hyperliquid,
    Perps,
    Spot,
    Staking,
    Validator,
    Arbitrum,
    HyperEvm,
}

/// 人类可读金额：`value` 为十进制字符串（无千分位、无多余尾零），`unit` 为代币符号。
#[derive(Clone, Debug, PartialEq, Eq, uniffi::Record)]
pub struct SummaryAmount {
    pub value: String,
    pub unit: String,
}

/// 一步的意图摘要。
#[derive(Clone, Debug, PartialEq, Eq, uniffi::Record)]
pub struct PreviewSummary {
    pub intent: IntentKind,
    pub risk: RiskTier,
    pub amount: Option<SummaryAmount>,
    pub from: Option<FlowEndpoint>,
    pub to: Option<FlowEndpoint>,
    /// 目的地址 / 被授权者 / validator / 对端账户（EIP-55）。
    pub destination: Option<String>,
}

/// 整批摘要：风险档取各步最高档；`steps` 是各步意图（同序），原生端按它出「N signatures · one Face ID」与步骤标题。
#[derive(Clone, Debug, PartialEq, Eq, uniffi::Record)]
pub struct BatchSummary {
    pub risk: RiskTier,
    pub steps: Vec<IntentKind>,
}

impl PreviewSummary {
    pub(crate) fn new(intent: IntentKind, risk: RiskTier) -> Self {
        Self { intent, risk, amount: None, from: None, to: None, destination: None }
    }

    pub(crate) fn amount(mut self, value: String, unit: &str) -> Self {
        self.amount = Some(SummaryAmount { value, unit: unit.to_owned() });
        self
    }

    pub(crate) fn flow(mut self, from: FlowEndpoint, to: FlowEndpoint) -> Self {
        self.from = Some(from);
        self.to = Some(to);
        self
    }

    pub(crate) fn destination(mut self, address: Address) -> Self {
        self.destination = Some(address.to_checksum(None));
        self
    }
}

/// 整批摘要。空批不存在（`prepare` 已拒）；静默档步骤没有摘要，不进原生确认面。
pub fn batch_summary<'a>(summaries: impl IntoIterator<Item = Option<&'a PreviewSummary>>) -> BatchSummary {
    let mut risk = RiskTier::Low;
    let mut steps = Vec::new();
    for summary in summaries.into_iter().flatten() {
        risk = risk.max(summary.risk);
        steps.push(summary.intent);
    }
    BatchSummary { risk, steps }
}

pub const USDC_DECIMALS: u32 = 6;
/// HL spot / staking 的 HYPE wei 精度（8 位，`CDeposit.wei` 等）。
/// https://hyperliquid.gitbook.io/hyperliquid-docs/hypercore/staking
pub const HYPE_CORE_DECIMALS: u32 = 8;
/// HyperEVM 原生 HYPE 的 wei 精度（18 位）。
pub const HYPE_EVM_DECIMALS: u32 = 18;

/// 最小单位 → 十进制字符串：整数部分 + 去尾零的小数部分（`1500000`, 6 ⇒ `"1.5"`；`2000000`, 6 ⇒ `"2"`）。
pub fn format_units(value: U256, decimals: u32) -> String {
    let digits = value.to_string();
    let decimals = decimals as usize;
    let padded = if digits.len() <= decimals { format!("{digits:0>width$}", width = decimals + 1) } else { digits };
    let (whole, fraction) = padded.split_at(padded.len() - decimals);
    let fraction = fraction.trim_end_matches('0');
    if fraction.is_empty() {
        whole.to_owned()
    } else {
        format!("{whole}.{fraction}")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn format_units_trims_and_pads() {
        assert_eq!(format_units(U256::from(1_500_000u64), 6), "1.5");
        assert_eq!(format_units(U256::from(2_000_000u64), 6), "2");
        assert_eq!(format_units(U256::from(1u64), 6), "0.000001");
        assert_eq!(format_units(U256::ZERO, 6), "0");
        assert_eq!(format_units(U256::from(10_000_000_000u64), 8), "100");
        assert_eq!(format_units(U256::from(10u64).pow(U256::from(18)), 18), "1");
        assert_eq!(format_units(U256::from(123_456_789_012_345_678u64), 18), "0.123456789012345678");
    }

    #[test]
    fn batch_risk_is_the_highest_step() {
        let low = PreviewSummary::new(IntentKind::SignIn, RiskTier::Low);
        let grant = PreviewSummary::new(IntentKind::RemoveAgent, RiskTier::GrantOrIrreversible);
        let summary = batch_summary([Some(&low), None, Some(&grant)]);
        assert_eq!(summary.risk, RiskTier::GrantOrIrreversible);
        assert_eq!(summary.steps, vec![IntentKind::SignIn, IntentKind::RemoveAgent]);
    }
}
