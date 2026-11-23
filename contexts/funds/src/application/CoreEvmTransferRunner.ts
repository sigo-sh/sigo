/**
 * CoreEvmTransferRunner — 账户内划转的提交编排（ADR-0238）。
 *
 * 只管到「发出去」为止：开 Flow（`signing`，先占单名额）→ 提交前闸 → 签名提交 → Flow 转 `processing`（或撤销）。
 * 到账 / 失败 / 未核实由账户内划转 Flow 的检测判定（`useCoreEvmTransferFlowWatch`），不在这里轮询余额。
 *
 * 提交前闸（只读 Spot→EVM；fail closed：读不到按关着处理，不弹签名）：
 * - USDC（CoreDepositWallet）：ADR-0159 决策 9 的三值闸，与 HyperEVM 提现同一条链上动作。
 * - 普通 linked ERC-20：以 system address 为 `from` 模拟到账调用 `transfer(master, amount)`，会 revert 就不让签
 *   （docs/spikes/hl-core-evm-transfer-system-tx/FINDINGS.md 结论 5；HL Caveats 落地为判定而非文案）。
 * - HYPE native：原生转账，无合约调用，不设闸。
 *
 * 提交失败的落地口径同提现（`WithdrawWriteError.kind`）：`preDispatch` / `rejected` 确定没发出，Flow 撤销；
 * `ambiguous`（在途失败）可能已发出，Flow 照常进 `processing` 交给到账判据——没到账时由用户结束跟踪。
 */
import type { CoreEvmTransferDirection } from "../domain/core-evm-transfer-flow/CoreEvmTransferFlow";
import type { HyperEvmWithdrawalGateBlock } from "../domain/withdraw/hyperEvmWithdrawalGate";
import { WithdrawWriteError } from "../domain/withdraw/WithdrawError";

/**
 * 提交前闸挡下的原因：USDC 三值闸的四种（含 `unreadable`），或普通 ERC-20 的到账调用模拟会 revert。
 */
export type CoreEvmTransferGateBlock = HyperEvmWithdrawalGateBlock | "linkedTransferReverts";

/** 提交编排的结论：发出了（Flow 接手）或确定什么都没发出。 */
export type CoreEvmTransferSubmission =
  | { readonly status: "submitted" }
  | {
      readonly status: "failed";
      readonly reason: "duplicateSubmission" | "submissionFailed";
      readonly error?: unknown;
    }
  | {
      /** 签名前就停了，确定什么都没发出。 */
      readonly status: "failed";
      readonly reason: "gateBlocked";
      readonly block: CoreEvmTransferGateBlock;
      readonly error?: unknown;
    };

export interface CoreEvmTransferRunnerPorts {
  /** Spot→EVM 提交前闸：闸开返回 `null`；抛错 = 读不到（按关着处理）。不传即不设闸。 */
  readCoreToEvmGate?(): Promise<CoreEvmTransferGateBlock | null>;
  submitCoreToEvm(): Promise<void>;
  /** 返回 EVM→Spot 最终交易的 hash（approve 之后的 `deposit` / `transfer` / 原生转账）。 */
  submitEvmToCore(): Promise<`0x${string}`>;
  /** 账户内划转 Flow 的写口（store 的薄封装）。 */
  readonly flow: {
    begin(): void;
    submitted(evmTxHash: `0x${string}` | null): void;
    abandoned(): void;
  };
}

export interface CoreEvmTransferRunner {
  run(direction: CoreEvmTransferDirection): Promise<CoreEvmTransferSubmission>;
}

export function createCoreEvmTransferRunner(
  ports: CoreEvmTransferRunnerPorts,
): CoreEvmTransferRunner {
  let isPending = false;
  return {
    async run(direction): Promise<CoreEvmTransferSubmission> {
      if (isPending) return { status: "failed", reason: "duplicateSubmission" };
      isPending = true;
      try {
        // 先占名额再读闸：闸读要 1~3 s，这段时间重开弹窗 / 另一入口也得看见「有一笔在签」。
        ports.flow.begin();
        if (direction === "coreToEvm" && ports.readCoreToEvmGate) {
          let readError: unknown;
          const block = await ports.readCoreToEvmGate().catch((error: unknown) => {
            readError = error;
            return "unreadable" as const;
          });
          if (block !== null) {
            ports.flow.abandoned();
            return {
              status: "failed",
              reason: "gateBlocked",
              block,
              ...(readError === undefined ? {} : { error: readError }),
            };
          }
        }
        try {
          if (direction === "coreToEvm") {
            await ports.submitCoreToEvm();
            ports.flow.submitted(null);
          } else {
            ports.flow.submitted(await ports.submitEvmToCore());
          }
          return { status: "submitted" };
        } catch (error) {
          if (
            direction === "coreToEvm" &&
            !(error instanceof WithdrawWriteError && error.kind !== "ambiguous")
          ) {
            // 在途失败（或未标注口径的错误）：可能已发出，交给到账判据，不让用户以为没发而重提。
            ports.flow.submitted(null);
            return { status: "submitted" };
          }
          ports.flow.abandoned();
          return { status: "failed", reason: "submissionFailed", error };
        }
      } finally {
        isPending = false;
      }
    },
  };
}
