// 审批手机的跨端签名测试向量（SIGLA-2242 接缝 F，规格 §4.4，SIGLA-2252）。
//
// 一组固定数据，三端各跑同一组：
// - 手机签名器：交给原生层的规范字节 = `approvalMessageHex`，原生回 `signatureDer` 后转成 `signature`；
//   交给原生 HMAC 的输入 = `pairingMessageHex`，结果 = `mac`；
// - 执行器 / DO：`signature` 用 `approverPubKey` 验签通过、`mac` 用 `k` 验过，`approverId` 一致。
//
// 由 Node `crypto`（P-256，`dsaEncoding: "der"`）一次性生成后冻结；🔒 测试专用密钥，不得用于任何真实环境。
// ECDSA 签名带随机数，所以向量冻结的是「一个合法签名」，而不是「签名器必须产出的字节」。

export const DESKTOP_APPROVAL_VECTOR = {
  /** 测试专用私钥（JWK）：只给需要「再签一次」的替身用。 */
  privateKeyJwk: {
    kty: "EC",
    crv: "P-256",
    x: "CQ0FVc2uKxylWeEOGuVvGVcPaiX7BkFJOA6f71KDY9E",
    y: "BzQXZkZEgEsNPpNMbXbv_Eh_QG87dED_cofFt6O84Vo",
    d: "ZuH7vz0tG88EaWFL1npi8wuZQpevXaYqpe_iPPHgacw",
  },
  approverPubKey:
    "BAkNBVXNriscpVnhDhrlbxlXD2ol-wZBSTgOn-9Sg2PRBzQXZkZEgEsNPpNMbXbv_Eh_QG87dED_cofFt6O84Vo",
  approverId: "idu7qr0F-GFqOI4YRMizqg",
  nodeId: "0f9a7c52-5a37-4c1e-9d0b-3c0a9e2f6b11",
  nodePubKey: "6n039mieV9IBRhdhiW_gQT7qsXueZN8R2Au_fRSQavo",
  k: "y5l5uWmyeKaavVIKB4wfhJXHq6_Y_x62Mt-XBpYajP4",
  pairingMessageHex:
    "7369676c612d6465736b746f702d617070726f7665722d706169722f76310a30663961376335322d356133372d346331652d396430622d3363306139653266366231310a42416b4e4256584e7269736370566e684468726c62786c5844326f6c2d775a425354674f6e2d395367325052427a51585a6b5a456745734e50704e4d625862765f45685f514738376445445f636f664674364f3834566f",
  mac: "j6jNyqbYl0M9nn0-XJdJbhNtNupOudyi4l6oFlgOW-U",
  approval: {
    requestId: "act_01JDESKTOPAPPROVALVECTOR",
    nodeId: "0f9a7c52-5a37-4c1e-9d0b-3c0a9e2f6b11",
    actionHash: "q6Rk2o3l1YkYfJp5JmS2b8b3iHkq0nR1uX9w2cVb4aE",
    decision: "allow_once",
    ts: 1794300000000,
  },
  approvalMessageHex:
    "7369676c612d6465736b746f702d617070726f76616c2f76310a6163745f30314a4445534b544f50415050524f56414c564543544f520a30663961376335322d356133372d346331652d396430622d3363306139653266366231310a7136526b326f336c31596b59664a70354a6d53326238623369486b71306e523175583977326356623461450a616c6c6f775f6f6e63650a31373934333030303030303030",
  /** 原生层（iOS `ecdsaSignatureMessageX962SHA256` / Android `SHA256withECDSA`）的输出形状。 */
  signatureDer:
    "MEQCIHJoHQtihNzcsHEbApXudwPchkLiE4A4yBhVnLFXVZ3SAiA1xUzaKcVEqYxW32AoE0ZiaXlS2uzuP2u9o9qGbr0fWw",
  /** 线格式：原始 `r ‖ s` 64 字节的 base64url。 */
  signature:
    "cmgdC2KE3NywcRsCle53A9yGQuITgDjIGFWcsVdVndI1xUzaKcVEqYxW32AoE0ZiaXlS2uzuP2u9o9qGbr0fWw",
} as const;

export function hexToBytes(hex: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(hex.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16));
}
