//! EVM 交易档：只签 Sigla 入金路线发出的那几种交易，白名单 = (链, to, selector, 参数约束)。
//!
//! 与 `contexts/funds` 实际发出的交易逐条对应（ADR-0177 决策 3 的白名单落到 funds 现有四条路线的真实形状上）：
//!
//! | 链 | to | 调用 | 约束 | funds 出处 |
//! |---|---|---|---|---|
//! | Arbitrum | legacy USDC | `transfer(Bridge2, amount)` | amount > 0 | `DepositExecutor` legacy |
//! | Arbitrum | CCTP extension | `batchDepositForBurnWithAuth(auth, burn)` | **只经 CCTP 入金意图**（`cctp.rs`，原生组装 calldata）；JS 递入即 `ReservedForIntent` | `DepositExecutor` CCTP |
//! | HyperEVM | HyperEVM USDC | `approve(CoreDepositWallet, amount)` | 0 < amount ≤ 2^64−1（无限 / 超大额度拒签） | `CoreEvmTransferExecutor` approve |
//! | HyperEVM | CoreDepositWallet | `deposit(amount, dex)` | amount > 0 | `CoreEvmTransferExecutor` coreDepositWallet |
//! | HyperEVM | `0x2222…2222` | 原生 HYPE 转账 | value > 0、data 为空 | `CoreEvmTransferExecutor` native |
//!
//! 每条规则都钉死 `to`，不留通配。funds 的另一条 EVM→Core 形状「任一 ERC-20 `transfer(systemAddress)`」**不放行**：
//! 原生侧不知道哪个合约对应哪个 token index（spotMeta 是运行时数据），放行只能是「任意合约 + 收款方形状」的通配，
//! 被攻破的 JS 可把 token A 转进 token B 的 system address。入金四条路线（Arbitrum USDC 两条、HyperEVM USDC、
//! 本机账户 usdSend）都不经过它；真要支持某个 spot token，在 `registry` 逐条登记（合约, index）后再加规则、过审计。
//!
//! 所有交易另有 gas 约束：`gasLimit` ∈ (0, 1_000_000]（白名单内最重的 CCTP 实测 ~250k），gas 三项与最大 gas 成本
//! 一并进确认面——防被攻破的 JS 用天价 fee 烧掉用户的原生币余额。
//!
//! approve「精确额度」：单笔交易里原生侧无法证明额度等于下一笔 `deposit`，故规则是「有限额度（≤ 2^64−1）+ 额度原样上
//! 确认面由用户确认」；无限额度 / 超上限 / 0 一律拒签。
//!
//! 票面原写「精确额度 approve 给 CCTP TokenMessenger / depositForBurn」是标准 CCTP 形状；funds 实装走 Circle
//! self-submitted extension（EIP-3009 授权 + `batchDepositForBurnWithAuth`，无 approve），白名单以实装为准——
//! 放一条永远不会用到的 approve 规则只会白白扩大可签面。

use alloy_consensus::TxEip1559;
use alloy_primitives::{Address, Bytes, TxKind, U256};
use alloy_sol_types::{sol, SolCall};

use super::registry::{self, Network};
use super::summary::{format_units, FlowEndpoint, IntentKind, RiskTier, HYPE_EVM_DECIMALS, USDC_DECIMALS};
use super::{preview_field, PreviewField, PreviewSummary, SigningPreview, SigningTier};
use crate::error::{KeyVaultError, PolicyRejection};

sol! {
    function transfer(address to, uint256 amount) returns (bool);
    function approve(address spender, uint256 amount) returns (bool);
    function deposit(uint256 amount, uint32 destinationDex);
}

/// 单笔交易 gas 上限（白名单内最重的 CCTP `batchDepositForBurnWithAuth` 约 250k，留 4× 余量）。
const MAX_GAS_LIMIT: u64 = 1_000_000;

/// approve 额度上限：2^64−1 最小单位（6 位小数的 USDC ≈ 1.8e13 枚，远超总供给）。超过即视同无限授权。
const MAX_APPROVAL: u64 = u64::MAX;

/// JS 传进来的完整 EIP-1559 交易。数量一律十进制字符串（JS `bigint.toString()`），不收 digest。
#[derive(Clone, Debug, uniffi::Record)]
pub struct EvmTransactionRequest {
    pub chain_id: u64,
    pub nonce: u64,
    pub gas_limit: u64,
    pub max_fee_per_gas: String,
    pub max_priority_fee_per_gas: String,
    /// 0x 地址；不支持合约创建。
    pub to: String,
    pub value: String,
    pub data: Vec<u8>,
}

pub struct ApprovedTransaction {
    pub preview: SigningPreview,
    pub tx: TxEip1559,
}

/// 构造交易并评估白名单。
pub fn evaluate(request: &EvmTransactionRequest) -> Result<ApprovedTransaction, KeyVaultError> {
    let tx = build(request)?;
    let to = match tx.to {
        TxKind::Call(to) => to,
        TxKind::Create => return Err(KeyVaultError::rejected(PolicyRejection::ValueNotAllowed)),
    };
    let (action, fields, summary) = if let Some(network) = registry::network_of_arbitrum(tx.chain_id) {
        arbitrum_rule(network, to, &tx)?
    } else if let Some(network) = registry::network_of_hyperevm(tx.chain_id) {
        hyperevm_rule(network, to, &tx)?
    } else {
        return Err(KeyVaultError::rejected(PolicyRejection::UnknownChain));
    };
    let mut preview_fields =
        vec![preview_field("to", to.to_checksum(None)), preview_field("chainId", tx.chain_id.to_string())];
    preview_fields.extend(fields);
    preview_fields.extend(gas_preview_fields(&tx));
    Ok(ApprovedTransaction {
        preview: SigningPreview {
            tier: SigningTier::EvmTransaction,
            action: action.to_owned(),
            chain_id: tx.chain_id,
            fields: preview_fields,
            notes: Vec::new(),
            summary: Some(summary),
        },
        tx,
    })
}

/// gas 三项与最大 gas 成本（`gasLimit × maxFeePerGas`），进确认面。
pub(crate) fn gas_preview_fields(tx: &TxEip1559) -> [PreviewField; 4] {
    let max_gas_cost = U256::from(tx.gas_limit) * U256::from(tx.max_fee_per_gas);
    [
        preview_field("gasLimit", tx.gas_limit.to_string()),
        preview_field("maxFeePerGas", tx.max_fee_per_gas.to_string()),
        preview_field("maxPriorityFeePerGas", tx.max_priority_fee_per_gas.to_string()),
        preview_field("maxGasCost", max_gas_cost.to_string()),
    ]
}

/// 解析 JS 交来的交易字段（不评估白名单）：gas 上限与 fee 关系在这里就拒。
pub(crate) fn build(request: &EvmTransactionRequest) -> Result<TxEip1559, KeyVaultError> {
    let invalid = |msg: &str| KeyVaultError::InvalidTransaction { msg: msg.to_owned() };
    let max_fee_per_gas: u128 = request.max_fee_per_gas.parse().map_err(|_| invalid("maxFeePerGas"))?;
    let max_priority_fee_per_gas: u128 =
        request.max_priority_fee_per_gas.parse().map_err(|_| invalid("maxPriorityFeePerGas"))?;
    if max_priority_fee_per_gas > max_fee_per_gas {
        return Err(invalid("maxPriorityFeePerGas exceeds maxFeePerGas"));
    }
    if request.gas_limit == 0 || request.gas_limit > MAX_GAS_LIMIT {
        return Err(KeyVaultError::rejected(PolicyRejection::GasNotAllowed));
    }
    let to: Address = request.to.parse().map_err(|_| invalid("to"))?;
    let value = parse_decimal_u256(&request.value).ok_or_else(|| invalid("value"))?;
    Ok(TxEip1559 {
        chain_id: request.chain_id,
        nonce: request.nonce,
        gas_limit: request.gas_limit,
        max_fee_per_gas,
        max_priority_fee_per_gas,
        to: TxKind::Call(to),
        value,
        access_list: Default::default(),
        input: Bytes::copy_from_slice(&request.data),
    })
}

pub(crate) fn parse_decimal_u256(s: &str) -> Option<U256> {
    if s.is_empty() || !s.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    U256::from_str_radix(s, 10).ok()
}

fn arbitrum_rule(
    network: Network,
    to: Address,
    tx: &TxEip1559,
) -> Result<(&'static str, Vec<PreviewField>, PreviewSummary), KeyVaultError> {
    if to == network.contracts().legacy_usdc {
        require_no_value(tx)?;
        let call = decode_selector::<transferCall>(&tx.input)?;
        if call.to != network.contracts().bridge2 {
            return Err(KeyVaultError::rejected(PolicyRejection::UnknownTarget));
        }
        require_positive(call.amount)?;
        return Ok((
            "usdcBridgeDeposit",
            vec![
                preview_field("token", to.to_checksum(None)),
                preview_field("recipient", call.to.to_checksum(None)),
                preview_field("amount", call.amount.to_string()),
            ],
            usdc_summary(IntentKind::DepositUsdc, call.amount, FlowEndpoint::Arbitrum, FlowEndpoint::Hyperliquid),
        ));
    }
    if to == network.contracts().cctp_extension {
        // calldata 内嵌 EIP-3009 授权签名：只能由 CCTP 入金意图在原生侧组装（`cctp.rs`）
        return Err(KeyVaultError::rejected(PolicyRejection::ReservedForIntent));
    }
    Err(KeyVaultError::rejected(PolicyRejection::UnknownTarget))
}

fn hyperevm_rule(
    network: Network,
    to: Address,
    tx: &TxEip1559,
) -> Result<(&'static str, Vec<PreviewField>, PreviewSummary), KeyVaultError> {
    if to == registry::HYPE_SYSTEM_ADDRESS {
        if !tx.input.is_empty() {
            return Err(KeyVaultError::rejected(PolicyRejection::UnknownSelector));
        }
        require_positive(tx.value)?;
        return Ok((
            "hypeToCore",
            vec![preview_field("amount", tx.value.to_string())],
            PreviewSummary::new(IntentKind::MoveHypeToCore, RiskTier::Low)
                .amount(format_units(tx.value, HYPE_EVM_DECIMALS), "HYPE")
                .flow(FlowEndpoint::HyperEvm, FlowEndpoint::Hyperliquid),
        ));
    }
    require_no_value(tx)?;
    let selector = selector_of(&tx.input)?;
    if to == network.contracts().hyperevm_usdc && selector == approveCall::SELECTOR {
        let call = decode::<approveCall>(&tx.input)?;
        if call.amount.is_zero() || call.amount > U256::from(MAX_APPROVAL) {
            return Err(KeyVaultError::rejected(PolicyRejection::UnboundedApproval));
        }
        if call.spender != network.contracts().core_deposit_wallet {
            return Err(KeyVaultError::rejected(PolicyRejection::UnknownTarget));
        }
        return Ok((
            "usdcApproveCoreDeposit",
            vec![
                preview_field("spender", call.spender.to_checksum(None)),
                preview_field("amount", call.amount.to_string()),
            ],
            usdc_summary(
                IntentKind::ApproveUsdcForCoreDeposit,
                call.amount,
                FlowEndpoint::HyperEvm,
                FlowEndpoint::Hyperliquid,
            ),
        ));
    }
    if to == network.contracts().core_deposit_wallet {
        let call = decode_selector::<depositCall>(&tx.input)?;
        require_positive(call.amount)?;
        return Ok((
            "usdcCoreDeposit",
            vec![
                preview_field("amount", call.amount.to_string()),
                preview_field("destinationDex", call.destinationDex.to_string()),
            ],
            usdc_summary(IntentKind::DepositUsdcToCore, call.amount, FlowEndpoint::HyperEvm, FlowEndpoint::Hyperliquid),
        ));
    }
    if selector == approveCall::SELECTOR {
        let call = decode::<approveCall>(&tx.input)?;
        if call.amount > U256::from(MAX_APPROVAL) {
            return Err(KeyVaultError::rejected(PolicyRejection::UnboundedApproval));
        }
        return Err(KeyVaultError::rejected(PolicyRejection::UnknownTarget));
    }
    if to == network.contracts().hyperevm_usdc {
        return Err(KeyVaultError::rejected(PolicyRejection::UnknownSelector));
    }
    Err(KeyVaultError::rejected(PolicyRejection::UnknownTarget))
}

/// 6 位小数 USDC 的意图摘要（base units 在这里换算成人类可读，原生端不做算术）。
fn usdc_summary(intent: IntentKind, amount: U256, from: FlowEndpoint, to: FlowEndpoint) -> PreviewSummary {
    PreviewSummary::new(intent, RiskTier::Low).amount(format_units(amount, USDC_DECIMALS), "USDC").flow(from, to)
}

fn selector_of(input: &[u8]) -> Result<[u8; 4], KeyVaultError> {
    input
        .get(..4)
        .and_then(|s| <[u8; 4]>::try_from(s).ok())
        .ok_or_else(|| KeyVaultError::rejected(PolicyRejection::UnknownSelector))
}

fn decode_selector<C: SolCall>(input: &[u8]) -> Result<C, KeyVaultError> {
    if selector_of(input)? != C::SELECTOR {
        return Err(KeyVaultError::rejected(PolicyRejection::UnknownSelector));
    }
    decode(input)
}

fn decode<C: SolCall>(input: &[u8]) -> Result<C, KeyVaultError> {
    C::abi_decode(input).map_err(|_| KeyVaultError::rejected(PolicyRejection::MalformedCalldata))
}

fn require_no_value(tx: &TxEip1559) -> Result<(), KeyVaultError> {
    if tx.value.is_zero() {
        Ok(())
    } else {
        Err(KeyVaultError::rejected(PolicyRejection::ValueNotAllowed))
    }
}

fn require_positive(amount: U256) -> Result<(), KeyVaultError> {
    if amount.is_zero() {
        Err(KeyVaultError::rejected(PolicyRejection::FieldNotAllowed))
    } else {
        Ok(())
    }
}
