/**
 * usePredictionOrderTicket —— Prediction 下单票据的唯一写 interface。
 *
 * 壳只提供 owner read identity、Polygon wallet adapter、builder attribution 与当前 token/price；本 module
 * 隐藏账户裁决、余额/tick、草稿、setup 顺序与 session、提交前重验、CLOB session、拒单归一和余额失效。
 * connect / i18n / toast / JSX 仍归平台壳。
 */
import { useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type BigNumber from "bignumber.js";
import type { WalletClient } from "viem";

import { classifyWalletError } from "@sigla/account/server";
import { usePlatformRuntime } from "@sigla/runtime-registry";
import type { Address } from "@sigla/shared-kernel";

import type { PredictionOrderIntent } from "../../../application/PredictionOrderIntent";
import {
  PredictionOrderRejected,
  PredictionOrderSession,
} from "../../../application/PredictionOrderSession";
import { PREDICTION_SETUP_STEPS, type PredictionSetupStep } from "../../../application/tradingGate";
import { isPriceOnTick } from "../../../domain/calculators/order/orderMath";
import { classifyPredictionReject } from "../../../domain/calculators/order/orderReject";
import { createClobWriteClient } from "../../../infrastructure/clob/clobWriteClient";
import { createPolymarketWalletSession } from "../../../infrastructure/secure-client/polymarketWalletSession";
import { usePredictionAccount } from "../account/usePredictionAccount";
import { pusdBalanceQueryKey, usePusdBalance } from "../account/usePusdBalance";
import { useOrderDraft, type PredictionOrderDraft } from "./useOrderDraft";
import { usePredictionEnableTrading } from "./usePredictionEnableTrading";
import { usePredictionTradingGate } from "./usePredictionTradingGate";
import { useTickSize } from "./useTickSize";

export interface PredictionOrderTicketWalletAdapter {
  readonly getWalletClient: () => Promise<WalletClient>;
  readonly getAccessToken: () => Promise<string | null>;
}

export interface UsePredictionOrderTicketInput {
  /** 登录 owner EOA；`undefined` = 未连接。 */
  readonly owner: Address | undefined;
  /** 当前选中 OutcomeToken 的 CLOB identity。 */
  readonly tokenId: string;
  /** 当前选中侧真实价（WS 实时价或 REST snapshot fallback）。 */
  readonly marketPrice: BigNumber;
  /** 平台提供的 Polygon 写能力；不暴露钱包 SDK / Expo。 */
  readonly wallet: PredictionOrderTicketWalletAdapter;
  /** CLOB builder attribution；缺失仍可下单，但无归因。 */
  readonly builderCode: string | undefined;
}

export type PredictionOrderTicketDraft = Omit<PredictionOrderDraft, "intent">;

export type PredictionOrderTicketBalance =
  | { readonly kind: "absent" }
  | { readonly kind: "loading" }
  | { readonly kind: "error"; readonly retry: () => void }
  | { readonly kind: "ready"; readonly value: BigNumber };

export type PredictionOrderTicketTick =
  | { readonly kind: "loading" }
  | { readonly kind: "error"; readonly retry: () => void }
  | { readonly kind: "ready" };

export type PredictionOrderSubmission =
  | { readonly kind: "placed"; readonly orderId: string | null; readonly status: string | null }
  | {
      readonly kind: "rejected";
      readonly reason:
        | "approvalNotSynced"
        | "balanceOrApproval"
        | "insufficientBalance"
        | "invalidPrice"
        | "setupRequired"
        | "unknown"
        | "unsupportedAccount";
    }
  | { readonly kind: "failed"; readonly reason: "chainSwitchFailed" | "unknown" };

export interface PredictionSetupStepView {
  readonly step: PredictionSetupStep;
  readonly status: "done" | "active" | "waiting" | "pending";
}

export interface PredictionOrderTicketSetup {
  readonly isOpen: boolean;
  readonly isPending: boolean;
  readonly canClose: boolean;
  readonly steps: readonly PredictionSetupStepView[];
  readonly activeStep: PredictionSetupStep | null;
  readonly error: "chainSwitchFailed" | "unknown" | null;
  /** 只执行 module 判定的当前步骤；caller 无法越序。 */
  readonly runNext: () => Promise<boolean>;
  /** 关闭会丢弃 setup session，并重新读取链上 readiness。 */
  readonly close: () => void;
}

export type PredictionOrderTicketPrimaryAction =
  | { readonly kind: "connect" }
  | { readonly kind: "resolving" }
  | { readonly kind: "setup"; readonly open: () => void }
  | {
      readonly kind: "submit";
      readonly isPending: boolean;
      /** draft 不可提交时为 null；intent 不穿过 interface。 */
      readonly run: (() => Promise<PredictionOrderSubmission>) | null;
    }
  | { readonly kind: "unavailable"; readonly retry: () => void };

export interface PredictionOrderTicket {
  readonly draft: PredictionOrderTicketDraft;
  readonly balance: PredictionOrderTicketBalance;
  readonly tick: PredictionOrderTicketTick;
  readonly primaryAction: PredictionOrderTicketPrimaryAction;
  readonly setup: PredictionOrderTicketSetup;
}

interface SubmissionSnapshot {
  readonly intent: PredictionOrderIntent;
  readonly cost: BigNumber;
}

export function usePredictionOrderTicket({
  owner,
  tokenId,
  marketPrice,
  wallet,
  builderCode,
}: UsePredictionOrderTicketInput): PredictionOrderTicket {
  const accounts = usePredictionAccount({ owner });
  const active = accounts.data?.active ?? null;
  const balanceQuery = usePusdBalance({ address: active?.address });
  const tickQuery = useTickSize(tokenId);
  const availableBalance = balanceQuery.data ?? null;
  const draft = useOrderDraft({
    tokenId,
    marketPrice,
    tickSize: tickQuery.data ?? null,
    availableBalance,
  });
  const readiness = usePredictionTradingGate({ active });
  const [isSetupOpen, setIsSetupOpen] = useState(false);
  const queryClient = useQueryClient();
  const { api } = usePlatformRuntime();
  const orderSessionRef = useRef<{ key: string; session: PredictionOrderSession } | null>(null);
  const submissionPromiseRef = useRef<Promise<PredictionOrderSubmission> | null>(null);

  const setupRunner = usePredictionEnableTrading({
    steps: readiness.steps,
    createSession: () => {
      if (!active) throw new Error("Prediction setup requires an active account.");
      return createPolymarketWalletSession(
        api,
        wallet.getWalletClient,
        active.address,
        wallet.getAccessToken,
      );
    },
  });

  const submission = useMutation({
    mutationFn: async ({
      intent,
      cost,
    }: SubmissionSnapshot): Promise<PredictionOrderSubmission> => {
      if (!active) return { kind: "rejected", reason: "unsupportedAccount" };

      const [currentReadiness, currentBalance, currentTick] = await Promise.all([
        readiness.refetch(),
        balanceQuery.refetch(),
        intent.kind === "limit" ? tickQuery.refetch() : Promise.resolve(null),
      ]);

      if (currentReadiness === null) return { kind: "failed", reason: "unknown" };
      if (currentReadiness.gate !== "Ready") {
        return { kind: "rejected", reason: "setupRequired" };
      }
      if (currentBalance.isError || currentBalance.data === undefined) {
        return { kind: "failed", reason: "unknown" };
      }
      if (currentBalance.data.isLessThan(cost)) {
        return { kind: "rejected", reason: "insufficientBalance" };
      }
      if (
        intent.kind === "limit" &&
        (currentTick === null ||
          currentTick.isError ||
          currentTick.data === undefined ||
          !isPriceOnTick(intent.price, currentTick.data))
      ) {
        return { kind: "rejected", reason: "invalidPrice" };
      }

      const sessionKey = active.address.toLowerCase();
      if (orderSessionRef.current?.key !== sessionKey) {
        orderSessionRef.current = {
          key: sessionKey,
          session: new PredictionOrderSession({
            active: active.wallet,
            getWalletClient: wallet.getWalletClient,
            builderCode,
            createWriteClient: createClobWriteClient,
          }),
        };
      }

      try {
        const result = await orderSessionRef.current.session.submit(intent);
        if (result.success) {
          return { kind: "placed", orderId: result.orderId, status: result.status };
        }
        return {
          kind: "rejected",
          reason: classifyPredictionReject({
            raw: result.errorMsg,
            availableBalance: currentBalance.data,
            cost,
          }),
        };
      } catch (error) {
        if (error instanceof PredictionOrderRejected) {
          return { kind: "rejected", reason: "unsupportedAccount" };
        }
        return {
          kind: "failed",
          reason:
            classifyWalletError(error) === "chainSwitchFailed" ? "chainSwitchFailed" : "unknown",
        };
      }
    },
    onSuccess: (result) => {
      if (result.kind !== "placed" || !active) return;
      void queryClient.invalidateQueries({ queryKey: pusdBalanceQueryKey(active.address) });
    },
  });

  const runSubmission = (snapshot: SubmissionSnapshot): Promise<PredictionOrderSubmission> => {
    if (submissionPromiseRef.current) return submissionPromiseRef.current;
    const promise = submission.mutateAsync(snapshot).finally(() => {
      if (submissionPromiseRef.current === promise) submissionPromiseRef.current = null;
    });
    submissionPromiseRef.current = promise;
    return promise;
  };

  const { intent: currentIntent, ...draftView } = draft;
  let primaryAction: PredictionOrderTicketPrimaryAction;
  if (owner === undefined) {
    primaryAction = { kind: "connect" };
  } else if (accounts.isError || readiness.error !== null) {
    primaryAction = {
      kind: "unavailable",
      retry: () => {
        void accounts.refetch();
        void readiness.refetch();
      },
    };
  } else if (accounts.isPending || readiness.isResolving) {
    primaryAction = { kind: "resolving" };
  } else if (active === null) {
    primaryAction = { kind: "unavailable", retry: () => void accounts.refetch() };
  } else if (balanceQuery.isError) {
    primaryAction = { kind: "unavailable", retry: () => void balanceQuery.refetch() };
  } else if (readiness.gate === "NeedsEnableTrading") {
    primaryAction = {
      kind: "setup",
      open: () => {
        setupRunner.reset();
        setIsSetupOpen(true);
      },
    };
  } else if (readiness.gate !== "Ready") {
    primaryAction = { kind: "unavailable", retry: () => void readiness.refetch() };
  } else {
    const intent = currentIntent;
    primaryAction = {
      kind: "submit",
      isPending: submission.isPending,
      run: intent === null ? null : () => runSubmission({ intent, cost: draftView.estimate.cost }),
    };
  }

  const steps = PREDICTION_SETUP_STEPS.map((step): PredictionSetupStepView => ({
    step,
    status:
      setupRunner.pendingStep === step
        ? "pending"
        : setupRunner.isDone(step)
          ? "done"
          : setupRunner.activeStep === step
            ? "active"
            : "waiting",
  }));

  return {
    draft: draftView,
    balance: resolveBalance(owner, active, balanceQuery),
    tick:
      tickQuery.data !== undefined
        ? { kind: "ready" }
        : tickQuery.isError
          ? { kind: "error", retry: () => void tickQuery.refetch() }
          : { kind: "loading" },
    primaryAction,
    setup: {
      isOpen: isSetupOpen,
      isPending: setupRunner.isPending,
      canClose: !setupRunner.isPending,
      steps,
      activeStep: setupRunner.activeStep,
      error:
        setupRunner.error === null
          ? null
          : classifyWalletError(setupRunner.error) === "chainSwitchFailed"
            ? "chainSwitchFailed"
            : "unknown",
      runNext: () =>
        setupRunner.activeStep === null
          ? Promise.resolve(false)
          : setupRunner.runStep(setupRunner.activeStep),
      close: () => {
        if (setupRunner.isPending) return;
        setIsSetupOpen(false);
        void readiness.refetch();
      },
    },
  };
}

function resolveBalance(
  owner: Address | undefined,
  active: NonNullable<ReturnType<typeof usePredictionAccount>["data"]>["active"],
  query: ReturnType<typeof usePusdBalance>,
): PredictionOrderTicketBalance {
  if (owner === undefined || active === null) return { kind: "absent" };
  if (query.isPending) return { kind: "loading" };
  if (query.isError) return { kind: "error", retry: () => void query.refetch() };
  return query.data === undefined ? { kind: "loading" } : { kind: "ready", value: query.data };
}
