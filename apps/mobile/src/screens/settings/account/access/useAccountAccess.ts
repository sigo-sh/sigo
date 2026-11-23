import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import type { AccessKey, ApiWallet } from "@sigla/account";
import { accessListOf, revokeAccessKey } from "@sigla/account/shell";
import { useRevokeDelegation } from "@sigla/trade-execution";

import { readApiWallets, removeApiWallet } from "../../../../platform/phone-signer/apiWallets";
import {
  logOutComputers,
  readComputerDevices,
} from "../../../../platform/phone-signer/computerLogout";
import type { UserSessionMetadata } from "../../../../platform/users/userSessionAccess";
import { botDelegationSigner } from "../../../bot/delegation/signBotDelegation";
import { useBotOwnerSession } from "../../../bot/useBotOwnerSession";

/**
 * 「撤销中」的身份：Bot 的撤销是把 `sigla-bot` 同名顶替成短效丢弃地址（ADR-0217 §5），链上那一条的地址会变、到期才剪枝，
 * 所以 Bot 按名字认，其余按地址。
 */
function settlingIdOf(wallet: ApiWallet): string {
  return wallet.owner.kind === "siglaBot" ? "bot:sigla-bot" : wallet.address;
}

/**
 * 撤销已提交后按「撤销中」对待的最长时间：Bot 的短效顶替 10 分钟到期（金库上限 1 h + 10 min 内），HL 随后剪枝；
 * 取略长于顶替有效期的窗口，过了就按链上真实状态显示（之后重新授权出现的同名 key 也不会被当成还在撤销）。
 */
const SETTLING_WINDOW_MS = 12 * 60 * 1000;

/** 撤销已提交、链上还没确认摘掉的 key 的回读间隔（Bot / 电脑的撤销在服务端串行收口，HL 约一分钟内确认）。 */
const SETTLING_POLL_MS = 5_000;

/**
 * 账户页 Access 的数据与撤销（SIGLA-2075）：链上 `extraAgents` × 本机 agent × 设备会话 → Owner 行 + key 列表（`accessListOf`）。
 *
 * 撤销按归属分派（`revokeAccessKey`，规则在 `@sigla/account`）：Bot ⇒ bot 委托撤销（手机签顶替）· 有会话的电脑 ⇒ 设备会话撤销
 * （撤链上 agent + 结束会话）· 其余 ⇒ HL 零地址撤销。直接撤销 HL 回 ok 即从列表摘掉；Bot / 电脑要等服务端收口，key 仍在链上时
 * 标「撤销中」并轮询，直到链上确认摘掉（不替链上编造已撤销）。
 */
export function useAccountAccess(input: {
  readonly wallet: string;
  readonly localAgentAddress: string | null;
  readonly metadata: UserSessionMetadata | null;
}) {
  const client = useQueryClient();
  const { wallet, localAgentAddress, metadata } = input;
  const botSession = useBotOwnerSession();
  const botRevoke = useRevokeDelegation(botSession, botDelegationSigner(wallet));
  // 撤销中的 key → 提交时刻（`settlingIdOf` 认身份）。「现在」取列表读回的时刻，渲染期不读时钟。
  const [settling, setSettling] = useState<ReadonlyMap<string, number>>(new Map());
  const isSettlingAt = (target: ApiWallet, now: number): boolean => {
    const submittedAt = settling.get(settlingIdOf(target));
    return submittedAt !== undefined && now - submittedAt < SETTLING_WINDOW_MS;
  };
  const key = ["account-access", wallet, localAgentAddress, metadata];

  const list = useQuery({
    queryKey: key,
    queryFn: async () =>
      accessListOf(await readApiWallets({ wallet, localAgentAddress, metadata })),
    retry: 1,
    gcTime: 0,
    refetchInterval: (query) =>
      query.state.data?.keys.some((item) => isSettlingAt(item.wallet, query.state.dataUpdatedAt))
        ? SETTLING_POLL_MS
        : false,
  });

  const revoke = useMutation({
    mutationFn: async (item: AccessKey) => {
      await revokeAccessKey(item, {
        revoke: (target: ApiWallet) => removeApiWallet(wallet, target.name),
        logOutComputer: async (target, session) => {
          // 会话读不到（已被清理 / 无用户会话）⇒ 退回直接撤链上 agent：链上结果一样，只是没有会话可标 `agentRevokedAt`。
          const device =
            metadata === null
              ? undefined
              : (await readComputerDevices(metadata)).find(
                  (candidate) => candidate.session.sessionId === session.sessionId,
                );
          if (metadata === null || device === undefined) {
            await removeApiWallet(wallet, target.name);
            return;
          }
          await logOutComputers(metadata, [device]);
        },
        botDelegation: async () => {
          await botRevoke.mutateAsync();
        },
      });
    },
    onSuccess: (_data, item) => {
      if (item.revocation === "revoke") {
        // HL 回 ok 即摘掉（立刻回读会被传输层 1 s 去重吃掉、读回旧列表）。
        client.setQueryData(key, (current: typeof list.data) =>
          current === undefined
            ? current
            : {
                ...current,
                keys: current.keys.filter((entry) => entry.wallet.address !== item.wallet.address),
              },
        );
      } else {
        setSettling((current) => new Map(current).set(settlingIdOf(item.wallet), Date.now()));
        void client.invalidateQueries({ queryKey: key });
      }
      void client.invalidateQueries({ queryKey: ["computer-devices"] });
    },
  });

  return {
    list,
    revoke,
    /** 该 key 已提交撤销、链上还没摘掉（Bot 的顶替要到期才剪枝）。 */
    isSettling: (target: ApiWallet) => isSettlingAt(target, list.dataUpdatedAt),
    /** Bot 撤销需要所有者会话；没有会话就没有可走的用例。 */
    botRevocable: botSession !== null && botSession !== undefined,
  };
}
