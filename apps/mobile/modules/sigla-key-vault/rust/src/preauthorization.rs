//! 建号登录预授权（SIG-232，ADR-0362 §2–§3）：把新地址加进本机的那一次原生确认（意图 `CreateAccountAndSignIn`，一次
//! user presence）顺带签发一张 Sigla 登录预授权，壳随后联网取挑战、凭它签 SIWE，不再弹第二次确认面。
//!
//! 约束（任一不符即拒）：
//! - **仅限该 master 地址**：签发时钉死签名者；登录原文按它重建规范原文逐字节比对，签名 key 的地址 / 档位也要与它一致；
//! - **仅一次**：任何一次签名尝试——包括被拒的那次——都先取走预授权，之后同一张再也签不出（失败不留重试余地，重来 = 回 Chats 门）；
//! - **60 s**：签发后 `LOGIN_PREAUTHORIZATION_TTL_MS` 内有效，只认原生时钟；
//! - **只用于 `SignIn`**：批必须恰好是一步 `SiweLogin`（不能顺带设备 agent / builder fee，也不能是别的 typed data）。
//!
//! 签发本身不读私钥、不认证：「这次确认确实发生过、确实是为刚加进来的这个地址」由原生壳保证（确认面 + 同一 `LAContext`），
//! 这里只保证预授权不能被扩大使用。登录原文的策略判定与确认面路径同一套（`batch::prepare` → `siwe::evaluate`）。

use std::sync::{Arc, Mutex};

use alloy_primitives::Address;

use crate::batch::{self, BatchStep, PrepareContext, StepSignature};
use crate::error::KeyVaultError;
use crate::key::{KeyRole, VaultKey};
use crate::policy::summary::{IntentKind, PreviewSummary, RiskTier};

/// 预授权有效期（毫秒）：覆盖派生 / 写入之后「取挑战 → 签名」的一次网络往返。
pub const LOGIN_PREAUTHORIZATION_TTL_MS: u64 = 60 * 1000;

/// 一张登录预授权：不透明句柄，外语言只能读地址、作废，或原样交回 `sign_preauthorized_login`。
#[derive(uniffi::Object)]
pub struct LoginPreauthorization {
    signer: Address,
    issued_at_ms: u64,
    /// 用一次即置 false（含失败）。
    live: Mutex<bool>,
}

#[uniffi::export]
impl LoginPreauthorization {
    /// 预授权钉住的 master 地址（EIP-55）。
    pub fn signer_address(&self) -> String {
        self.signer.to_checksum(None)
    }

    /// 主动作废（取消 / 放弃登录时壳调用）。重复作废不算错。
    pub fn revoke(&self) {
        if let Ok(mut live) = self.live.lock() {
            *live = false;
        }
    }
}

impl std::fmt::Debug for LoginPreauthorization {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("LoginPreauthorization").field("signer", &self.signer).finish_non_exhaustive()
    }
}

pub fn issue(signer: Address, now_ms: u64) -> Arc<LoginPreauthorization> {
    Arc::new(LoginPreauthorization { signer, issued_at_ms: now_ms, live: Mutex::new(true) })
}

/// 建号确认面的意图摘要：低风险、无金额 / 流向 / 目的地址（不请求交易或转账权限）。
pub fn account_creation_summary() -> PreviewSummary {
    PreviewSummary::new(IntentKind::CreateAccountAndSignIn, RiskTier::Low)
}

pub fn sign(
    preauthorization: &LoginPreauthorization,
    steps: Vec<BatchStep>,
    key: &VaultKey,
    context: PrepareContext<'_>,
) -> Result<Vec<StepSignature>, KeyVaultError> {
    // 先作废再校验：任何一次尝试（含失败）都用掉这张预授权
    let was_live = {
        let mut live = preauthorization.live.lock().map_err(|_| KeyVaultError::SigningFailed)?;
        std::mem::replace(&mut *live, false)
    };
    if !was_live {
        return Err(KeyVaultError::BatchConsumed);
    }
    let age = context.now_ms.checked_sub(preauthorization.issued_at_ms).ok_or(KeyVaultError::BatchExpired)?;
    if age > LOGIN_PREAUTHORIZATION_TTL_MS {
        return Err(KeyVaultError::BatchExpired);
    }
    if !matches!(steps.as_slice(), [BatchStep::SiweLogin { .. }]) {
        return Err(KeyVaultError::InvalidBatch {
            msg: "a login preauthorization signs exactly one siweLogin step".to_owned(),
        });
    }
    let now_ms = context.now_ms;
    // 规范原文按预授权钉住的地址重建：原文绑的是别的账户 ⇒ `LoginNotAllowed`
    let prepared = batch::prepare(preauthorization.signer, KeyRole::Master, steps, context)?;
    // 防御：策略放行的必须是 SignIn 意图（单步 SiweLogin 恒成立，策略表将来变了这里兜住）
    let only_sign_in = prepared
        .steps()
        .iter()
        .all(|step| step.preview.summary.as_ref().is_some_and(|summary| summary.intent == IntentKind::SignIn));
    if !only_sign_in {
        return Err(KeyVaultError::InvalidBatch { msg: "a login preauthorization signs only sign-in".to_owned() });
    }
    // key 的地址 / 档位与预授权不符 ⇒ `SignerMismatch`
    batch::sign(&prepared, key, now_ms)
}
