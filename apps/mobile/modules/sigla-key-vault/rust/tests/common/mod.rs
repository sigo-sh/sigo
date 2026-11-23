#![allow(dead_code, clippy::unwrap_used)]
//! 集成测试共用：载入 viem 向量、按公开 blob 格式造 key。

use alloy_primitives::hex;
use serde_json::Value;
use sigla_key_vault::{import_master_key, CctpDepositIntent, EvmTransactionRequest};

pub fn vectors() -> Value {
    serde_json::from_str(include_str!("../../fixtures/viem-vectors.json")).unwrap()
}

/// 向量时钟（Unix 毫秒）：固定向量的 `agentName` 按它算到期时间，评估时注入同一个时钟。
pub fn clock_ms() -> u64 {
    vectors()["clockMs"].as_u64().unwrap()
}

pub fn decode_hex(s: &str) -> Vec<u8> {
    hex::decode(s.trim_start_matches("0x")).unwrap()
}

pub fn master_blob(private_key_hex: &str) -> Vec<u8> {
    import_master_key(decode_hex(private_key_hex)).unwrap().key_blob
}

/// 静默档 key 在生产里只能随机生成；对拍固定向量时按 blob 的公开格式（`b"BKV" ‖ 1 ‖ role=2 ‖ key`）手工拼。
pub fn silent_blob(private_key_hex: &str) -> Vec<u8> {
    let mut blob = b"BKV".to_vec();
    blob.extend_from_slice(&[1, 2]);
    blob.extend_from_slice(&decode_hex(private_key_hex));
    blob
}

pub fn find<'a>(list: &'a Value, name: &str) -> &'a Value {
    list.as_array().unwrap().iter().find(|v| v["name"] == name).unwrap()
}

pub fn typed_data_case(name: &str) -> Value {
    find(&vectors()["typedData"], name).clone()
}

pub fn tx_case(name: &str) -> Value {
    find(&vectors()["transactions"], name).clone()
}

pub fn request_of(case: &Value) -> EvmTransactionRequest {
    request_from(&case["request"])
}

pub fn request_from(r: &Value) -> EvmTransactionRequest {
    EvmTransactionRequest {
        chain_id: r["chainId"].as_u64().unwrap(),
        nonce: r["nonce"].as_u64().unwrap(),
        gas_limit: r["gasLimit"].as_str().unwrap().parse().unwrap(),
        max_fee_per_gas: r["maxFeePerGas"].as_str().unwrap().to_owned(),
        max_priority_fee_per_gas: r["maxPriorityFeePerGas"].as_str().unwrap().to_owned(),
        to: r["to"].as_str().unwrap().to_owned(),
        value: r["value"].as_str().unwrap().to_owned(),
        data: decode_hex(r["data"].as_str().unwrap()),
    }
}

pub fn intent_case(name: &str) -> Value {
    find(&vectors()["cctpDepositIntents"], name).clone()
}

pub fn intent_of(case: &Value) -> CctpDepositIntent {
    let i = &case["intent"];
    CctpDepositIntent {
        chain_id: i["chainId"].as_u64().unwrap(),
        amount: i["amount"].as_str().unwrap().to_owned(),
        max_fee: i["maxFee"].as_str().unwrap().to_owned(),
        nonce: i["nonce"].as_u64().unwrap(),
        gas_limit: i["gasLimit"].as_str().unwrap().parse().unwrap(),
        max_fee_per_gas: i["maxFeePerGas"].as_str().unwrap().to_owned(),
        max_priority_fee_per_gas: i["maxPriorityFeePerGas"].as_str().unwrap().to_owned(),
    }
}

/// 向量里固定的 CCTP 授权 nonce（生产里是 OS CSPRNG）。
pub fn authorization_nonce_of(case: &Value) -> [u8; 32] {
    decode_hex(case["authorizationNonce"].as_str().unwrap()).try_into().unwrap()
}
