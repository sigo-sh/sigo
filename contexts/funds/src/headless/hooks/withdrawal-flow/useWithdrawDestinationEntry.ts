/**
 * useWithdrawDestinationEntry — USDC 提现（Arbitrum route）目的地的表单态（ADR-0160），两壳共用。
 *
 * 目的地按钱包托管形态分叉：
 * - `connected-wallet`（外部钱包）：固定为已连钱包 master，不可编辑、不走制裁闸；
 * - `custom`（内嵌钱包）：用户必填，无系统默认值（只预填用户自己上次用过的地址），
 *   过 `validateWithdrawDestination` 后再过制裁闸，只有制裁闸 `clear` 才可提交。
 *
 * 校验（含自身 master 硬拦截，SIGLA-1393 #6）/ 制裁判定 / 上次地址全在 funds，本 hook 只持有输入值并把三者收成「能否提交」。
 */
import { useState } from "react";

import { usePlatformRuntime } from "@sigla/runtime-registry";
import { asAddress, isValidAddress, type Address } from "@sigla/shared-kernel";

import {
  validateWithdrawDestination,
  type WithdrawDestinationIssue,
} from "../../../domain/withdraw/withdrawDestination";
import { useLastWithdrawDestination } from "../../stores/withdrawDestinationMemoryStore";
import {
  useWithdrawDestinationScreening,
  type WithdrawDestinationScreeningState,
} from "./useWithdrawDestinationScreening";

export type WithdrawDestinationMode = "connected-wallet" | "custom";

export interface WithdrawDestinationEntry {
  readonly mode: WithdrawDestinationMode;
  /** 输入框当前值（`custom` 才有意义）。 */
  readonly value: string;
  setValue: (next: string) => void;
  /** 格式 / 协议地址校验结果；`connected-wallet` 恒为 `null`。 */
  readonly issue: WithdrawDestinationIssue | null;
  readonly screening: WithdrawDestinationScreeningState;
  /** 已过格式 / 协议地址校验的地址（不看制裁闸）；`connected-wallet` 为已连钱包；未过为 `null`。 */
  readonly validAddress: Address | null;
  /** 全部校验已过、可提交的目的地；`null` = 不可提交。 */
  readonly address: Address | null;
  /** 展示用的完整目的地：已过格式校验且未被制裁闸拦下（`sanctioned` / `unavailable`）；`null` = 不展示。 */
  readonly displayAddress: Address | null;
}

export function useWithdrawDestinationEntry({
  mode,
  master,
  defaultValue,
}: {
  readonly mode: WithdrawDestinationMode;
  readonly master: string | null;
  /** 拒签 / 核实没发出回到表单时带回的上次提交地址；无则跟随「上次用过的地址」。 */
  readonly defaultValue: string | undefined;
}): WithdrawDestinationEntry {
  const { network } = usePlatformRuntime();
  const masterAddress = isValidAddress(master) ? master : null;
  const isCustom = mode === "custom";
  // null = 用户还没动过输入框：跟随异步恢复的「上次地址」；动过后以用户输入为准，恢复晚到也不覆盖。
  const [typed, setTyped] = useState<string | null>(defaultValue ?? null);
  const lastDestination = useLastWithdrawDestination(masterAddress);
  const value = typed ?? lastDestination ?? "";
  const trimmed = value.trim();
  const issue = isCustom
    ? validateWithdrawDestination({ destination: trimmed, network, master })
    : null;
  const validAddress = isCustom && issue === null ? asAddress(trimmed) : null;
  const screening = useWithdrawDestinationScreening({
    master: masterAddress,
    destination: validAddress,
  });

  if (!isCustom) {
    return {
      mode,
      value,
      setValue: setTyped,
      issue: null,
      screening,
      validAddress: masterAddress,
      address: masterAddress,
      displayAddress: masterAddress,
    };
  }
  const blocked = screening.status === "sanctioned" || screening.status === "unavailable";
  return {
    mode,
    value,
    setValue: setTyped,
    issue,
    screening,
    validAddress,
    address: screening.status === "clear" ? validAddress : null,
    displayAddress: blocked ? null : validAddress,
  };
}
