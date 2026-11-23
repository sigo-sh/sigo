#![allow(clippy::unwrap_used)]
//! viem 向量逐字节对拍（fixtures/viem-vectors.json，由 scripts/gen-viem-vectors.mjs 生成）。

mod common;

use alloy_consensus::{SignableTransaction, TxEip1559};
use alloy_dyn_abi::TypedData;
use alloy_primitives::{hex, keccak256, Address, Bytes, Signature, TxKind, B256, U256};
use common::{
    authorization_nonce_of, clock_ms, decode_hex, intent_case, intent_of, master_blob, request_of, silent_blob,
    tx_case, typed_data_case, vectors,
};
use sigla_key_vault::testing::{prepare_batch_at, sign_batch_at, sign_evm_transaction, sign_typed_data_at};
use sigla_key_vault::{
    derive_master_key, export_private_key, key_info, mnemonic_entropy_from_phrase, mnemonic_words, BatchStep, KeyRole,
    StepSignature,
};

#[test]
fn bip39_bip32_derivation_matches_viem() {
    let vectors = vectors();
    for case in vectors["mnemonics"].as_array().unwrap() {
        let phrase = case["phrase"].as_str().unwrap();
        let entropy = mnemonic_entropy_from_phrase(phrase.to_owned()).unwrap();
        assert_eq!(hex::encode_prefixed(&entropy), case["entropy"], "entropy of {phrase}");
        assert_eq!(mnemonic_words(entropy.clone()).unwrap().join(" "), phrase);

        for account in case["accounts"].as_array().unwrap() {
            let index = u32::try_from(account["index"].as_u64().unwrap()).unwrap();
            let material = derive_master_key(entropy.clone(), index).unwrap();
            assert_eq!(material.address, account["address"], "{phrase} #{index}");
            let info = key_info(material.key_blob.clone()).unwrap();
            assert_eq!(info.role, KeyRole::Master);
            assert_eq!(hex::encode_prefixed(export_private_key(material.key_blob).unwrap()), account["privateKey"]);
        }
    }
}

#[test]
fn eip712_hash_and_signature_match_viem_byte_for_byte() {
    let vectors = vectors();
    let cases = vectors["typedData"].as_array().unwrap();
    let confirmed = cases.iter().filter(|c| c["tier"] == "confirmed").count();
    let silent = cases.iter().filter(|c| c["tier"] == "silent").count();
    assert!(confirmed >= 3 && silent >= 3, "两类 typed data 各 ≥3 条（AC）");

    for case in cases {
        let name = case["name"].as_str().unwrap();
        let json = case["typedData"].to_string();
        let private_key = case["privateKey"].as_str().unwrap();

        // 哈希：alloy 的 EIP-712 编码 == viem hashTypedData
        let typed: TypedData = serde_json::from_str(&json).unwrap();
        let digest = typed.eip712_signing_hash().unwrap();
        assert_eq!(digest.to_string(), case["hash"], "{name} hash");

        // 签名：逐字节 == viem signTypedData（含 v ∈ {27, 28}）。按向量时钟评估（agentName 带死时间戳）
        let blob = if case["tier"] == "silent" { silent_blob(private_key) } else { master_blob(private_key) };
        let signature = sign_typed_data_at(blob, json, clock_ms()).unwrap();
        assert_eq!(hex::encode_prefixed(&signature), case["signature"], "{name} signature");

        // recid：v 指向的恢复点正是签名者地址
        assert!(signature[64] == 27 || signature[64] == 28);
        let parsed = Signature::from_raw(&signature).unwrap();
        let expected: Address = case["address"].as_str().unwrap().parse().unwrap();
        assert_eq!(parsed.recover_address_from_prehash(&digest).unwrap(), expected, "{name} recid");
        // 翻转 parity 必然恢复出别的地址——recid 不是碰巧对的
        let flipped = Signature::new(parsed.r(), parsed.s(), !parsed.v());
        assert_ne!(flipped.recover_address_from_prehash(&digest).ok(), Some(expected));
    }
}

#[test]
fn eip1559_encoding_and_signature_match_viem() {
    let vectors = vectors();
    for case in vectors["transactions"].as_array().unwrap() {
        let name = case["name"].as_str().unwrap();
        let request = request_of(case);

        // 未签名编码 == viem serializeTransaction；签名 digest == keccak256(未签名编码)
        let tx = TxEip1559 {
            chain_id: request.chain_id,
            nonce: request.nonce,
            gas_limit: request.gas_limit,
            max_fee_per_gas: request.max_fee_per_gas.parse().unwrap(),
            max_priority_fee_per_gas: request.max_priority_fee_per_gas.parse().unwrap(),
            to: TxKind::Call(request.to.parse().unwrap()),
            value: U256::from_str_radix(&request.value, 10).unwrap(),
            access_list: Default::default(),
            input: Bytes::from(request.data.clone()),
        };
        let mut unsigned = Vec::new();
        tx.encode_for_signing(&mut unsigned);
        assert_eq!(hex::encode_prefixed(&unsigned), case["unsignedSerialized"], "{name} unsigned");
        assert_eq!(tx.signature_hash(), keccak256(&unsigned));
        assert_eq!(tx.signature_hash().to_string(), case["signingHash"], "{name} signing hash");

        // 已签名编码与交易哈希 == viem signTransaction
        let signed = sign_evm_transaction(master_blob(case["privateKey"].as_str().unwrap()), request).unwrap();
        assert_eq!(hex::encode_prefixed(&signed.raw_transaction), case["signedSerialized"], "{name} signed");
        assert_eq!(signed.hash, case["hash"], "{name} hash");
        assert_eq!(B256::from_slice(&decode_hex(&signed.hash)), keccak256(&signed.raw_transaction));
    }
}

fn signed_tx(signature: &StepSignature) -> (String, String) {
    match signature {
        StepSignature::EvmTransaction { transaction } => {
            (hex::encode_prefixed(&transaction.raw_transaction), transaction.hash.clone())
        }
        other => panic!("expected a transaction, got {other:?}"),
    }
}

/// CCTP 入金意图（SIGLA-1500）：原生组装的 EIP-3009 授权 digest、内嵌签名的 calldata、整笔已签交易与 viem 逐字节一致。
#[test]
fn cctp_deposit_intent_matches_viem() {
    for case in vectors()["cctpDepositIntents"].as_array().unwrap() {
        let name = case["name"].as_str().unwrap();
        let blob = master_blob(case["privateKey"].as_str().unwrap());
        let now_ms = case["nowMs"].as_u64().unwrap();

        // 授权 typed data 本身（viem hashTypedData）与 alloy 动态编码一致——向量里的授权形态即原生组装的形态
        let authorization: TypedData = serde_json::from_str(&case["authorization"]["typedData"].to_string()).unwrap();
        assert_eq!(authorization.eip712_signing_hash().unwrap().to_string(), case["authorization"]["hash"], "{name}");

        let steps = vec![BatchStep::CctpDepositIntent { intent: intent_of(case) }];
        let address = case["address"].as_str().unwrap().to_owned();
        let prepared = prepare_batch_at(address, KeyRole::Master, steps, now_ms, authorization_nonce_of(case)).unwrap();
        assert_eq!(prepared.steps()[0].digest, case["authorization"]["hash"], "{name} bound digest");

        let signatures = sign_batch_at(prepared, blob, now_ms).unwrap();
        let (raw, hash) = signed_tx(&signatures[0]);
        assert_eq!(raw, case["signedSerialized"], "{name} signed tx");
        assert_eq!(hash, case["hash"], "{name} tx hash");
    }
}

/// 一批 4 步（同一把 key）：每步绑定的 digest 与签名产物都与 viem 一致，且同序。
#[test]
fn batch_digests_and_signatures_match_viem() {
    let agent = typed_data_case("hl-sdk-approve-agent-testnet");
    let builder_fee = typed_data_case("hl-sdk-approve-builder-fee-mainnet");
    let legacy = tx_case("legacy-bridge-deposit-arbitrum-one");
    let cctp = intent_case("cctp-deposit-intent-arbitrum-one");
    let address = legacy["address"].as_str().unwrap().to_owned();
    for case in [&agent, &builder_fee, &cctp] {
        assert_eq!(case["address"], address.as_str(), "同一把 key");
    }

    let steps = vec![
        BatchStep::TypedData { typed_data_json: agent["typedData"].to_string() },
        BatchStep::TypedData { typed_data_json: builder_fee["typedData"].to_string() },
        BatchStep::EvmTransaction { transaction: request_of(&legacy) },
        BatchStep::CctpDepositIntent { intent: intent_of(&cctp) },
    ];
    // agentName 的到期窗口按向量时钟算；CCTP 向量时钟在它的 ±10 min 内
    let now_ms = cctp["nowMs"].as_u64().unwrap();
    assert!(now_ms.abs_diff(clock_ms()) < 10 * 60 * 1000);
    let prepared = prepare_batch_at(address, KeyRole::Master, steps, now_ms, authorization_nonce_of(&cctp)).unwrap();
    let digests: Vec<String> = prepared.steps().into_iter().map(|step| step.digest).collect();
    let expected = [&agent["hash"], &builder_fee["hash"], &legacy["signingHash"], &cctp["authorization"]["hash"]];
    assert_eq!(digests, expected.map(|hash| hash.as_str().unwrap().to_owned()));

    let signatures = sign_batch_at(prepared, master_blob(legacy["privateKey"].as_str().unwrap()), now_ms).unwrap();
    assert_eq!(signatures.len(), 4);
    for (signature, case) in signatures[..2].iter().zip([&agent, &builder_fee]) {
        match signature {
            StepSignature::TypedData { signature } => assert_eq!(hex::encode_prefixed(signature), case["signature"]),
            other => panic!("expected typed data signature, got {other:?}"),
        }
    }
    assert_eq!(
        signed_tx(&signatures[2]),
        (legacy["signedSerialized"].as_str().unwrap().to_owned(), legacy["hash"].as_str().unwrap().to_owned())
    );
    assert_eq!(
        signed_tx(&signatures[3]),
        (cctp["signedSerialized"].as_str().unwrap().to_owned(), cctp["hash"].as_str().unwrap().to_owned())
    );
}
