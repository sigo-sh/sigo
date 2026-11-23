//! 云备份密码策略（SIGLA-1486；长度下限 12 → 9 见 ADR-0212）：≥ 9 字符（NFC 后按 Unicode 标量计）且 zxcvbn 评分 ≥ 3。
//!
//! 判官只有这一份：原生密码输入 view 逐键调 `assess` 给 JS 回「够不够强」，密钥文件封装（`backup_keys::seal_key_file`，开开关 / 改密码）前再判一次——
//! 两端（iOS / Android）不可能各判各的，被攻破的 JS 也绕不过（JS 从不经手密码本身）。
//! zxcvbn 是 Dropbox 原版的 Rust 移植（同一套模式匹配 + 词典 + 评分阈值）：
//! <https://github.com/dropbox/zxcvbn#usage>（score 3 = "safely unguessable"，约 10^8–10^10 次猜测）。
//!
//! 已知限制：zxcvbn 内部会拷出小写化等中间字符串、不清零——与 UniFFI 的 String 入参同一处限制，记入审计包。

use unicode_normalization::UnicodeNormalization;
use zeroize::Zeroizing;

pub const MIN_PASSWORD_CHARS: usize = 9;
/// zxcvbn 评分门槛（0–4）。
pub const MIN_PASSWORD_SCORE: u8 = 3;

/// 一次密码评估。`score` 只是 0–4 的强度档，给强度条用；不含密码任何片段。
#[derive(Clone, Copy, Debug, PartialEq, Eq, uniffi::Record)]
pub struct PasswordAssessment {
    pub long_enough: bool,
    pub score: u8,
    pub acceptable: bool,
}

/// 密码先做 NFC 规范化：同一密码在 iOS / Android 输入法下可能产出不同 Unicode 组合形态，不规范化就会跨端打不开。
pub(crate) fn normalize(password: &str) -> Zeroizing<String> {
    // NFC 最多把长度放大 3 倍（UAX #15 §9）：一次预留够，避免扩容把未清零的旧缓冲留在堆上
    let mut normalized = Zeroizing::new(String::with_capacity(password.len() * 3));
    password.nfc().for_each(|c| normalized.push(c));
    normalized
}

/// 评估已规范化的密码。
pub(crate) fn assess_normalized(password: &str) -> PasswordAssessment {
    let long_enough = password.chars().count() >= MIN_PASSWORD_CHARS;
    let score = if password.is_empty() { 0 } else { u8::from(zxcvbn::zxcvbn(password, &[]).score()) };
    PasswordAssessment { long_enough, score, acceptable: long_enough && score >= MIN_PASSWORD_SCORE }
}

pub fn assess(password: &str) -> PasswordAssessment {
    assess_normalized(&normalize(password))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn length_floor_and_score_gate_are_both_required() {
        // 够长但全是常见词 / 键盘序列：zxcvbn 判弱
        for weak in ["passwordpassword", "123456789012", "qwertyuiopasdf", "aaaaaaaaaaaaaaaa"] {
            let assessment = assess(weak);
            assert!(assessment.long_enough, "{weak}");
            assert!(!assessment.acceptable, "{weak} scored {}", assessment.score);
        }
        // 9 位但是常见词 + 数字：长度过、zxcvbn 判弱
        let common = assess("password1");
        assert!(common.long_enough);
        assert!(!common.acceptable);
        // 不够长（8 位）：zxcvbn 按每位 10 种估暴力穷举，8 位随机串封顶 10^8 次猜测 = score 2，9 位起才可能到 3
        let short = assess("Qz7#vLp2");
        assert!(!short.long_enough);
        assert!(!short.acceptable);
        // 两样都过：恰好 9 位的随机串与长口令
        for strong in ["Qz7#vLp2a", "violet-harbor-71-quietly"] {
            let assessment = assess(strong);
            assert!(
                assessment.long_enough && assessment.score >= MIN_PASSWORD_SCORE && assessment.acceptable,
                "{strong} scored {}",
                assessment.score
            );
        }
        assert_eq!(assess(""), PasswordAssessment { long_enough: false, score: 0, acceptable: false });
    }

    #[test]
    fn length_counts_unicode_scalars_after_nfc() {
        // 分解形态的 é 占两个标量；NFC 后是一个——长度按规范化后计，两端判定一致
        let decomposed = "cafe\u{301}cabs";
        assert_eq!(decomposed.chars().count(), 9);
        assert!(!assess(decomposed).long_enough);
    }
}
