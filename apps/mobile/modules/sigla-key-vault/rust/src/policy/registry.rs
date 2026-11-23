//! 策略表引用的链与合约地址。原生内置、JS 不可扩展；改这里 = 改审计面。
//!
//! 与 `packages/shared-kernel/src/network/NetworkConfig.ts` 同值（那边是 JS 侧发交易的真源，这里是原生侧放行的真源，
//! 两边必须一致）。对拍测试：`../../src/policyRegistryParity.test.ts`（vitest，`ci.yml` 的 `test` job 跑——本文件或 NetworkConfig
//! 任一侧改动都触发）读本文件源文本，`MAINNET` / `TESTNET` 的 `Contracts` 全部字段与 `network_of_arbitrum` /
//! `network_of_hyperevm` 的 chainId 逐条比对 NetworkConfig getter。改这里的常量 / 字段名 / 写法要保持它能解析
//! （解析失败关闭，测试会红）。builder 地址另由 `tests/policy_matrix.rs` 读源文件对拍。各地址出处：
//! - Bridge2 / USDC：https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/bridge2
//! - Circle CCTP（extension / forwarder / CoreDepositWallet / HyperEVM USDC）：
//!   https://developers.circle.com/cctp/evm-smart-contracts 、
//!   https://github.com/circlefin/hyperevm-circle-contracts
//! - HyperCore system address：
//!   https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/hyperevm/hypercore-less-than-greater-than-hyperevm-transfers#system-addresses
//! - Builder code（`maxFeeRate` 为百分比字符串，perps 上限 0.1%）：
//!   https://hyperliquid.gitbook.io/hyperliquid-docs/trading/builder-codes 、
//!   https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#approve-a-builder-fee

use alloy_primitives::{address, Address};

/// HL 网络。mainnet ↔ Arbitrum One + HyperEVM 999；testnet ↔ Arbitrum Sepolia + HyperEVM 998。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Network {
    Mainnet,
    Testnet,
}

impl Network {
    /// HL user-signed action 的 `hyperliquidChain` 字段值。
    pub fn hyperliquid_chain(self) -> &'static str {
        match self {
            Network::Mainnet => "Mainnet",
            Network::Testnet => "Testnet",
        }
    }
}

/// HL user-signed action 的 `signatureChainId`（= Arbitrum chainId，见 NetworkConfig `SIGNATURE_CHAIN_ID`）。
pub fn network_of_signature_chain(chain_id: u64) -> Option<Network> {
    network_of_arbitrum(chain_id)
}

pub fn network_of_arbitrum(chain_id: u64) -> Option<Network> {
    match chain_id {
        42161 => Some(Network::Mainnet),
        421614 => Some(Network::Testnet),
        _ => None,
    }
}

pub fn network_of_hyperevm(chain_id: u64) -> Option<Network> {
    match chain_id {
        999 => Some(Network::Mainnet),
        998 => Some(Network::Testnet),
        _ => None,
    }
}

/// HL L1 action（phantom agent）签名 domain 的固定 chainId。
/// https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/signing
pub const L1_AGENT_CHAIN_ID: u64 = 1337;

/// 一个 HL 网络下策略表引用的全部合约。
pub struct Contracts {
    /// Arbitrum 上 Bridge2 收的 USDC（legacy 入金：`USDC.transfer(Bridge2, amount)`）。
    pub legacy_usdc: Address,
    pub bridge2: Address,
    /// Arbitrum 上的 Circle 原生 USDC（CCTP 路线 EIP-3009 授权的 verifyingContract）。
    pub circle_usdc: Address,
    /// Arbitrum 上的 Circle self-submitted CCTP burn extension（`batchDepositForBurnWithAuth`）。
    pub cctp_extension: Address,
    /// HyperEVM 上的 Circle CCTP forwarder（CCTP 入金的 mintRecipient / destinationCaller）。
    pub cctp_forwarder: Address,
    /// HyperEVM 上的 Circle 原生 USDC（ERC-20）。
    pub hyperevm_usdc: Address,
    /// HyperEVM 上的 Circle CoreDepositWallet（HyperEVM USDC → HyperCore：精确额度 approve 后 `deposit`）。
    pub core_deposit_wallet: Address,
    /// Arbitrum 上的 Circle CCTP V2 MessageTransmitterV2（只进目的地址硬拦截清单，不是任何放行规则的目标）。
    pub cctp_message_transmitter: Address,
}

impl Contracts {
    fn all(&self) -> [Address; 8] {
        [
            self.legacy_usdc,
            self.bridge2,
            self.circle_usdc,
            self.cctp_extension,
            self.cctp_forwarder,
            self.hyperevm_usdc,
            self.core_deposit_wallet,
            self.cctp_message_transmitter,
        ]
    }
}

const MAINNET: Contracts = Contracts {
    legacy_usdc: address!("0xaf88d065e77c8cC2239327C5EDb3A432268e5831"),
    bridge2: address!("0x2df1c51e09aecf9cacb7bc98cb1742757f163df7"),
    circle_usdc: address!("0xaf88d065e77c8cC2239327C5EDb3A432268e5831"),
    cctp_extension: address!("0xA95d9c1F655341597C94393fDdc30cf3c08E4fcE"),
    cctp_forwarder: address!("0xb21D281DEdb17AE5B501F6AA8256fe38C4e45757"),
    hyperevm_usdc: address!("0xb88339CB7199b77E23DB6E890353E22632Ba630f"),
    core_deposit_wallet: address!("0x6B9E773128f453f5c2C60935Ee2DE2CBc5390A24"),
    cctp_message_transmitter: address!("0x81D40F21F12A8F0E3252Bccb954D722d4c464B64"),
};

const TESTNET: Contracts = Contracts {
    legacy_usdc: address!("0x1baAbB04529D43a73232B713C0FE471f7c7334d5"),
    bridge2: address!("0x08cfc1B6b2dCF36A1480b99353A354AA8AC56f89"),
    circle_usdc: address!("0x75faf114eafb1BDbe2F0316DF893fd58CE46AA4d"),
    cctp_extension: address!("0x8E4e3d0E95C1bEC4F3eC7F69aa48473E0Ab6eB8D"),
    cctp_forwarder: address!("0x02e39ECb8368b41bF68FF99ff351aC9864e5E2a2"),
    hyperevm_usdc: address!("0x2B3370eE501B4a559b57D449569354196457D8Ab"),
    core_deposit_wallet: address!("0x0B80659a4076E9E93C7DbE0f10675A16a3e5C206"),
    cctp_message_transmitter: address!("0xE737e5cEBEEBa77EFE34D4aa090756590b1CE275"),
};

impl Network {
    pub fn contracts(self) -> &'static Contracts {
        match self {
            Network::Mainnet => &MAINNET,
            Network::Testnet => &TESTNET,
        }
    }

    /// Sigla builder（与 `NetworkConfig.ts` 的 `BUILDER_CONFIG.address` 同值，`tests/policy_matrix.rs` 读源文件对拍）。
    /// 按网络各留一份：现两网同值，将来分叉只改这里。
    pub fn sigla_builder(self) -> Address {
        match self {
            Network::Mainnet => SIGLA_BUILDER_MAINNET,
            Network::Testnet => SIGLA_BUILDER_TESTNET,
        }
    }
}

impl Network {
    /// Sigla Bot 委托授权的 attestation 签发地址登记表（ADR-0188 §2.4 步骤 2，SIGLA-1827 / 1828）：金库只签这些地址签发的
    /// `sigla-bot` 授权请求。允许「当前 + 下一把」两个：轮换 = 先在这里加下一把、发原生包，再换 Secrets Store 的 secret 值，
    /// 旧包随发版淘汰后再删旧地址。地址出处：bot Worker 的 `DELEGATION_ATTESTATION_KEY`（`apps/bot/README.md`）。
    pub fn bot_attesters(self) -> &'static [Address] {
        match self {
            Network::Mainnet => BOT_ATTESTERS_MAINNET,
            Network::Testnet => BOT_ATTESTERS_TESTNET,
        }
    }
}

/// `SIGLA_BOT_DELEGATION_ATTESTATION_KEY_MAINNET`（ADR-0304 改名时重生）。
const BOT_ATTESTERS_MAINNET: &[Address] = &[address!("0x55aDefEDDF6A02A7d1e1d42A0C863C36D9420e05")];
/// `SIGLA_BOT_DELEGATION_ATTESTATION_KEY_TESTNET`（ADR-0304 改名时重生）。
const BOT_ATTESTERS_TESTNET: &[Address] = &[address!("0x73DFd841a34798693C85a449139959E148f93844")];

const SIGLA_BUILDER_MAINNET: Address = address!("0x1924b8561eef20e70ede628a296175d358be80e5");
const SIGLA_BUILDER_TESTNET: Address = address!("0x1924b8561eef20e70ede628a296175d358be80e5");

/// `ApproveBuilderFee.maxFeeRate` 唯一放行值（= `BUILDER_CONFIG.maxFeeRate`）。按字符串精确比对：
/// `"0.050%"` / `"0"`（撤销）/ 其余任何写法一律拒——App 只发这一组值、不做撤销。
pub const SIGLA_BUILDER_MAX_FEE_RATE: &str = "0.05%";

/// HYPE 的 system address（原生 HYPE 转入它 = 到账 HyperCore）。
pub const HYPE_SYSTEM_ADDRESS: Address = address!("0x2222222222222222222222222222222222222222");

/// HyperCore system address：HYPE 的 `0x2222…2222`，或首字节 `0x20`、其后为大端 token index 的派生族。
/// 判定比 JS（`hyperCoreSystemAddress.ts`：index ≤ 2^53）更宽：只要求第 2–12 字节为零（index 落在 u64 内），
/// 宽出来的部分只会多拦、不会少拦；随机用户地址撞上需要 88 位全零，不构成误伤。
pub fn is_hypercore_system_address(address: &Address) -> bool {
    *address == HYPE_SYSTEM_ADDRESS || (address[0] == 0x20 && address[1..12].iter().all(|byte| *byte == 0))
}

/// ADR-0160 决策 3 的目的地址硬拦截清单（下沉原生，SIGLA-1499）：零地址、HyperCore system address、
/// **两网**全部协议合约（Bridge2 / CCTP extension · forwarder · MessageTransmitterV2 / 各 USDC / CoreDepositWallet）、
/// 签名者本人。两网合并成一张表：mainnet 签名里出现 testnet 合约同样是丢币，没有合法用途。
/// 制裁名单要联网，留在 JS（`withdrawDestinationScreening`）。
pub fn is_blocked_destination(destination: &Address, signer: &Address) -> bool {
    *destination == Address::ZERO
        || destination == signer
        || is_hypercore_system_address(destination)
        || [Network::Mainnet, Network::Testnet].iter().any(|network| network.contracts().all().contains(destination))
}

/// 严格解析 EVM 地址：`0x` + 40 位 hex；大小写混排必须与 EIP-55 校验和一致（全小写 / 全大写不带校验和信息，放行）。
/// 与 JS `isWellFormedAddress` 同口径。
pub fn parse_strict_address(raw: &str) -> Option<Address> {
    let hex = raw.strip_prefix("0x")?;
    if hex.len() != 40 || !hex.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    let address: Address = raw.parse().ok()?;
    let mixed_case = hex.bytes().any(|b| b.is_ascii_lowercase()) && hex.bytes().any(|b| b.is_ascii_uppercase());
    if mixed_case && address.to_checksum(None) != raw {
        return None;
    }
    Some(address)
}

/// CCTP 目的 domain：HyperEVM = 19（Circle domain 表）。
pub const CCTP_HYPEREVM_DOMAIN: u32 = 19;
