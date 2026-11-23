//! 对外错误。任何变体都不携带秘密材料：助记词错误只报位置不报单词，备份解密失败不区分原因。

/// 签名策略拒签原因（ADR-0177 决策 3：策略表外一律拒签，不留通配）。
#[derive(Clone, Copy, Debug, PartialEq, Eq, uniffi::Enum)]
pub enum PolicyRejection {
    /// typed data 的 domain 不在策略表里（名字 / 版本 / chainId / verifyingContract / salt 任一不符）。
    UnknownDomain,
    /// domain 认得，但 primaryType 不在该 domain 的放行清单里。
    UnknownPrimaryType,
    /// primaryType 认得，但 `types` 里的结构定义与规范定义不一致。
    TypeMismatch,
    /// typed data 字段值越界（网络标记与 chainId 不配对、收款方不是签名者本人、钉死的常量被改等）。
    FieldNotAllowed,
    /// `ApproveBuilderFee` 的 `builder` 不是本网 Sigla builder，或 `maxFeeRate` 不是精确的 `"0.05%"`。
    BuilderNotAllowed,
    /// 目的地址格式非法（非 42 位 hex / EIP-55 校验和错），或命中硬拦截清单
    /// （零地址 / HyperCore system address / 协议合约 / 签名者本人，ADR-0160 决策 3）。
    DestinationBlocked,
    /// `ApproveAgent` 的 `agentName` 不在白名单：`sigla-mobile valid_until <13 位毫秒>`（当前时钟 + 180 天 ± 10 min），
    /// 或 `sigla-<6 位 base32> valid_until <13 位毫秒>`（电脑设备 agent：当前时钟 + 30 天 ± 10 min；撤销：当前时钟后 ≤ 1 h + 10 min）。
    AgentNotAllowed,
    /// 这把 key 的档位不允许签这类内容（确认档 key 签静默档、静默档 key 签确认档或交易）。
    CrossTier,
    /// EVM 交易的 chainId 不在白名单。
    UnknownChain,
    /// EVM 交易的 `to`（或 approve 的 spender、transfer 的收款方）不在白名单。
    UnknownTarget,
    /// EVM 交易的函数 selector 不在该目标的放行清单里。
    UnknownSelector,
    /// approve 额度为无限 / 超上限，或为 0。
    UnboundedApproval,
    /// 带了不允许的原生币 value、创建合约、或带 access list。
    ValueNotAllowed,
    /// gasLimit 为 0 或超过单笔上限。
    GasNotAllowed,
    /// calldata 解不出该 selector 声明的参数。
    MalformedCalldata,
    /// 这类内容只能由金库按意图在原生侧生成（EIP-3009 `ReceiveWithAuthorization`、CCTP `batchDepositForBurnWithAuth`），
    /// 外部递入的一律拒签（SIGLA-1500）。
    ReservedForIntent,
    /// 登录原文不是本构建环境、本签名者的规范 Sigla 登录挑战（服务 / 用途 / 环境 / 地址 / 结构 / nonce / Request ID 任一不符），
    /// 或该环境的用户登录未开放（SIGLA-1630）。
    LoginNotAllowed,
    /// 登录挑战时效不对：已过期、尚未生效（超出时钟容忍度），或有效期不是恰好 5 分钟。
    LoginExpired,
}

/// 助记词无效的原因。`UnknownWord` 只报下标，不回显单词本身。
#[derive(Clone, Copy, Debug, PartialEq, Eq, uniffi::Enum)]
pub enum MnemonicIssue {
    BadWordCount,
    UnknownWord { index: u32 },
    BadChecksum,
}

#[derive(Debug, thiserror::Error, uniffi::Error)]
pub enum KeyVaultError {
    #[error("invalid mnemonic: {issue:?}")]
    InvalidMnemonic { issue: MnemonicIssue },
    #[error("invalid entropy length")]
    InvalidEntropy,
    #[error("unsupported word count")]
    UnsupportedWordCount,
    #[error("invalid derivation index")]
    InvalidDerivationIndex,
    #[error("invalid private key")]
    InvalidPrivateKey,
    #[error("invalid key blob")]
    InvalidKeyBlob,
    #[error("key role does not allow export")]
    ExportNotAllowed,
    #[error("invalid typed data: {msg}")]
    InvalidTypedData { msg: String },
    #[error("invalid transaction: {msg}")]
    InvalidTransaction { msg: String },
    #[error("rejected by signing policy: {reason:?}")]
    PolicyRejected { reason: PolicyRejection },
    #[error("signing failed")]
    SigningFailed,
    /// 批次为空、超过步数上限，或签名者地址格式非法。
    #[error("invalid signing batch: {msg}")]
    InvalidBatch { msg: String },
    /// 预备好的批次超过有效期，须重新 `prepare_batch`（重新确认）。
    #[error("prepared batch expired")]
    BatchExpired,
    /// 预备好的批次已被签过（或签过一次失败）：一次确认只换一次签名。
    #[error("prepared batch already consumed")]
    BatchConsumed,
    /// 签名 key 与批次预备时的签名者 / 角色不符。
    #[error("key does not match the prepared signer")]
    SignerMismatch,
    /// 不满足密码策略（≥ 9 字符 + zxcvbn ≥ 3）。
    #[error("backup password too weak")]
    WeakPassword,
    /// 密码错误与密文被篡改走同一个变体、同一句文案——不给暴力破解者提供 oracle。
    #[error("backup could not be decrypted")]
    DecryptionFailed,
    #[error("unsupported backup envelope: {msg}")]
    UnsupportedEnvelope { msg: String },
    #[error("malformed backup envelope")]
    MalformedEnvelope,
    #[error("invalid backup metadata")]
    InvalidBackupMetadata,
}

impl KeyVaultError {
    pub(crate) fn rejected(reason: PolicyRejection) -> Self {
        KeyVaultError::PolicyRejected { reason }
    }
}
