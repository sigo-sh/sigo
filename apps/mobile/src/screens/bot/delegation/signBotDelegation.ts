// Bot 委托授权的手机签名器（SIGLA-1828 / 1829，ADR-0188 §2.4 步骤 3 / 5）：本机金库 master 签 attestation 附带的 `approveAgent`
// [+ builder fee，撤销除外]。金库验签（编译期登记表）通过才亮 bot 专属原生确认面；只签不发，签名交回 bot 所有者 DO 提交。
// 不经 `AuthSession` / Enable Trading：`sigla-mobile` 的 agent 选取不受影响。
import { createVaultMasterWallet, signAgentApproval } from "@sigla/account/shell";
import { asAddress, normalizeAddress } from "@sigla/shared-kernel";
import type { DelegationApprovalSigner } from "@sigla/trade-execution";
import type { BatchRequester } from "@sigla/wallet";

import { platformRuntime } from "../../../boot/platformRuntime";
import { keyVault, vaultTransactionGateway } from "../../../platform/key-vault/keyVault";

/** 当前会话钱包（= 授权请求的 master）的签名器。 */
export function botDelegationSigner(
  walletAddress: string,
  requester?: BatchRequester,
): DelegationApprovalSigner {
  return async ({ request, attestation }) => {
    const master = createVaultMasterWallet(keyVault, normalizeAddress(asAddress(walletAddress)), {
      label: "Sigla wallet",
      chainId: platformRuntime.network.getChainId(),
      transactions: vaultTransactionGateway,
      // 电脑转来的授权请求：发起方卡标注「电脑上报」（ADR-0250 §5）；本机 Bot 设置页自己签则不带
      ...(requester === undefined ? {} : { requester }),
    });
    const { approval, submitBuilderFee } = await signAgentApproval(
      { network: platformRuntime.network },
      master,
      {
        agentAddress: asAddress(request.agentAddress),
        agentName: request.agentName,
        // 原文只含契约里的 10 个字段（客户端解码时已收窄）：金库按它重算 digest 验签
        attestation: { authorizationJson: JSON.stringify(request), attestation },
        // 撤销 = 顶替到丢弃地址：金库只许单签，不带 builder fee
        skipBuilderFee: request.kind === "revoke",
      },
    );
    return { approval, submitBuilderFee };
  };
}
