//! CCTP 入金意图（SIGLA-1500，父票 SIGLA-1492 决策 13）：JS 只交意图，EIP-3009 授权与 calldata 全在原生侧组装。
//!
//! 一次意图 = 两签：先签 Circle USDC 的 `ReceiveWithAuthorization`（EIP-3009），再把这份签名的 v/r/s 嵌进
//! CCTP extension 的 `batchDepositForBurnWithAuth` calldata、签整笔 EIP-1559 交易。授权的随机 `nonce` 与
//! `validAfter` / `validBefore` 窗口由本模块自己定，签名只嵌进 calldata 交还 raw tx，不单独出原生。
//! 字段与 `contexts/funds` `DepositExecutor` CCTP 路线一致：domain 19、`mintRecipient` = `destinationCaller` = forwarder、
//! hookData 收款方 = 签名者、`minFinalityThreshold` 1000（fast transfer）、HyperCore 目标 dex 0。
//!
//! 因此 JS 递入的 `ReceiveWithAuthorization` typed data 与 `batchDepositForBurnWithAuth` 交易一律拒签
//! （`PolicyRejection::ReservedForIntent`）：被攻破的 JS 拿不到一份可以随意嵌进别处的 USDC 授权签名。
//!
//! - EIP-3009：https://eips.ethereum.org/EIPS/eip-3009
//! - CCTP V2 合约与 domain 表：https://developers.circle.com/cctp/evm-smart-contracts 、
//!   https://developers.circle.com/cctp/cctp-supported-blockchains
//! - HyperCore forward hook：https://github.com/circlefin/hyperevm-circle-contracts

use alloy_consensus::TxEip1559;
use alloy_primitives::{Address, Bytes, Signature, B256, U256};
use alloy_sol_types::{sol, Eip712Domain, SolCall, SolStruct};

use super::evm::{self, EvmTransactionRequest};
use super::registry::{self, Network};
use super::summary::{format_units, FlowEndpoint, IntentKind, RiskTier, USDC_DECIMALS};
use super::{preview_field, PreviewSummary, SigningPreview, SigningTier};
use crate::error::{KeyVaultError, PolicyRejection};

sol! {
    struct ReceiveWithAuthorization {
        address from;
        address to;
        uint256 value;
        uint256 validAfter;
        uint256 validBefore;
        bytes32 nonce;
    }

    struct ReceiveWithAuthorizationData {
        uint256 amount;
        uint256 authValidAfter;
        uint256 authValidBefore;
        bytes32 authNonce;
        uint8 v;
        bytes32 r;
        bytes32 s;
    }
    struct DepositForBurnData {
        uint256 amount;
        uint32 destinationDomain;
        bytes32 mintRecipient;
        bytes32 destinationCaller;
        uint256 maxFee;
        uint32 minFinalityThreshold;
        bytes hookData;
    }
    function batchDepositForBurnWithAuth(
        ReceiveWithAuthorizationData _receiveWithAuthorizationData,
        DepositForBurnData _depositForBurnData
    );
}

/// 授权生效前的时钟偏差容忍（秒）：`validAfter` = 原生时钟 − 它。USDC 要求 `block.timestamp > validAfter`，
/// 设备时钟比链快时不至于「尚未生效」。
const AUTH_CLOCK_SKEW_SECS: u64 = 10 * 60;
/// 授权有效期（秒）：`validBefore` = 原生时钟 + 它。覆盖「确认 → 签 → 广播 → 上块」，过期即链上作废。
const AUTH_LIFETIME_SECS: u64 = 30 * 60;
/// `validBefore − validAfter` 的上限（秒），测试断言用。
pub const AUTH_WINDOW_SECS: u64 = AUTH_CLOCK_SKEW_SECS + AUTH_LIFETIME_SECS;

/// CCTP fast transfer 的 finality 门槛（`FundingRoute` `minFinalityThreshold`）。
const MIN_FINALITY_THRESHOLD: u32 = 1000;
/// HyperCore 目标 dex（`FundingRoute` `destinationDex`，当前只发 0）。
const HYPERCORE_DESTINATION_DEX: u32 = 0;
/// forward hook：`"cctp-forward"` 右补零到 24 B ‖ version u32 = 0 ‖ length u32 = 24 ‖ recipient 20 B ‖ dex u32。
/// 与 funds `encodeForwardHookData` 同形。
const CCTP_HOOK_MAGIC: &[u8] = b"cctp-forward";
const CCTP_HOOK_MAGIC_LEN: usize = 24;
const CCTP_HOOK_VERSION: u32 = 0;
/// header 之后的 payload 长度：recipient 20 B + dex 4 B。
const CCTP_HOOK_PAYLOAD_LEN: u32 = 24;
const CCTP_HOOK_LEN: usize = CCTP_HOOK_MAGIC_LEN + 4 + 4 + CCTP_HOOK_PAYLOAD_LEN as usize;

/// JS 交的 CCTP 入金意图。数量一律十进制字符串（USDC 最小单位 / wei）；nonce 与 gas 三项是 JS 预读的链上状态，
/// 原样进确认面——涨了就失败、重新确认（父票决策 3）。
#[derive(Clone, Debug, uniffi::Record)]
pub struct CctpDepositIntent {
    /// Arbitrum chainId（42161 / 421614），决定网络与全部合约地址。
    pub chain_id: u64,
    /// 入金额（USDC 最小单位，6 位小数）。
    pub amount: String,
    /// Circle fast transfer 费上限（USDC 最小单位），≤ `amount`。
    pub max_fee: String,
    /// 发送者在 Arbitrum 上的交易 nonce。
    pub nonce: u64,
    pub gas_limit: u64,
    pub max_fee_per_gas: String,
    pub max_priority_fee_per_gas: String,
}

/// 原生侧定下的授权参数。只有测试能指定（`testing`），生产路径由 `lib.rs` 读系统时钟 + OS CSPRNG。
#[derive(Clone, Copy)]
pub struct AuthorizationSeed {
    pub now_secs: u64,
    pub nonce: B256,
}

/// 一份已过策略、内容钉死的 CCTP 入金：确认面字段 + 待签的授权 digest + 只差授权签名的交易。
pub struct PreparedCctpDeposit {
    pub preview: SigningPreview,
    pub authorization_digest: B256,
    authorization: ReceiveWithAuthorization,
    burn: DepositForBurnData,
    tx: TxEip1559,
}

impl PreparedCctpDeposit {
    /// 用授权签名组装最终交易（calldata 内嵌 v/r/s）。除这三项外，交易内容在 `prepare` 时已全部定死。
    pub fn assemble(&self, authorization_signature: &Signature) -> TxEip1559 {
        let auth = &self.authorization;
        let call = batchDepositForBurnWithAuthCall {
            _receiveWithAuthorizationData: ReceiveWithAuthorizationData {
                amount: auth.value,
                authValidAfter: auth.validAfter,
                authValidBefore: auth.validBefore,
                authNonce: auth.nonce,
                v: if authorization_signature.v() { 28 } else { 27 },
                r: authorization_signature.r().into(),
                s: authorization_signature.s().into(),
            },
            _depositForBurnData: self.burn.clone(),
        };
        TxEip1559 { input: Bytes::from(call.abi_encode()), ..self.tx.clone() }
    }
}

/// 评估意图并定下全部待签内容。`signer` 是将要签名的地址。
pub fn prepare(
    signer: Address,
    intent: &CctpDepositIntent,
    seed: AuthorizationSeed,
) -> Result<PreparedCctpDeposit, KeyVaultError> {
    let invalid = |msg: &str| KeyVaultError::InvalidTransaction { msg: msg.to_owned() };
    let network = registry::network_of_arbitrum(intent.chain_id)
        .ok_or_else(|| KeyVaultError::rejected(PolicyRejection::UnknownChain))?;
    let contracts = network.contracts();
    let amount = evm::parse_decimal_u256(&intent.amount).ok_or_else(|| invalid("amount"))?;
    let max_fee = evm::parse_decimal_u256(&intent.max_fee).ok_or_else(|| invalid("maxFee"))?;
    if amount.is_zero() || max_fee > amount {
        return Err(KeyVaultError::rejected(PolicyRejection::FieldNotAllowed));
    }

    // gas 三项与上限走 EVM 交易档同一套解析（input 在 assemble 时才填）
    let tx = evm::build(&EvmTransactionRequest {
        chain_id: intent.chain_id,
        nonce: intent.nonce,
        gas_limit: intent.gas_limit,
        max_fee_per_gas: intent.max_fee_per_gas.clone(),
        max_priority_fee_per_gas: intent.max_priority_fee_per_gas.clone(),
        to: contracts.cctp_extension.to_string(),
        value: "0".to_owned(),
        data: Vec::new(),
    })?;

    let authorization = ReceiveWithAuthorization {
        from: signer,
        to: contracts.cctp_extension,
        value: amount,
        validAfter: U256::from(seed.now_secs.saturating_sub(AUTH_CLOCK_SKEW_SECS)),
        validBefore: U256::from(seed.now_secs.saturating_add(AUTH_LIFETIME_SECS)),
        nonce: seed.nonce,
    };
    let authorization_digest = authorization.eip712_signing_hash(&usdc_domain(network, intent.chain_id));
    let forwarder = contracts.cctp_forwarder.into_word();
    let burn = DepositForBurnData {
        amount,
        destinationDomain: registry::CCTP_HYPEREVM_DOMAIN,
        mintRecipient: forwarder,
        destinationCaller: forwarder,
        maxFee: max_fee,
        minFinalityThreshold: MIN_FINALITY_THRESHOLD,
        hookData: forward_hook(signer, HYPERCORE_DESTINATION_DEX),
    };

    let mut fields = vec![
        preview_field("to", contracts.cctp_extension.to_checksum(None)),
        preview_field("chainId", intent.chain_id.to_string()),
        preview_field("amount", amount.to_string()),
        preview_field("maxFee", max_fee.to_string()),
        preview_field("recipient", signer.to_checksum(None)),
    ];
    fields.extend(evm::gas_preview_fields(&tx));
    Ok(PreparedCctpDeposit {
        preview: SigningPreview {
            tier: SigningTier::EvmTransaction,
            action: "cctpDeposit".to_owned(),
            chain_id: intent.chain_id,
            fields,
            notes: Vec::new(),
            summary: Some(
                PreviewSummary::new(IntentKind::DepositUsdc, RiskTier::Low)
                    .amount(format_units(amount, USDC_DECIMALS), "USDC")
                    .flow(FlowEndpoint::Arbitrum, FlowEndpoint::Hyperliquid),
            ),
        },
        authorization_digest,
        authorization,
        burn,
        tx,
    })
}

/// Circle USDC（FiatToken v2）的 EIP-712 domain：`USD Coin` v2 · Arbitrum chainId · 本网 Circle USDC。
fn usdc_domain(network: Network, chain_id: u64) -> Eip712Domain {
    Eip712Domain::new(
        Some("USD Coin".into()),
        Some("2".into()),
        Some(U256::from(chain_id)),
        Some(network.contracts().circle_usdc),
        None,
    )
}

fn forward_hook(recipient: Address, destination_dex: u32) -> Bytes {
    let mut hook = Vec::with_capacity(CCTP_HOOK_LEN);
    hook.extend_from_slice(CCTP_HOOK_MAGIC);
    hook.resize(CCTP_HOOK_MAGIC_LEN, 0);
    hook.extend_from_slice(&CCTP_HOOK_VERSION.to_be_bytes());
    hook.extend_from_slice(&CCTP_HOOK_PAYLOAD_LEN.to_be_bytes());
    hook.extend_from_slice(recipient.as_slice());
    hook.extend_from_slice(&destination_dex.to_be_bytes());
    Bytes::from(hook)
}
