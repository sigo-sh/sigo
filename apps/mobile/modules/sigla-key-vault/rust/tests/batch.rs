#![allow(clippy::unwrap_used)]
//! 原子批签（SIGLA-1500）：prepare 定下的内容才是签名内容、整批同生同死、CCTP 意图的原生组装、JS 递入的授权一律拒。

mod common;

use alloy_consensus::transaction::SignerRecoverable;
use alloy_consensus::{Transaction, TxEnvelope};
use alloy_dyn_abi::TypedData;
use alloy_eips::eip2718::Decodable2718;
use alloy_primitives::{address, Address, Signature, B256, U256};
use alloy_sol_types::{sol, SolCall};
use common::{
    authorization_nonce_of, clock_ms, intent_case, intent_of, master_blob, request_from, request_of, tx_case,
    typed_data_case,
};
use serde_json::{json, Value};
use sigla_key_vault::testing::{prepare_batch_at, sign_batch_at, CCTP_AUTH_WINDOW_SECS};
use sigla_key_vault::{
    generate_silent_key, key_info, prepare_batch, sign_batch, BatchStep, CctpDepositIntent, EvmTransactionRequest,
    KeyRole, KeyVaultError, PolicyRejection, PreparedBatch, RiskTier, StepSignature, MAX_BATCH_STEPS,
    PREPARED_BATCH_TTL_MS,
};
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

sol! {
    struct ReceiveWithAuthorizationData {
        uint256 amount;
        uint256 authValidAfter;
        uint256 authValidBefore;
        bytes32 authNonce;
        uint8 v;
        bytes32 r;
        bytes32 s;
    }
    struct DepositForBurnData {
        uint256 amount;
        uint32 destinationDomain;
        bytes32 mintRecipient;
        bytes32 destinationCaller;
        uint256 maxFee;
        uint32 minFinalityThreshold;
        bytes hookData;
    }
    function batchDepositForBurnWithAuth(
        ReceiveWithAuthorizationData _receiveWithAuthorizationData,
        DepositForBurnData _depositForBurnData
    );
}

const TESTNET_CCTP_EXTENSION: Address = address!("0x8E4e3d0E95C1bEC4F3eC7F69aa48473E0Ab6eB8D");
const TESTNET_CCTP_FORWARDER: Address = address!("0x02e39ECb8368b41bF68FF99ff351aC9864e5E2a2");
const TESTNET_CIRCLE_USDC: Address = address!("0x75faf114eafb1BDbe2F0316DF893fd58CE46AA4d");

/// 同一把 key（anvil #1）的三步合法批：builder fee（typed data）+ HYPE→Core（交易）+ CCTP 入金意图。
struct Fixture {
    address: String,
    blob: Vec<u8>,
    builder_fee: Value,
    hype: EvmTransactionRequest,
    intent: CctpDepositIntent,
    nonce: [u8; 32],
}

fn fixture() -> Fixture {
    let builder_fee = typed_data_case("hl-sdk-approve-builder-fee-testnet");
    let hype = tx_case("hyperevm-native-hype-to-core-testnet");
    let cctp = intent_case("cctp-deposit-intent-arbitrum-sepolia");
    let address = cctp["address"].as_str().unwrap().to_owned();
    assert!(builder_fee["address"] == address.as_str() && hype["address"] == address.as_str());
    Fixture {
        blob: master_blob(cctp["privateKey"].as_str().unwrap()),
        address,
        builder_fee: builder_fee["typedData"].clone(),
        hype: request_of(&hype),
        intent: intent_of(&cctp),
        nonce: authorization_nonce_of(&cctp),
    }
}

impl Fixture {
    fn steps(&self) -> Vec<BatchStep> {
        vec![
            BatchStep::TypedData { typed_data_json: self.builder_fee.to_string() },
            BatchStep::EvmTransaction { transaction: self.hype.clone() },
            BatchStep::CctpDepositIntent { intent: self.intent.clone() },
        ]
    }

    fn prepare(&self, steps: Vec<BatchStep>) -> Result<Arc<PreparedBatch>, KeyVaultError> {
        prepare_batch_at(self.address.clone(), KeyRole::Master, steps, clock_ms(), self.nonce)
    }
}

fn rejection<T: std::fmt::Debug>(result: Result<T, KeyVaultError>) -> PolicyRejection {
    match result {
        Err(KeyVaultError::PolicyRejected { reason }) => reason,
        other => panic!("expected policy rejection, got {other:?}"),
    }
}

fn digest_of(prepared: &PreparedBatch, index: usize) -> B256 {
    prepared.steps()[index].digest.parse().unwrap()
}

fn transaction(signature: &StepSignature) -> TxEnvelope {
    match signature {
        StepSignature::EvmTransaction { transaction } => {
            TxEnvelope::decode_2718(&mut transaction.raw_transaction.as_slice()).unwrap()
        }
        other => panic!("expected a transaction, got {other:?}"),
    }
}

fn now_ms() -> u64 {
    u64::try_from(SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_millis()).unwrap()
}

// ───────────── 内容绑定：签的就是 prepare 时展示的 ─────────────

/// prepare 之后改调用方手里的 payload（字段、nonce、gas）对签名毫无影响：`sign_batch` 只收句柄 + key blob，
/// 没有能送进新内容的参数；签名恢复到的是 prepare 时给确认面的 digest，而篡改版的 digest 与之不同。
#[test]
fn tampering_after_prepare_cannot_reach_the_signature() {
    let f = fixture();
    let steps = f.steps();
    let prepared = f.prepare(steps.clone()).unwrap();
    let shown: Vec<B256> = (0..3).map(|i| digest_of(&prepared, i)).collect();

    // 调用方在 prepare 之后把三步全改了：builder fee 的 nonce、交易的 gas 与 nonce、意图的金额
    let mut tampered = steps;
    if let BatchStep::TypedData { typed_data_json } = &mut tampered[0] {
        let mut td: Value = serde_json::from_str(typed_data_json).unwrap();
        td["message"]["nonce"] = json!(td["message"]["nonce"].as_u64().unwrap() + 1);
        *typed_data_json = td.to_string();
    }
    if let BatchStep::EvmTransaction { transaction } = &mut tampered[1] {
        transaction.gas_limit += 1;
        transaction.nonce += 1;
    }
    if let BatchStep::CctpDepositIntent { intent } = &mut tampered[2] {
        intent.amount = "30000000".into();
    }
    // 篡改版自己 prepare 出来的 digest 每一步都不同（确认面会看到不同内容）
    let re_prepared = f.prepare(tampered).unwrap();
    for (i, digest) in shown.iter().enumerate() {
        assert_ne!(digest_of(&re_prepared, i), *digest, "step {i}");
    }

    let signatures = sign_batch_at(prepared, f.blob.clone(), clock_ms()).unwrap();
    let signer: Address = f.address.parse().unwrap();
    match &signatures[0] {
        StepSignature::TypedData { signature } => {
            let signature = Signature::from_raw(signature).unwrap();
            assert_eq!(signature.recover_address_from_prehash(&shown[0]).unwrap(), signer);
        }
        other => panic!("{other:?}"),
    }
    let hype = transaction(&signatures[1]);
    assert_eq!(hype.signature_hash(), shown[1]);
    assert_eq!(hype.recover_signer().unwrap(), signer);
    assert_eq!((hype.gas_limit(), hype.nonce()), (f.hype.gas_limit, f.hype.nonce));
    let cctp = decode_burn(&transaction(&signatures[2]));
    assert_eq!(cctp._receiveWithAuthorizationData.amount.to_string(), f.intent.amount);
}

#[test]
fn a_prepared_batch_signs_once_within_its_ttl_with_the_prepared_key_only() {
    let f = fixture();

    let prepared = f.prepare(f.steps()).unwrap();
    sign_batch_at(prepared.clone(), f.blob.clone(), clock_ms()).unwrap();
    assert!(matches!(sign_batch_at(prepared, f.blob.clone(), clock_ms()), Err(KeyVaultError::BatchConsumed)));

    let prepared = f.prepare(f.steps()).unwrap();
    let late = clock_ms() + PREPARED_BATCH_TTL_MS + 1;
    assert!(matches!(sign_batch_at(prepared.clone(), f.blob.clone(), late), Err(KeyVaultError::BatchExpired)));
    // 失败的尝试也作废句柄：一次确认只换一次签名尝试
    assert!(matches!(sign_batch_at(prepared, f.blob.clone(), clock_ms()), Err(KeyVaultError::BatchConsumed)));

    let prepared = f.prepare(f.steps()).unwrap();
    let before = clock_ms() - 1;
    assert!(matches!(sign_batch_at(prepared, f.blob.clone(), before), Err(KeyVaultError::BatchExpired)));

    let prepared = f.prepare(f.steps()).unwrap();
    let other = master_blob(typed_data_case("hl-approve-agent-testnet")["privateKey"].as_str().unwrap());
    assert!(matches!(sign_batch_at(prepared, other, clock_ms()), Err(KeyVaultError::SignerMismatch)));

    // 同一地址的 silent 角色 blob（按公开格式拼）同样不符
    let prepared = f.prepare(f.steps()).unwrap();
    let mut silent = f.blob.clone();
    silent[4] = 2;
    assert!(matches!(sign_batch_at(prepared, silent, clock_ms()), Err(KeyVaultError::SignerMismatch)));

    let prepared = f.prepare(f.steps()).unwrap();
    sign_batch_at(prepared, f.blob, clock_ms() + PREPARED_BATCH_TTL_MS).unwrap();
}

// ───────────── 整批同生同死 ─────────────

#[test]
fn any_rejected_step_rejects_the_whole_batch() {
    let f = fixture();
    let mut bad_fee = f.builder_fee.clone();
    bad_fee["message"]["maxFeeRate"] = json!("0.1%");
    let bad_tx = EvmTransactionRequest { gas_limit: 0, ..f.hype.clone() };
    let bad_intent = CctpDepositIntent { max_fee: "25000001".into(), ..f.intent.clone() };

    let cases: [(usize, BatchStep, PolicyRejection); 3] = [
        (0, BatchStep::TypedData { typed_data_json: bad_fee.to_string() }, PolicyRejection::BuilderNotAllowed),
        (1, BatchStep::EvmTransaction { transaction: bad_tx }, PolicyRejection::GasNotAllowed),
        (2, BatchStep::CctpDepositIntent { intent: bad_intent }, PolicyRejection::FieldNotAllowed),
    ];
    for (index, bad, reason) in cases {
        let mut steps = f.steps();
        steps[index] = bad;
        // 拒签在 prepare 就发生：没有句柄，也就不可能产出任何一步的签名
        assert_eq!(rejection(f.prepare(steps)), reason, "step {index}");
    }

    // 静默档内容混进 master 批 ⇒ CrossTier，整批拒
    let mut steps = f.steps();
    steps.push(BatchStep::TypedData { typed_data_json: typed_data_case("agent-testnet-b")["typedData"].to_string() });
    assert_eq!(rejection(f.prepare(steps)), PolicyRejection::CrossTier);
}

#[test]
fn batch_size_is_one_to_four_steps() {
    let f = fixture();
    assert!(matches!(f.prepare(Vec::new()), Err(KeyVaultError::InvalidBatch { .. })));
    let five = vec![BatchStep::EvmTransaction { transaction: f.hype.clone() }; MAX_BATCH_STEPS + 1];
    assert!(matches!(f.prepare(five), Err(KeyVaultError::InvalidBatch { .. })));
    let four = vec![BatchStep::EvmTransaction { transaction: f.hype.clone() }; MAX_BATCH_STEPS];
    assert_eq!(sign_batch_at(f.prepare(four).unwrap(), f.blob, clock_ms()).unwrap().len(), MAX_BATCH_STEPS);
}

/// SIGLA-1508：分离账户提现补足 = `UsdClassTransfer` + `Withdraw` / `SendToEvmWithData`。
/// 组合规则对非登录 / Bot / 撤销批只限高风险步骤 ≤ 1（`UsdClassTransfer` 为 Low）；两步在 1–4 上限内、逐步策略各自放行 ⇒ 整批可 prepare。
#[test]
fn usd_class_transfer_plus_withdraw_compose_as_a_two_step_batch() {
    let transfer = typed_data_case("hl-sdk-usd-class-transfer-mainnet");
    let withdraw = typed_data_case("hl-sdk-withdraw3-testnet");
    let send = typed_data_case("hl-sdk-send-to-evm-with-data-perp-testnet");
    assert_eq!(transfer["address"], withdraw["address"]);

    let typed = |case: &Value| BatchStep::TypedData { typed_data_json: case["typedData"].to_string() };
    let legacy = prepare_batch_at(
        transfer["address"].as_str().unwrap().to_owned(),
        KeyRole::Master,
        vec![typed(&transfer), typed(&withdraw)],
        clock_ms(),
        [0; 32],
    )
    .unwrap();
    assert_eq!(legacy.steps().len(), 2);
    assert_eq!(legacy.steps()[0].preview.action, "HyperliquidTransaction:UsdClassTransfer");
    assert_eq!(legacy.steps()[1].preview.action, "HyperliquidTransaction:Withdraw");

    // CCTP 腿：UsdClassTransfer 无签名者字段，可与 SendToEvmWithData 向量同批（signer = 后者地址）。
    let cctp = prepare_batch_at(
        send["address"].as_str().unwrap().to_owned(),
        KeyRole::Master,
        vec![typed(&transfer), typed(&send)],
        clock_ms(),
        [0; 32],
    )
    .unwrap();
    assert_eq!(cctp.steps().len(), 2);
    assert_eq!(cctp.steps()[1].preview.action, "HyperliquidTransaction:SendToEvmWithData");
}

/// SIGLA-2116：通用批里风险档 ≥ `FundsOut` 的步骤至多一步——原生首屏只展开最高风险的一步，第二笔的金额 / 地址首屏不可见。
#[test]
fn a_generic_batch_carries_at_most_one_funds_out_or_grant_step() {
    let withdraw = typed_data_case("hl-sdk-withdraw3-testnet");
    let send = typed_data_case("hl-sdk-send-asset-core-send-perp-testnet");
    let link = typed_data_case("hl-sdk-link-staking-user-testnet");
    let deposit = typed_data_case("hl-sdk-c-deposit-mainnet");
    let address = withdraw["address"].as_str().unwrap().to_owned();
    for case in [&send, &link, &deposit] {
        assert_eq!(case["address"], address.as_str());
    }
    let typed = |case: &Value| BatchStep::TypedData { typed_data_json: case["typedData"].to_string() };
    let prepare =
        |steps: Vec<BatchStep>| prepare_batch_at(address.clone(), KeyRole::Master, steps, clock_ms(), [0; 32]);
    let risk_of = |case: &Value| prepare(vec![typed(case)]).unwrap().steps()[0].preview.summary.clone().unwrap().risk;
    assert_eq!(risk_of(&withdraw), RiskTier::FundsOut);
    assert_eq!(risk_of(&send), RiskTier::FundsOut);
    assert_eq!(risk_of(&link), RiskTier::GrantOrIrreversible);
    assert_eq!(risk_of(&deposit), RiskTier::Low);

    // 两笔资金外流：同一笔重复 / 两种 action 各一笔，都整批拒
    assert!(matches!(prepare(vec![typed(&withdraw), typed(&withdraw)]), Err(KeyVaultError::InvalidBatch { .. })));
    assert!(matches!(prepare(vec![typed(&withdraw), typed(&send)]), Err(KeyVaultError::InvalidBatch { .. })));
    // 资金外流 + 授权（非撤销），顺序无关；夹着 Low 步骤也照样数
    assert!(matches!(prepare(vec![typed(&withdraw), typed(&link)]), Err(KeyVaultError::InvalidBatch { .. })));
    assert!(matches!(
        prepare(vec![typed(&link), typed(&deposit), typed(&send)]),
        Err(KeyVaultError::InvalidBatch { .. })
    ));
    // 资金外流 + Low 放行
    let ok = prepare(vec![typed(&deposit), typed(&withdraw)]).unwrap();
    assert_eq!(ok.batch_summary().risk, RiskTier::FundsOut);
    assert_eq!(ok.steps().len(), 2);
}

// ───────────── CCTP 入金意图 ─────────────

fn decode_burn(tx: &TxEnvelope) -> batchDepositForBurnWithAuthCall {
    batchDepositForBurnWithAuthCall::abi_decode(tx.input()).unwrap()
}

/// 生产入口（系统时钟 + OS CSPRNG nonce）：raw tx 解码后，内嵌授权可 ecrecover 到签名者，且授权的 `from` = 签名者、
/// `to` = 本网 CCTP extension（按这两个值重建 typed data 才恢复得出签名者）、金额一致、窗口 ≤ 原生定的上限。
#[test]
fn cctp_intent_embeds_an_authorization_recoverable_to_the_signer() {
    let f = fixture();
    let signer: Address = f.address.parse().unwrap();
    let steps = vec![BatchStep::CctpDepositIntent { intent: f.intent.clone() }];
    let before_secs = now_ms() / 1000;
    let prepared = prepare_batch(f.address.clone(), KeyRole::Master, steps.clone()).unwrap();

    let preview = &prepared.steps()[0].preview;
    let field = |name: &str| preview.fields.iter().find(|f| f.name == name).map(|f| f.value.clone()).unwrap();
    assert_eq!(preview.action, "cctpDeposit");
    assert_eq!(field("amount"), f.intent.amount);
    assert_eq!(field("maxFee"), f.intent.max_fee);
    assert_eq!(field("recipient"), f.address);
    let max_gas_cost = u128::from(f.intent.gas_limit) * f.intent.max_fee_per_gas.parse::<u128>().unwrap();
    assert_eq!(field("maxGasCost"), max_gas_cost.to_string());

    let bound_digest = digest_of(&prepared, 0);
    let tx = transaction(&sign_batch(prepared, f.blob.clone()).unwrap()[0]);
    let after_secs = now_ms() / 1000;

    // 交易本身：签名者、目标、nonce / gas 三项原样
    assert_eq!(tx.recover_signer().unwrap(), signer);
    assert_eq!(tx.to(), Some(TESTNET_CCTP_EXTENSION));
    assert_eq!(tx.chain_id(), Some(f.intent.chain_id));
    assert_eq!(tx.nonce(), f.intent.nonce);
    assert_eq!(tx.gas_limit(), f.intent.gas_limit);
    assert_eq!(tx.max_fee_per_gas().to_string(), f.intent.max_fee_per_gas);
    assert_eq!(tx.max_priority_fee_per_gas().map(|fee| fee.to_string()), Some(f.intent.max_priority_fee_per_gas));
    assert!(tx.value().is_zero());

    // 内嵌授权
    let call = decode_burn(&tx);
    let auth = &call._receiveWithAuthorizationData;
    let burn = &call._depositForBurnData;
    let amount: U256 = f.intent.amount.parse().unwrap();
    assert_eq!((auth.amount, burn.amount), (amount, amount));
    assert_eq!(burn.maxFee.to_string(), f.intent.max_fee);
    let valid_after: u64 = auth.authValidAfter.to();
    let valid_before: u64 = auth.authValidBefore.to();
    assert!(valid_before - valid_after <= CCTP_AUTH_WINDOW_SECS, "window {}", valid_before - valid_after);
    assert!(valid_after < before_secs && after_secs < valid_before, "当前时刻落在窗口内");

    let authorization: TypedData = serde_json::from_value(json!({
        "domain": {"name": "USD Coin", "version": "2", "chainId": 421614, "verifyingContract": TESTNET_CIRCLE_USDC},
        "types": {
            "EIP712Domain": [
                {"name": "name", "type": "string"}, {"name": "version", "type": "string"},
                {"name": "chainId", "type": "uint256"}, {"name": "verifyingContract", "type": "address"}
            ],
            "ReceiveWithAuthorization": [
                {"name": "from", "type": "address"}, {"name": "to", "type": "address"},
                {"name": "value", "type": "uint256"}, {"name": "validAfter", "type": "uint256"},
                {"name": "validBefore", "type": "uint256"}, {"name": "nonce", "type": "bytes32"}
            ]
        },
        "primaryType": "ReceiveWithAuthorization",
        "message": {
            "from": signer, "to": TESTNET_CCTP_EXTENSION, "value": amount.to_string(),
            "validAfter": valid_after.to_string(), "validBefore": valid_before.to_string(), "nonce": auth.authNonce
        }
    }))
    .unwrap();
    let digest = authorization.eip712_signing_hash().unwrap();
    assert_eq!(digest, bound_digest, "确认面绑定的 digest 正是内嵌授权的 digest");
    assert!(auth.v == 27 || auth.v == 28);
    let signature = Signature::new(auth.r.into(), auth.s.into(), auth.v == 28);
    assert_eq!(signature.recover_address_from_prehash(&digest).unwrap(), signer);

    // burn 腿：domain 19、forwarder 收、hookData 收款方 = 签名者
    let forwarder = TESTNET_CCTP_FORWARDER.into_word();
    assert_eq!(burn.destinationDomain, 19);
    assert_eq!((burn.mintRecipient, burn.destinationCaller), (forwarder, forwarder));
    assert_eq!(burn.minFinalityThreshold, 1000);
    assert_eq!(&burn.hookData[..12], b"cctp-forward");
    assert_eq!(Address::from_slice(&burn.hookData[32..52]), signer);

    // 授权 nonce 每次由原生随机取
    let again = prepare_batch(f.address, KeyRole::Master, steps).unwrap();
    let again = decode_burn(&transaction(&sign_batch(again, f.blob).unwrap()[0]));
    assert_ne!(again._receiveWithAuthorizationData.authNonce, auth.authNonce);
}

#[test]
fn cctp_intent_rejects_out_of_policy_inputs() {
    let f = fixture();
    let base = f.intent.clone();
    let cases: [(&str, CctpDepositIntent, PolicyRejection); 5] = [
        (
            "zero amount",
            CctpDepositIntent { amount: "0".into(), max_fee: "0".into(), ..base.clone() },
            PolicyRejection::FieldNotAllowed,
        ),
        (
            "maxFee > amount",
            CctpDepositIntent { max_fee: "25000001".into(), ..base.clone() },
            PolicyRejection::FieldNotAllowed,
        ),
        ("unknown chain", CctpDepositIntent { chain_id: 1, ..base.clone() }, PolicyRejection::UnknownChain),
        ("HyperEVM chain", CctpDepositIntent { chain_id: 998, ..base.clone() }, PolicyRejection::UnknownChain),
        (
            "gas limit too high",
            CctpDepositIntent { gas_limit: 1_000_001, ..base.clone() },
            PolicyRejection::GasNotAllowed,
        ),
    ];
    for (label, intent, reason) in cases {
        let steps = vec![BatchStep::CctpDepositIntent { intent }];
        assert_eq!(rejection(f.prepare(steps)), reason, "{label}");
    }
    for (label, intent) in [
        ("non-decimal amount", CctpDepositIntent { amount: "0x10".into(), ..base.clone() }),
        ("priority fee > max fee", CctpDepositIntent { max_priority_fee_per_gas: "999999999999".into(), ..base }),
    ] {
        let result = f.prepare(vec![BatchStep::CctpDepositIntent { intent }]);
        assert!(matches!(result, Err(KeyVaultError::InvalidTransaction { .. })), "{label}: {result:?}");
    }

    // 静默档 key 不能签入金
    let silent = generate_silent_key();
    let info = key_info(silent.key_blob).unwrap();
    let steps = vec![BatchStep::CctpDepositIntent { intent: f.intent }];
    let result = prepare_batch_at(info.address, KeyRole::Silent, steps, clock_ms(), f.nonce);
    assert_eq!(rejection(result), PolicyRejection::CrossTier);
}

/// JS 直接递入 EIP-3009 授权 / 自己拼好的 CCTP burn 交易，批签入口同样拒（单条入口见 `policy_matrix.rs`）。
#[test]
fn directly_supplied_cctp_authorization_or_burn_is_rejected() {
    let f = fixture();
    let case = intent_case("cctp-deposit-intent-arbitrum-sepolia");
    let authorization = BatchStep::TypedData { typed_data_json: case["authorization"]["typedData"].to_string() };
    let burn = BatchStep::EvmTransaction { transaction: request_from(&case["transactionRequest"]) };
    for step in [authorization, burn] {
        let mut steps = f.steps();
        steps.insert(0, step);
        assert_eq!(rejection(f.prepare(steps)), PolicyRejection::ReservedForIntent);
    }
}
