import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import type { ApiWallet } from "@sigla/account";

import { useHyperliquidAuth } from "@/platform/auth";
import { readApiWallets, removeApiWallet } from "@/platform/auth/paired-phone/pairedPhoneRuntime";

/**
 * API Wallets 页的数据（SIGLA-1394）：`extraAgents` 全量 × 本人设备会话。撤销送手机签、本机提交 HL；
 * HL 回 ok 即从列表摘掉那一行（立刻回读会被传输层 1 s 去重吃掉、读回旧列表），本机那把被撤时刷新会话就绪态。
 */
export function useApiWallets(sessionId: string) {
  const client = useQueryClient();
  const auth = useHyperliquidAuth();
  const localAgentAddress =
    auth.state.kind === "Ready" || auth.state.kind === "NeedsApproval"
      ? auth.state.agentAddress
      : null;
  const key = ["api-wallets", sessionId, localAgentAddress];
  const list = useQuery({ queryKey: key, queryFn: () => readApiWallets(localAgentAddress) });
  const remove = useMutation({
    mutationFn: (wallet: ApiWallet) => removeApiWallet(wallet.name),
    onSuccess: (_data, wallet) => {
      client.setQueryData<readonly ApiWallet[]>(key, (current) =>
        current?.filter((item) => item.address !== wallet.address),
      );
      if (wallet.owner.kind === "thisDevice") void auth.refresh();
    },
  });
  return { list, remove };
}
