//! BIP-32 私钥派生（CKDpriv），只服务 EVM 路径 `m/44'/60'/0'/0/{index}`。
//!
//! 自写而不用 `bip32` crate：后者的 `ExtendedKeyAttrs` 不清零 chain code 且 derive 了 `Debug`，
//! chain code + 非硬化子私钥足以反推父私钥，不满足「持私钥 / seed 的类型全部 zeroize」。
//! 本实现每一步的中间量（I、IL、chain code、私钥）都在 `Zeroizing` 里。
//! https://github.com/bitcoin/bips/blob/master/bip-0032.mediawiki#private-parent-key--private-child-key

use hmac::{Hmac, Mac};
use k256::ecdsa::SigningKey;
use k256::elliptic_curve::PrimeField;
use k256::{FieldBytes, Scalar};
use sha2::Sha512;
use zeroize::{Zeroize, ZeroizeOnDrop, Zeroizing};

use crate::error::KeyVaultError;

const HARDENED: u32 = 0x8000_0000;
/// BIP-44 EVM 前缀 `m/44'/60'/0'/0`。
const ETH_ACCOUNT_PREFIX: [u32; 4] = [44 | HARDENED, 60 | HARDENED, HARDENED, 0];

#[derive(ZeroizeOnDrop)]
pub(crate) struct ExtendedPrivateKey {
    key: Zeroizing<[u8; 32]>,
    chain_code: Zeroizing<[u8; 32]>,
}

impl ExtendedPrivateKey {
    fn master(seed: &[u8]) -> Result<Self, KeyVaultError> {
        let i = hmac_sha512(b"Bitcoin seed", &[seed])?;
        Self::from_i(&i, None)
    }

    fn derive_child(&self, index: u32) -> Result<Self, KeyVaultError> {
        let index_bytes = index.to_be_bytes();
        let i = if index & HARDENED != 0 {
            hmac_sha512(self.chain_code.as_slice(), &[&[0u8][..], self.key.as_slice(), &index_bytes[..]])?
        } else {
            let signing_key =
                SigningKey::from_slice(self.key.as_slice()).map_err(|_| KeyVaultError::InvalidDerivationIndex)?;
            let public = signing_key.verifying_key().to_encoded_point(true);
            hmac_sha512(self.chain_code.as_slice(), &[public.as_bytes(), &index_bytes[..]])?
        };
        Self::from_i(&i, Some(self.key.as_slice()))
    }

    /// I = IL ‖ IR：子私钥 = parse256(IL) + k_par (mod n)；IL ≥ n 或结果为 0 时该索引无效（概率 < 2^-127）。
    fn from_i(i: &[u8; 64], parent_key: Option<&[u8]>) -> Result<Self, KeyVaultError> {
        let mut il = scalar_from_bytes(&i[..32])?;
        if let Some(parent) = parent_key {
            let mut parent_scalar = scalar_from_bytes(parent)?;
            il += parent_scalar;
            parent_scalar.zeroize();
        }
        if bool::from(il.is_zero()) {
            il.zeroize();
            return Err(KeyVaultError::InvalidDerivationIndex);
        }
        let mut key = Zeroizing::new([0u8; 32]);
        let mut repr = il.to_repr();
        key.copy_from_slice(&repr);
        repr[..].zeroize();
        il.zeroize();
        let mut chain_code = Zeroizing::new([0u8; 32]);
        chain_code.copy_from_slice(&i[32..]);
        Ok(Self { key, chain_code })
    }
}

fn scalar_from_bytes(bytes: &[u8]) -> Result<Scalar, KeyVaultError> {
    let mut repr = FieldBytes::default();
    repr.copy_from_slice(bytes);
    let scalar = Option::<Scalar>::from(Scalar::from_repr(repr));
    repr[..].zeroize();
    scalar.ok_or(KeyVaultError::InvalidDerivationIndex)
}

fn hmac_sha512(key: &[u8], parts: &[&[u8]]) -> Result<Zeroizing<[u8; 64]>, KeyVaultError> {
    let mut mac = Hmac::<Sha512>::new_from_slice(key).map_err(|_| KeyVaultError::InvalidDerivationIndex)?;
    for part in parts {
        mac.update(part);
    }
    let mut digest = mac.finalize().into_bytes();
    let mut out = Zeroizing::new([0u8; 64]);
    out.copy_from_slice(&digest);
    digest[..].zeroize();
    Ok(out)
}

/// 按任意路径派生（单测对 BIP-32 官方向量用）。
fn derive_path(seed: &[u8], path: &[u32]) -> Result<ExtendedPrivateKey, KeyVaultError> {
    let mut node = ExtendedPrivateKey::master(seed)?;
    for &index in path {
        node = node.derive_child(index)?;
    }
    Ok(node)
}

/// 派生 EVM 账户私钥 `m/44'/60'/0'/0/{index}`。index 必须 < 2^31（末级非硬化，与 MetaMask / viem 一致）。
pub fn derive_eth_account(seed: &[u8], index: u32) -> Result<SigningKey, KeyVaultError> {
    if index & HARDENED != 0 {
        return Err(KeyVaultError::InvalidDerivationIndex);
    }
    let mut path = ETH_ACCOUNT_PREFIX.to_vec();
    path.push(index);
    let node = derive_path(seed, &path)?;
    SigningKey::from_slice(node.key.as_slice()).map_err(|_| KeyVaultError::InvalidDerivationIndex)
}

#[cfg(test)]
mod tests {
    use super::*;
    use alloy_primitives::hex;

    // BIP-32 官方 Test vector 1：https://github.com/bitcoin/bips/blob/master/bip-0032.mediawiki#test-vector-1
    // 只校验私钥与 chain code（xprv 序列化不在本 crate 范围内）。
    #[test]
    fn bip32_test_vector_1() {
        let seed = hex::decode("000102030405060708090a0b0c0d0e0f").unwrap();
        let cases: [(&[u32], &str, &str); 3] = [
            (
                &[],
                "e8f32e723decf4051aefac8e2c93c9c5b214313817cdb01a1494b917c8436b35",
                "873dff81c02f525623fd1fe5167eac3a55a049de3d314bb42ee227ffed37d508",
            ),
            (
                &[HARDENED],
                "edb2e14f9ee77d26dd93b4ecede8d16ed408ce149b6cd80b0715a2d911a0afea",
                "47fdacbd0f1097043b78c63c20c34ef4ed9a111d980047ad16282c7ae6236141",
            ),
            (
                &[HARDENED, 1, 2 | HARDENED, 2, 1_000_000_000],
                "471b76e389e528d6de6d816857e012c5455051cad6660850e58372a6c3e6e7c8",
                "c783e67b921d2beb8f6b389cc646d7263b4145701dadd2161548a8b078e65e9e",
            ),
        ];
        for (path, key, chain_code) in cases {
            let node = derive_path(&seed, path).unwrap();
            assert_eq!(hex::encode(node.key.as_slice()), key);
            assert_eq!(hex::encode(node.chain_code.as_slice()), chain_code);
        }
    }

    #[test]
    fn rejects_hardened_account_index() {
        assert!(matches!(derive_eth_account(&[7u8; 64], HARDENED), Err(KeyVaultError::InvalidDerivationIndex)));
    }
}
