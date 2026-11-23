// Explore › Staking 写入口路由（SIGLA-1054）：页头三键（`StakingActionBar`）、验证人行、详情 sheet 的
// Stake / Unstake 都经这里开 sheet。
//
// 分支：访客 ⇒ 登录 sheet（经 `useAccountGate`，ADR-0233；任何写入口都只拉登录，PRD 访客口径；不复刻 web「未登录置灰」）；身份未定 ⇒ 不开门；
// 已登录 ⇒ 呈现写动作 sheet，会话绑定当下地址。staking 是 master user-signed，**不经 Enable Trading 门**（ADR-0107）。
//
// 写动作 sheet 归 Staking 子 tab 持有（ADR-0233，SIGLA-1915）：一只 `useSheetWith`，主体在点击时冻结（动作 / 预选验证人 /
// APR 窗口 / 发起地址）。入口在验证人详情 sheet 里时，详情先收起、原生关闭完成后再呈现（互不相关的 sheet 依次呈现）。
// 子 tab 按地址重挂（`StakingTab` 的 key），换号 / 登出即随之卸载收起，不会用另一个账户的 master 钱包签。
import type { Address } from "@sigla/shared-kernel";
import type { StatsBucket } from "@sigla/staking";

import { useAuthGateBranch } from "../../../platform/auth/AuthGate";
import { useAccountGate } from "../../../platform/trading-write-intent/accountGate";
import { Sheet, useSheetWith, type SubjectSheet } from "../../../ui";
import { StakingDelegateSheet, type StakingDelegateMode } from "./StakingDelegateSheet";
import { StakingTransferSheet } from "./StakingTransferSheet";

export type StakingWriteRequest =
  | { readonly kind: "transfer" }
  | { readonly kind: StakingDelegateMode; readonly validator: string | null };

/** 写动作 sheet 的主体：请求 + 发起地址 + 列表当前 APR 窗口。 */
export type StakingWriteSubject = StakingWriteRequest & {
  readonly address: Address;
  readonly bucket: StatsBucket;
};

/** 写入口的可点判据（页头三键与验证人详情共用；不含开 sheet，详情 body 只读这一份）。 */
export interface StakingWriteGate {
  /** 身份未定（冷启恢复中）时写入口一律不可点。 */
  readonly ready: boolean;
  readonly authed: boolean;
  /**
   * Unstake 入口是否置灰：身份未定，或已登录且（该面口径下）没有委托。访客可点（只拉登录）。
   */
  readonly unstakeBlocked: (hasStake: boolean) => boolean;
}

export interface StakingWriteEntry extends StakingWriteGate {
  readonly open: (request: StakingWriteRequest) => void;
  /** 交给 `<StakingWriteSheet>` 的 sheet（由调用本 hook 的组件声明）。 */
  readonly sheet: SubjectSheet<StakingWriteSubject, void>;
}

export function useStakingWriteGate(): StakingWriteGate {
  const branch = useAuthGateBranch();
  const ready = branch.kind !== "pending";
  const authed = branch.kind === "authed";
  return {
    ready,
    authed,
    unstakeBlocked: (hasStake) => !ready || (authed && !hasStake),
  };
}

/** `bucket` = 列表当前 APR 窗口，带进 Stake / Unstake sheet 让选择卡的 APR 与列表同口径。 */
export function useStakingWriteEntry(bucket: StatsBucket): StakingWriteEntry {
  const branch = useAuthGateBranch();
  const { requestLogin } = useAccountGate();
  const gate = useStakingWriteGate();
  const sheet = useSheetWith<StakingWriteSubject>();
  const open = (request: StakingWriteRequest) => {
    if (branch.kind === "guest") {
      void requestLogin();
      return;
    }
    if (branch.kind !== "authed") return;
    void sheet.present({ ...request, address: branch.address, bucket });
  };
  return { ...gate, open, sheet };
}

export function StakingWriteSheet({
  sheet,
}: {
  readonly sheet: SubjectSheet<StakingWriteSubject, void>;
}) {
  const { subject } = sheet;
  return (
    <Sheet controller={sheet.controller} testID="staking-write-native-sheet">
      {subject !== null &&
        (subject.kind === "transfer" ? (
          <StakingTransferSheet address={subject.address} onClose={sheet.controller.confirm} />
        ) : (
          <StakingDelegateSheet
            address={subject.address}
            mode={subject.kind}
            validator={subject.validator}
            bucket={subject.bucket}
            onClose={sheet.controller.confirm}
          />
        ))}
    </Sheet>
  );
}
