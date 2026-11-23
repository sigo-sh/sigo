//! Sigla 用户登录 SIWE（ERC-4361）受限签名策略（SIGLA-1630，ADR-0189 决策 1 / 2）。
//!
//! 不是通用 `personal_sign`：只放行 Sigla User API 签发的那一种登录挑战。原生按**构建环境**（壳从自己的配置读，
//! JS 递不进来）取可信配置，把消息里由服务端填的四个变量（nonce / Issued At / Expiration Time / Request ID）解出来校验形态，
//! 再用可信配置 + 签名者地址重建规范原文并**逐字节**比对——domain / URI / chainId / statement / version / 地址 / 行序 /
//! 换行 / 多余字段任一不同即拒，没有「尽力解析」。放行后签的就是这份原文的 EIP-191 digest。
//!
//! 可信配置与正反向样本的唯一源：`docs/api/user-foundation/siwe-login-vectors.json`（服务端 `contexts/users` 同一份对拍）；
//! 本文件常量与它的 `trustedConfigs` 由 `tests/siwe_login.rs` 逐项对拍。规范原文形状同 viem `createSiweMessage`
//! （服务端生成器）：https://eips.ethereum.org/EIPS/eip-4361

use alloy_primitives::{eip191_hash_message, Address, B256};

use super::summary::{IntentKind, RiskTier};
use super::{preview_field, PreviewSummary, SigningPreview, SigningTier};
use crate::error::{KeyVaultError, PolicyRejection};

/// 原生确认面的动作名（文案目录 `actions` 的 key）。
pub const ACTION: &str = "siglaLogin";

/// 签名 statement：与功能无关（SIGLA-1617）、也不写会话时长（SIGLA-2064），bot 等模块引用同一会话、
/// 或会话寿命策略调整时都不必改原生策略。旧的「for up to 30 days」原文不留兼容，逐字节比对即拒签。
pub const STATEMENT: &str = "Sign in to Sigla. No trading or fund access.";

/// 挑战有效期：`Expiration Time − Issued At` 必须恰好等于它（服务端 `CHALLENGE_TTL_MS`）。
pub const CHALLENGE_TTL_MS: u64 = 5 * 60 * 1000;

/// 设备时钟落后服务端的容忍度：只放宽「Issued At 不得晚于现在」这一侧。到期一侧不放宽——设备时钟超前只会让
/// 原生更早拒签（失败关闭），不会让过期挑战被签出。与通知授权（`registerNotifications.ts`）的 60 s 同口径。
pub const CLOCK_SKEW_MS: u64 = 60 * 1000;

/// 构建环境（壳从原生配置读：iOS `Info.plist` 的 `SiglaUserAuthEnvironment`，由 config plugin 按构建期 HL 网络写入）。
#[derive(Clone, Copy, Debug, PartialEq, Eq, uniffi::Enum)]
pub enum LoginEnvironment {
    Testnet,
    Mainnet,
}

/// 一个环境的可信配置（= 样本文件 `trustedConfigs.<env>`）。
pub struct TrustedConfig {
    pub domain: &'static str,
    pub uri: &'static str,
    pub chain_id: u64,
    /// 未开放的环境整体拒签（mainnet 用户体系未上线，ADR-0189 状态）。
    pub open: bool,
}

pub const TESTNET: TrustedConfig = TrustedConfig {
    domain: "api.testnet.sigla.pro",
    uri: "https://api.testnet.sigla.pro/api/user/v1/auth/session",
    chain_id: 11_155_111,
    open: true,
};

pub const MAINNET: TrustedConfig = TrustedConfig {
    domain: "api.sigla.pro",
    uri: "https://api.sigla.pro/api/user/v1/auth/session",
    chain_id: 1,
    open: false,
};

pub fn trusted_config(environment: LoginEnvironment) -> &'static TrustedConfig {
    match environment {
        LoginEnvironment::Testnet => &TESTNET,
        LoginEnvironment::Mainnet => &MAINNET,
    }
}

/// 放行结果：确认面 preview + 待签 EIP-191 digest + 挑战到期时刻（签名时再核一次，确认面上停留过久即作废）。
pub struct ApprovedLogin {
    pub preview: SigningPreview,
    pub digest: B256,
    pub expires_at_ms: u64,
}

pub struct LoginContext<'a> {
    pub signer: Address,
    pub environment: LoginEnvironment,
    /// 调用方将要兑换的挑战 ID：原文的 Request ID 必须是它（签的就是将被兑换的那一份）。
    pub request_id: &'a str,
    pub now_ms: u64,
    pub clock_skew_ms: u64,
}

fn not_allowed() -> KeyVaultError {
    KeyVaultError::rejected(PolicyRejection::LoginNotAllowed)
}

/// 规范原文（与服务端 `createSiweMessage` 逐字节一致的那一种形状）。
fn canonical(
    config: &TrustedConfig,
    signer: Address,
    nonce: &str,
    issued_at: &str,
    expires_at: &str,
    request_id: &str,
) -> String {
    format!(
        "{domain} wants you to sign in with your Ethereum account:\n{address}\n\n{STATEMENT}\n\nURI: {uri}\nVersion: 1\n\
         Chain ID: {chain_id}\nNonce: {nonce}\nIssued At: {issued_at}\nExpiration Time: {expires_at}\nRequest ID: {request_id}",
        domain = config.domain,
        address = signer.to_checksum(None),
        uri = config.uri,
        chain_id = config.chain_id,
    )
}

/// 取第 `index` 行、去掉固定前缀。行不在或前缀不符 ⇒ 拒（规范比对兜底，这里只为把变量解出来）。
fn line_value<'m>(lines: &[&'m str], index: usize, prefix: &str) -> Result<&'m str, KeyVaultError> {
    lines.get(index).and_then(|line| line.strip_prefix(prefix)).ok_or_else(not_allowed)
}

fn is_lower_hex(value: &str, len: usize) -> bool {
    value.len() == len && value.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

/// 小写 UUID（8-4-4-4-12）：服务端 `crypto.randomUUID()` 的形态。
fn is_uuid(value: &str) -> bool {
    let parts: Vec<&str> = value.split('-').collect();
    parts.len() == 5 && parts.iter().zip([8, 4, 4, 4, 12]).all(|(part, len)| is_lower_hex(part, len))
}

/// `YYYY-MM-DDTHH:mm:ss.sssZ`（`Date#toISOString`）→ Unix 毫秒。其余写法（无毫秒、时区偏移、越界日期）一律拒。
fn parse_iso_ms(value: &str) -> Option<u64> {
    let b = value.as_bytes();
    if b.len() != 24
        || b[4] != b'-'
        || b[7] != b'-'
        || b[10] != b'T'
        || b[13] != b':'
        || b[16] != b':'
        || b[19] != b'.'
        || b[23] != b'Z'
    {
        return None;
    }
    let num = |range: std::ops::Range<usize>| -> Option<u64> {
        let digits = value.get(range)?;
        digits.bytes().all(|c| c.is_ascii_digit()).then(|| digits.parse().ok())?
    };
    let (year, month, day) = (num(0..4)?, num(5..7)?, num(8..10)?);
    let (hour, minute, second, millis) = (num(11..13)?, num(14..16)?, num(17..19)?, num(20..23)?);
    let leap = (year % 4 == 0 && year % 100 != 0) || year % 400 == 0;
    let month_days = [31, if leap { 29 } else { 28 }, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    if year < 1970 || !(1..=12).contains(&month) || hour > 23 || minute > 59 || second > 59 {
        return None;
    }
    let max_day = *month_days.get(usize::try_from(month - 1).ok()?)?;
    if day < 1 || day > max_day {
        return None;
    }
    let days_before_year: u64 =
        (1970..year).map(|y| if (y % 4 == 0 && y % 100 != 0) || y % 400 == 0 { 366 } else { 365 }).sum();
    let days_before_month: u64 = month_days.iter().take(usize::try_from(month - 1).ok()?).sum();
    let days = days_before_year + days_before_month + day - 1;
    Some((((days * 24 + hour) * 60 + minute) * 60 + second) * 1000 + millis)
}

/// 评估一份登录原文。拒因只分两种：内容不是本环境、本签名者的规范登录挑战（`LoginNotAllowed`），
/// 或时效不对（`LoginExpired`：已过期 / 尚未生效 / 有效期不是恰好 5 分钟）。
pub fn evaluate(context: LoginContext<'_>, message: &str) -> Result<ApprovedLogin, KeyVaultError> {
    let config = trusted_config(context.environment);
    if !config.open {
        return Err(not_allowed());
    }
    let lines: Vec<&str> = message.split('\n').collect();
    let nonce = line_value(&lines, 8, "Nonce: ")?;
    let issued_at = line_value(&lines, 9, "Issued At: ")?;
    let expires_at = line_value(&lines, 10, "Expiration Time: ")?;
    let request_id = line_value(&lines, 11, "Request ID: ")?;
    if !is_lower_hex(nonce, 32) || !is_uuid(request_id) || request_id != context.request_id {
        return Err(not_allowed());
    }
    let (Some(issued_ms), Some(expires_ms)) = (parse_iso_ms(issued_at), parse_iso_ms(expires_at)) else {
        return Err(not_allowed());
    };
    if message != canonical(config, context.signer, nonce, issued_at, expires_at, request_id) {
        return Err(not_allowed());
    }
    if expires_ms.checked_sub(issued_ms) != Some(CHALLENGE_TTL_MS)
        || context.now_ms.saturating_add(context.clock_skew_ms) < issued_ms
        || context.now_ms >= expires_ms
    {
        return Err(KeyVaultError::rejected(PolicyRejection::LoginExpired));
    }
    // 确认面逐项展示原文里的全部可变内容；原文其余部分是固定模板（上面逐字节比对过）
    let fields = vec![
        preview_field("siweDomain", config.domain.to_owned()),
        preview_field("siweAddress", context.signer.to_checksum(None)),
        preview_field("siweStatement", STATEMENT.to_owned()),
        preview_field("siweUri", config.uri.to_owned()),
        preview_field("siweVersion", "1".to_owned()),
        preview_field("chainId", config.chain_id.to_string()),
        preview_field("nonce", nonce.to_owned()),
        preview_field("siweIssuedAt", issued_at.to_owned()),
        preview_field("siweExpirationTime", expires_at.to_owned()),
        preview_field("siweRequestId", request_id.to_owned()),
    ];
    Ok(ApprovedLogin {
        preview: SigningPreview {
            tier: SigningTier::Confirmed,
            action: ACTION.to_owned(),
            chain_id: config.chain_id,
            fields,
            notes: Vec::new(),
            summary: Some(PreviewSummary::new(IntentKind::SignIn, RiskTier::Low)),
        },
        digest: eip191_hash_message(message),
        expires_at_ms: expires_ms,
    })
}

#[cfg(test)]
mod tests {
    use super::parse_iso_ms;

    #[test]
    fn iso_timestamps_parse_only_in_to_iso_string_form() {
        assert_eq!(parse_iso_ms("1970-01-01T00:00:00.000Z"), Some(0));
        assert_eq!(parse_iso_ms("2026-10-22T08:00:00.000Z"), Some(1_792_656_000_000));
        assert_eq!(parse_iso_ms("2024-02-29T23:59:59.999Z"), Some(1_709_251_199_999));
        for bad in [
            "2026-10-22T08:00:00Z",
            "2026-10-22T08:00:00.000+00:00",
            "2023-02-29T00:00:00.000Z",
            "2026-13-01T00:00:00.000Z",
            "2026-10-22T24:00:00.000Z",
            "2026-10-22t08:00:00.000Z",
            "+026-10-22T08:00:00.000Z",
        ] {
            assert_eq!(parse_iso_ms(bad), None, "{bad}");
        }
    }
}
