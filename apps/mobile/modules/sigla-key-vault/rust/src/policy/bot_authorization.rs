//! Sigla Bot 委托授权的 attestation 验签（SIGLA-1828，ADR-0188 §2.4 步骤 2 / 4，ADR-0217 §4）。
//!
//! 服务端（bot Worker 的所有者 DO）签发 `BotAgentAuthorization` 请求，用 attestation key 以 EIP-712 签名；手机金库只签
//! **attestation 验签通过**的 `sigla-bot` 授权。这挡的是 T5「授权地址被调包」：端上 JS 被污染（OTA / 依赖投毒）或服务端响应
//! 被篡改时，攻击者造不出登记表里那把 key 的签名，确认面不会亮 bot 文案、也不会签——不存在「验签失败但降级成外部设备」。
//!
//! 契约（字段 / 类型 / domain）与服务端 `contexts/bot` 的 `AGENT_AUTHORIZATION_TYPES` / `AGENT_AUTHORIZATION_DOMAIN` 同一份，
//! 由 `tests/bot_authorization.rs` 对 viem 生成的向量（`fixtures/bot-authorization-vectors.json`）逐字节对拍。
//! domain 只有 `name` + `version`：这不是链上消息，跨网防重放靠 `network` 字段、跨 venue 靠 `venue` 字段。

use alloy_dyn_abi::TypedData;
use alloy_primitives::{Address, Signature, B256};
use serde::Deserialize;
use serde_json::json;

use super::registry::{self, Network};
use crate::error::{KeyVaultError, PolicyRejection};

/// bot 在 HL 上的 named agent 基名（ADR-0188 §2.3：与 `sigla-agent` / `sigla-mobile` / 设备 agent 并存、按名字顶替）。
pub const BOT_AGENT_NAME: &str = "sigla-bot";

const MINUTE_MS: u64 = 60 * 1000;
const DAY_MS: u64 = 24 * 60 * MINUTE_MS;
/// 请求寿命上限：`expiresAt − issuedAt ≤ 10 min`。
const MAX_REQUEST_TTL_MS: u64 = 10 * MINUTE_MS;
/// activate / rotate 的授权期限上限：min(HL 180 天, 90 天)（ADR-0217 §5）。
const MAX_DELEGATION_VALIDITY_MS: u64 = 90 * DAY_MS;
/// revoke 的丢弃授权期限上限（短效顶替到无人持有的地址）。
const MAX_REVOKE_VALIDITY_MS: u64 = 10 * MINUTE_MS;
/// 设备时钟落后服务端的容忍度：只放宽「issuedAt 不得晚于现在」一侧（同 SIWE 登录、服务端 `APPROVAL_NONCE_SKEW_MS`）。
/// 到期一侧不放宽：设备时钟超前只会更早拒签（失败关闭）。
pub const CLOCK_SKEW_MS: u64 = 60 * 1000;

/// 请求的种类：激活 / 续签顶替到 DO 新生成的委托 key，撤销顶替到无人持有的丢弃地址。
#[derive(Clone, Copy, Debug, PartialEq, Eq, uniffi::Enum)]
pub enum BotAuthorizationKind {
    Activate,
    Rotate,
    Revoke,
}

/// 服务端签发的请求原文（= `contexts/bot` 的 `BotAgentAuthorization`）。多一个字段、少一个字段都拒。
#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct RequestJson {
    venue: String,
    network: String,
    master: String,
    agent_address: String,
    kind: String,
    agent_name: String,
    valid_until: u64,
    issued_at: u64,
    expires_at: u64,
    request_id: String,
}

/// 验签通过、约束全部满足的授权：`approveAgent` 要与它逐字相等（`typed_data::agent_grant`）。
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct VerifiedBotAuthorization {
    pub network: Network,
    pub kind: BotAuthorizationKind,
    pub agent_address: Address,
    /// 含 ` valid_until <ms>` 后缀的完整名字。
    pub agent_name: String,
    pub valid_until_ms: u64,
}

fn reject() -> KeyVaultError {
    KeyVaultError::rejected(PolicyRejection::AgentNotAllowed)
}

fn network_of(name: &str) -> Option<Network> {
    match name {
        "mainnet" => Some(Network::Mainnet),
        "testnet" => Some(Network::Testnet),
        _ => None,
    }
}

fn kind_of(name: &str) -> Option<BotAuthorizationKind> {
    match name {
        "activate" => Some(BotAuthorizationKind::Activate),
        "rotate" => Some(BotAuthorizationKind::Rotate),
        "revoke" => Some(BotAuthorizationKind::Revoke),
        _ => None,
    }
}

/// 请求的 EIP-712 digest（domain `{name: "Sigla Bot", version: "1"}`，类型 `BotAgentAuthorization`）。
fn digest_of(request: &RequestJson) -> Result<B256, KeyVaultError> {
    let typed = json!({
        "types": {
            "EIP712Domain": [
                { "name": "name", "type": "string" },
                { "name": "version", "type": "string" },
            ],
            "BotAgentAuthorization": [
                { "name": "venue", "type": "string" },
                { "name": "network", "type": "string" },
                { "name": "master", "type": "address" },
                { "name": "agentAddress", "type": "address" },
                { "name": "kind", "type": "string" },
                { "name": "agentName", "type": "string" },
                { "name": "validUntil", "type": "uint64" },
                { "name": "issuedAt", "type": "uint64" },
                { "name": "expiresAt", "type": "uint64" },
                { "name": "requestId", "type": "string" },
            ],
        },
        "primaryType": "BotAgentAuthorization",
        "domain": { "name": "Sigla Bot", "version": "1" },
        "message": {
            "venue": request.venue,
            "network": request.network,
            "master": request.master,
            "agentAddress": request.agent_address,
            "kind": request.kind,
            "agentName": request.agent_name,
            "validUntil": request.valid_until,
            "issuedAt": request.issued_at,
            "expiresAt": request.expires_at,
            "requestId": request.request_id,
        },
    });
    let typed: TypedData = serde_json::from_value(typed).map_err(|_| reject())?;
    typed.eip712_signing_hash().map_err(|_| reject())
}

/// `0x` + 130 位 hex（65 B `r ‖ s ‖ v`，v ∈ {0, 1, 27, 28}）→ 恢复签发地址。
fn recover_attester(digest: &B256, attestation: &str) -> Option<Address> {
    let hex = attestation.strip_prefix("0x")?;
    if hex.len() != 130 || !hex.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    let bytes: Vec<u8> =
        (0..65).map(|i| u8::from_str_radix(&hex[i * 2..i * 2 + 2], 16)).collect::<Result<_, _>>().ok()?;
    let signature = Signature::try_from(bytes.as_slice()).ok()?;
    signature.recover_address_from_prehash(digest).ok()
}

/// 评估上下文：签名者、原生时钟、按网络取 attestation 登记表（生产 = `Network::bot_attesters`，测试注入）。
pub struct AttestationContext<'a> {
    pub signer: Address,
    pub now_ms: u64,
    pub attesters: &'a dyn Fn(Network) -> Vec<Address>,
}

/// 验 attestation 并核请求约束（ADR-0188 §2.4 步骤 4）。任一不符 ⇒ `AgentNotAllowed`。
///
/// - 签发地址 ∈ 该请求网络的登记表（当前 + 下一把）；
/// - `venue` = `"hl"`，`master` = 签名者；
/// - `agentName` = `sigla-bot valid_until <validUntil>`；
/// - `0 < expiresAt − issuedAt ≤ 10 min`，原生时钟 ∈ `[issuedAt − 60 s, expiresAt]`；
/// - `validUntil` 晚于现在，且 activate / rotate ≤ `issuedAt + 90 d`、revoke ≤ `issuedAt + 10 min`。
pub fn verify(
    context: &AttestationContext<'_>,
    authorization_json: &str,
    attestation: &str,
) -> Result<VerifiedBotAuthorization, KeyVaultError> {
    let request: RequestJson = serde_json::from_str(authorization_json).map_err(|_| reject())?;
    let network = network_of(&request.network).ok_or_else(reject)?;
    let attester = recover_attester(&digest_of(&request)?, attestation).ok_or_else(reject)?;
    if !(context.attesters)(network).contains(&attester) {
        return Err(reject());
    }
    let kind = kind_of(&request.kind).ok_or_else(reject)?;
    let master = registry::parse_strict_address(&request.master).ok_or_else(reject)?;
    let agent_address = registry::parse_strict_address(&request.agent_address).ok_or_else(reject)?;
    if request.venue != "hl"
        || master != context.signer
        || request.agent_name != format!("{BOT_AGENT_NAME} valid_until {}", request.valid_until)
    {
        return Err(reject());
    }
    let ttl = request.expires_at.checked_sub(request.issued_at).ok_or_else(reject)?;
    if ttl == 0 || ttl > MAX_REQUEST_TTL_MS {
        return Err(reject());
    }
    let now = context.now_ms;
    if now.saturating_add(CLOCK_SKEW_MS) < request.issued_at || now > request.expires_at {
        return Err(reject());
    }
    let max_validity = match kind {
        BotAuthorizationKind::Activate | BotAuthorizationKind::Rotate => MAX_DELEGATION_VALIDITY_MS,
        BotAuthorizationKind::Revoke => MAX_REVOKE_VALIDITY_MS,
    };
    if request.valid_until <= now || request.valid_until > request.issued_at.saturating_add(max_validity) {
        return Err(reject());
    }
    Ok(VerifiedBotAuthorization {
        network,
        kind,
        agent_address,
        agent_name: request.agent_name,
        valid_until_ms: request.valid_until,
    })
}

/// 测试用：请求原文的 digest（签测试 attestation、与 viem 向量对拍）。
pub fn digest_of_json(authorization_json: &str) -> Result<B256, KeyVaultError> {
    let request: RequestJson = serde_json::from_str(authorization_json).map_err(|_| reject())?;
    digest_of(&request)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn production_registry_holds_the_attesters_issued_for_sigla_1827() {
        // SIGLA-1827 建的两个 Secrets Store secret 打印出的地址；轮换时先在这里加「下一把」、发原生包，再换 secret 值。
        let expected = [
            (Network::Testnet, "0x73DFd841a34798693C85a449139959E148f93844"),
            (Network::Mainnet, "0x55aDefEDDF6A02A7d1e1d42A0C863C36D9420e05"),
        ];
        for (network, address) in expected {
            let parsed = registry::parse_strict_address(address);
            assert!(parsed.is_some(), "{address} must be a valid EIP-55 address");
            assert_eq!(network.bot_attesters(), parsed.as_slice());
        }
    }
}
