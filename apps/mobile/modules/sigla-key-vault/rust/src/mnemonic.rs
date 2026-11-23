//! BIP-39 助记词：生成、导入校验、展示用单词表、seed。
//!
//! 壳落盘的是**熵**（16 / 32 B），不是助记词字符串也不是 64 B seed：熵最短、可还原助记词供备份展示，
//! seed 只在派生时临时算出、用完清零。不支持 BIP-39 passphrase（v1 范围外，与主流移动钱包一致）。
//! https://github.com/bitcoin/bips/blob/master/bip-0039.mediawiki

use bip39::{Language, Mnemonic};
use rand_core::{OsRng, RngCore};
use zeroize::Zeroizing;

use crate::error::{KeyVaultError, MnemonicIssue};

pub const SEED_LEN: usize = 64;

/// BIP-39 合法熵长度：128–256 bit、步长 32 bit（12 / 15 / 18 / 21 / 24 词）。
pub fn is_valid_entropy_len(len: usize) -> bool {
    matches!(len, 16 | 20 | 24 | 28 | 32)
}

/// 生成新助记词的熵。只开 12 词（128 bit，主流默认）与 24 词（256 bit）。
pub fn generate_entropy(word_count: u8) -> Result<Zeroizing<Vec<u8>>, KeyVaultError> {
    let len = match word_count {
        12 => 16,
        24 => 32,
        _ => return Err(KeyVaultError::UnsupportedWordCount),
    };
    let mut entropy = Zeroizing::new(vec![0u8; len]);
    OsRng.fill_bytes(&mut entropy);
    Ok(entropy)
}

/// 导入：规范化（小写、折叠空白；NFKD 由 bip39 内部做）并校验单词表与 checksum，返回熵。接受 12 / 15 / 18 / 21 / 24 词。
pub fn entropy_from_phrase(phrase: &str) -> Result<Zeroizing<Vec<u8>>, KeyVaultError> {
    // 逐字符写进预留好容量的 Zeroizing 缓冲：不经 join / to_lowercase 的中间 String（那些不会被清零）
    // 小写化最多把 UTF-8 长度放大 3 倍：一次预留够，避免扩容把未清零的旧缓冲留在堆上
    let mut normalized = Zeroizing::new(String::with_capacity(phrase.len() * 3));
    for (i, word) in phrase.split_whitespace().enumerate() {
        if i > 0 {
            normalized.push(' ');
        }
        word.chars().flat_map(char::to_lowercase).for_each(|c| normalized.push(c));
    }
    let mnemonic = Mnemonic::parse_in(Language::English, normalized.as_str()).map_err(map_bip39_error)?;
    Ok(Zeroizing::new(mnemonic.to_entropy()))
}

/// 由熵还原助记词单词（原生展示 view 用）。
pub fn words(entropy: &[u8]) -> Result<Vec<String>, KeyVaultError> {
    let mnemonic = mnemonic_from_entropy(entropy)?;
    Ok(mnemonic.words().map(str::to_owned).collect())
}

/// BIP-39 seed（PBKDF2-HMAC-SHA512 × 2048，空 passphrase）。
pub fn seed(entropy: &[u8]) -> Result<Zeroizing<[u8; SEED_LEN]>, KeyVaultError> {
    let mnemonic = mnemonic_from_entropy(entropy)?;
    Ok(Zeroizing::new(mnemonic.to_seed_normalized("")))
}

fn mnemonic_from_entropy(entropy: &[u8]) -> Result<Mnemonic, KeyVaultError> {
    if !is_valid_entropy_len(entropy.len()) {
        return Err(KeyVaultError::InvalidEntropy);
    }
    // `Mnemonic` 开了 bip39 的 zeroize feature：ZeroizeOnDrop
    Mnemonic::from_entropy_in(Language::English, entropy).map_err(|_| KeyVaultError::InvalidEntropy)
}

fn map_bip39_error(error: bip39::Error) -> KeyVaultError {
    let issue = match error {
        bip39::Error::BadWordCount(_) => MnemonicIssue::BadWordCount,
        bip39::Error::UnknownWord(index) => {
            MnemonicIssue::UnknownWord { index: u32::try_from(index).unwrap_or(u32::MAX) }
        }
        _ => MnemonicIssue::BadChecksum,
    };
    KeyVaultError::InvalidMnemonic { issue }
}

#[cfg(test)]
mod tests {
    use super::*;

    const ABANDON_12: &str =
        "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";

    #[test]
    fn generates_requested_lengths() {
        assert_eq!(generate_entropy(12).unwrap().len(), 16);
        assert_eq!(generate_entropy(24).unwrap().len(), 32);
        assert!(matches!(generate_entropy(18), Err(KeyVaultError::UnsupportedWordCount)));
        assert_ne!(*generate_entropy(12).unwrap(), *generate_entropy(12).unwrap());
    }

    #[test]
    fn phrase_roundtrip_with_messy_input() {
        let entropy = entropy_from_phrase(
            "  Abandon abandon\tabandon abandon abandon abandon abandon abandon abandon abandon abandon ABOUT \n",
        )
        .unwrap();
        assert_eq!(*entropy, vec![0u8; 16]);
        assert_eq!(words(&entropy).unwrap().join(" "), ABANDON_12);
    }

    #[test]
    fn imports_every_bip39_word_count() {
        // 导入收 12 / 15 / 18 / 21 / 24 全部长度（bip39 换大版本时的守卫，SIGLA-1498）
        for (word_count, entropy_len) in [(12, 16), (15, 20), (18, 24), (21, 28), (24, 32)] {
            let entropy = vec![0x7fu8; entropy_len];
            let phrase = words(&entropy).unwrap();
            assert_eq!(phrase.len(), word_count);
            assert_eq!(*entropy_from_phrase(&phrase.join(" ")).unwrap(), entropy);
        }
    }

    #[test]
    fn rejects_bad_phrases_without_echoing_words() {
        let unknown = entropy_from_phrase(
            "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon zzzzzz",
        )
        .unwrap_err();
        assert!(matches!(unknown, KeyVaultError::InvalidMnemonic { issue: MnemonicIssue::UnknownWord { index: 11 } }));
        assert!(!unknown.to_string().contains("zzzzzz"));

        let checksum = entropy_from_phrase(&ABANDON_12.replace("about", "abandon")).unwrap_err();
        assert!(matches!(checksum, KeyVaultError::InvalidMnemonic { issue: MnemonicIssue::BadChecksum }));

        let count = entropy_from_phrase("abandon abandon abandon").unwrap_err();
        assert!(matches!(count, KeyVaultError::InvalidMnemonic { issue: MnemonicIssue::BadWordCount }));
    }

    #[test]
    fn seed_matches_viem_vectors() {
        // 空 passphrase 的 PBKDF2 seed 逐字节对拍 viem（@scure/bip39 mnemonicToSeedSync）
        let vectors: serde_json::Value = serde_json::from_str(include_str!("../fixtures/viem-vectors.json")).unwrap();
        for case in vectors["mnemonics"].as_array().unwrap() {
            let entropy = entropy_from_phrase(case["phrase"].as_str().unwrap()).unwrap();
            let seed = seed(&entropy).unwrap();
            assert_eq!(alloy_primitives::hex::encode_prefixed(seed.as_slice()), case["seed"]);
        }
        assert!(matches!(seed(&[0u8; 15]), Err(KeyVaultError::InvalidEntropy)));
    }
}
