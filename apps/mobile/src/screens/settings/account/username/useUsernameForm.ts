// 设名 / 改名表单状态机（SIGLA-1632）。
//
// 职责边界：
// - 输入的合法性只问 `@sigla/users` 的 `checkUsernameInput`（与服务端同一实现），本文件不复制正则；
// - 占用查询只是提示，提交才是裁决；查询 / 提交 / 核对三类异步回包都必须过同一道新鲜度闸
//   （挂载态 + 发起 scope + identityCurrent + 有效性 epoch + 请求轮次）——旧钱包、旧会话或
//   身份失效再恢复（同 scope）的迟到回包都不能触发 onDone、不能把结果写进当前界面；
// - 身份信号（scope / identityCurrent / ports / onDone）在 **commit 期**（useLayoutEffect）同步：
//   passive effect 之前结算的旧 promise 不能读到旧身份；
// - 身份有效性每变一次推进一个 epoch：在途 saving / verifying / checking 带发起 epoch，界面在旧 epoch
//   直接视为 idle（新会话可继续操作）；在途锁也按 epoch 归属，旧 promise 的 finally 不能解锁新会话的
//   新请求，同一个名字的旧占用查询也不能挡住 / 清掉新请求的检查锁；
// - 响应丢失（网络 / 超时 / 5xx）不宣告失败，统一回读 /me 核对：读到目标名 ⇒ 已保存；
//   读到旧名 / 未设名 / 读失败都**不等于**没写进去（服务端可能稍后才落库）⇒ 保持「未确认」，
//   保留输入与原候选；用户可主动再核对，也可显式重试**同一个**目标（后端同名幂等）。
//   编辑草稿不会清掉未确认告警，也不会把另一个候选名发出去；身份恢复也不清未确认的写入风险。
import { useLayoutEffect, useRef, useState } from "react";

import { checkUsernameInput } from "@sigla/users/shell";

import type {
  CurrentUsernameRead,
  UsernameAvailabilityResult,
  UsernameFormPorts,
  UsernameSubmitOptions,
  UsernameSubmitResult,
} from "./username.types";

export type UsernameAvailabilityState =
  | { readonly kind: "idle" }
  /** 在途查询带着发起时的身份 epoch；epoch 变化后不在界面上残留 loading。 */
  | { readonly kind: "checking"; readonly candidate: string; readonly epoch: number }
  | { readonly kind: "available"; readonly candidate: string }
  /** 占用或命中保留名（服务端同码 `USERNAME_UNAVAILABLE`），不再声称「被抢走」。 */
  | { readonly kind: "unavailable"; readonly candidate: string }
  | { readonly kind: "checkFailed"; readonly candidate: string };

export type UsernameRejectionReason = "unavailable" | "validation" | "sessionExpired";

export type UsernameSubmissionState =
  | { readonly kind: "idle" }
  /** 在途写带着发起时的身份 epoch；epoch 变化后不在界面上残留 loading。 */
  | { readonly kind: "saving"; readonly candidate: string; readonly epoch: number }
  | { readonly kind: "verifying"; readonly candidate: string; readonly epoch: number }
  | { readonly kind: "saved"; readonly username: string }
  | { readonly kind: "rejected"; readonly reason: UsernameRejectionReason }
  | { readonly kind: "rateLimited"; readonly retryAfterSeconds: number | null }
  | { readonly kind: "cooldown"; readonly retryAt: string }
  | { readonly kind: "unconfirmed"; readonly candidate: string };

export interface UsernameFormOptions {
  /** 当前已设用户名（服务端返回值）；设名步骤传 null。 */
  readonly currentUsername: string | null;
  readonly identityScope: string;
  /** 当前身份仍有效；false 时禁发起写 / 核对，并丢弃在途结果（父级正在强制离开）。 */
  readonly identityCurrent: boolean;
  readonly ports: UsernameFormPorts;
  readonly onDone?: (username: string) => void;
}

export interface UsernameFormBinding {
  readonly draft: string;
  readonly normalized: string | null;
  readonly validationIssue: "tooShort" | "tooLong" | "invalidCharacters" | null;
  /** 草稿与服务端已确认名（设名步骤为空串）不同——即「确有未保存改动」，供离开确认用。 */
  readonly dirty: boolean;
  /** 归一后仍等于当前名（改名时含仅大小写不同）：语义上无变化，不查占用也不发写请求。 */
  readonly unchanged: boolean;
  readonly pending: boolean;
  readonly canSubmit: boolean;
  readonly availability: UsernameAvailabilityState;
  readonly submission: UsernameSubmissionState;
  readonly setDraft: (text: string) => void;
  /** 设名步骤的「交易表现显示在主页」选择（默认开，ADR-0247）；改名模式不使用。 */
  readonly showTradingStats: boolean;
  readonly setShowTradingStats: (value: boolean) => void;
  /** 失焦 / 主动触发占用查询；查询不是预约。 */
  readonly checkAvailability: () => void;
  readonly submit: () => void;
  /** 未确认态下回读 /me 再核对一次（不重发写请求）。 */
  readonly retryVerification: () => void;
  /** 未确认态下显式重试**原候选**（后端同名提交幂等；不会换成当前草稿里的新名字）。 */
  readonly retrySubmission: () => void;
}

/** 一次异步操作发起时的身份快照；结算时据此判断结果是否仍归本屏。 */
interface RequestOrigin {
  readonly scope: string;
  readonly validityEpoch: number;
}

export function useUsernameForm({
  currentUsername,
  identityScope,
  identityCurrent,
  ports,
  onDone,
}: UsernameFormOptions): UsernameFormBinding {
  // 改名模式的初值就是服务端当前名：挂载即 dirty 会让 Q14 的「无改动直接返回」误弹确认。
  const [draft, setDraftState] = useState(currentUsername ?? "");
  // 已确认基线：保存成功后改成服务端返回的名字（父级资料尚未刷新也不会被当成未保存）。
  const [confirmedUsername, setConfirmedUsername] = useState(currentUsername);
  const [availabilityState, setAvailability] = useState<UsernameAvailabilityState>({
    kind: "idle",
  });
  const [submissionState, setSubmission] = useState<UsernameSubmissionState>({ kind: "idle" });
  const [showTradingStats, setShowTradingStats] = useState(true);

  // 异步续段只认最新身份：scope / 有效性 / ports / onDone 都在 commit 期同步（useLayoutEffect），
  // 否则父级同一 handler 里置 invalid 后立即导航会留下 commit→passive 窗口，旧 promise 可能先结算。
  const latest = useRef({ identityScope, ports, onDone });
  const mounted = useRef(true);
  const scopeRef = useRef(identityScope);
  const identityCurrentRef = useRef(identityCurrent);
  const validityEpochRef = useRef(0);

  // 身份有效性每变一次（含同 scope 的 false→true 恢复）就推进一个 epoch；用 state 承接变化，
  // 让本次渲染立刻把旧 epoch 的在途 saving / verifying / checking 显示成 idle（新会话可继续操作）。
  const [identitySignal, setIdentitySignal] = useState({ current: identityCurrent, epoch: 0 });
  if (identitySignal.current !== identityCurrent) {
    setIdentitySignal({ current: identityCurrent, epoch: identitySignal.epoch + 1 });
  }
  const validityEpoch = identitySignal.epoch;

  useLayoutEffect(() => {
    scopeRef.current = identityScope;
    identityCurrentRef.current = identityCurrent;
    validityEpochRef.current = validityEpoch;
    latest.current = { identityScope, ports, onDone };
  }, [identityScope, identityCurrent, validityEpoch, ports, onDone]);

  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  /** 草稿每改一次 +1：在途的占用查询回包随之作废。 */
  const draftRevision = useRef(0);
  /**
   * 在途占用查询的候选 + epoch：旧 epoch 不挡新会话对同一个名字重查；
   * 旧请求的 finally 也只看自己 epoch 的锁，不能清掉新请求的锁。
   */
  const availabilityInFlight = useRef<{ candidate: string; epoch: number } | null>(null);
  /** 每次提交 / 核对 +1：乱序回包只认最后一轮。 */
  const submitRound = useRef(0);
  /**
   * 在途写的 epoch（null = 空闲）：同 epoch 才算「忙」，旧 epoch 的 promise 不能把新会话锁死；
   * finally 只在 epoch 与轮次都对上时才解锁。
   */
  const submissionInFlightEpoch = useRef<number | null>(null);

  const ownsResult = (origin: RequestOrigin): boolean =>
    mounted.current &&
    scopeRef.current === origin.scope &&
    identityCurrentRef.current &&
    validityEpochRef.current === origin.validityEpoch;

  const captureOrigin = (): RequestOrigin => ({
    scope: scopeRef.current,
    validityEpoch: validityEpochRef.current,
  });

  const parsed = checkUsernameInput(draft);
  const normalized = parsed.ok ? parsed.username : null;
  // 旧 epoch 的在途状态在界面上直接视为 idle；旧 promise 结算仍会被 ownsResult 丢弃，
  // 既不复活旧 success / error / 401 / onDone，也不会把新会话卡在 loading。
  const availability: UsernameAvailabilityState =
    availabilityState.kind === "checking" && availabilityState.epoch !== validityEpoch
      ? { kind: "idle" }
      : availabilityState;
  const submission: UsernameSubmissionState =
    (submissionState.kind === "saving" || submissionState.kind === "verifying") &&
    submissionState.epoch !== validityEpoch
      ? { kind: "idle" }
      : submissionState;
  const pending = submission.kind === "saving" || submission.kind === "verifying";
  const unchanged = normalized !== null && normalized === (currentUsername?.toLowerCase() ?? null);
  // 未确认 / 已保存时主按钮不再发写请求：前者由明确的「再核对 / 同名重试」收口，
  // 后者说明这次保存已完成，避免同 tick 之外再点一次造成第二笔写。
  const canSubmit =
    identityCurrent &&
    parsed.ok &&
    !unchanged &&
    !pending &&
    availability.kind !== "unavailable" &&
    submission.kind !== "unconfirmed" &&
    submission.kind !== "saved";

  const setDraft = (text: string) => {
    if (identityCurrentRef.current === false) return;
    draftRevision.current += 1;
    setDraftState(text);
    setAvailability({ kind: "idle" });
    // 未确认告警必须留着：改字不能把「可能已保存」的提示和核对入口清掉。
    setSubmission((previous) =>
      previous.kind === "saving" || previous.kind === "verifying" || previous.kind === "unconfirmed"
        ? previous
        : { kind: "idle" },
    );
  };

  const checkAvailability = () => {
    if (!parsed.ok || !identityCurrentRef.current) return;
    const candidate = parsed.username;
    // 当前名不查：改名时输入自己（含仅大小写不同）不是「占用」问题，语义上无变化。
    if (candidate === (currentUsername?.toLowerCase() ?? null)) return;
    const origin = captureOrigin();
    // 同 epoch 的同一个名字正在查才防重；旧 epoch 的锁不挡新会话，失败 / 已有结果也允许原地再查。
    const inFlight = availabilityInFlight.current;
    if (
      inFlight !== null &&
      inFlight.candidate === candidate &&
      inFlight.epoch === origin.validityEpoch
    )
      return;
    availabilityInFlight.current = { candidate, epoch: origin.validityEpoch };
    const revision = draftRevision.current;
    setAvailability({ kind: "checking", candidate, epoch: origin.validityEpoch });
    void (async () => {
      let result: UsernameAvailabilityResult;
      try {
        result = await latest.current.ports.checkAvailability(candidate);
      } catch {
        result = { status: "failed" };
      }
      // 只清自己 epoch 的锁：旧请求不得解掉新会话对同一个名字的检查锁。
      if (
        availabilityInFlight.current?.candidate === candidate &&
        availabilityInFlight.current.epoch === origin.validityEpoch
      ) {
        availabilityInFlight.current = null;
      }
      if (draftRevision.current !== revision || !ownsResult(origin)) return;
      setAvailability(
        result.status === "answered"
          ? { kind: result.available ? "available" : "unavailable", candidate }
          : { kind: "checkFailed", candidate },
      );
    })();
  };

  const finishSaved = (username: string, origin: RequestOrigin) => {
    if (!ownsResult(origin)) return;
    setConfirmedUsername(username);
    setDraftState(username);
    setSubmission({ kind: "saved", username });
    latest.current.onDone?.(username);
  };

  const verifySaved = async (candidate: string, origin: RequestOrigin) => {
    setSubmission({ kind: "verifying", candidate, epoch: origin.validityEpoch });
    let read: CurrentUsernameRead;
    try {
      read = await latest.current.ports.readCurrentUsername();
    } catch {
      read = { status: "failed" };
    }
    if (!ownsResult(origin)) return;
    // 401 是会话失效，不是读取抖动：走重新登录提示，不能永远停在「再核对」。
    if (read.status === "sessionExpired") {
      setSubmission({ kind: "rejected", reason: "sessionExpired" });
      return;
    }
    if (
      read.status === "read" &&
      read.username !== null &&
      read.username.toLowerCase() === candidate
    ) {
      finishSaved(read.username, origin);
      return;
    }
    // 读到旧名 / 未设名 / 读失败都只说明「此刻还没看到新名」：一次 GET 不能证明服务端不会稍后落库，
    // 也不能证明已经写进去了 ⇒ 停在明确的「未确认」态，保留输入与原候选等用户处理。
    setSubmission({ kind: "unconfirmed", candidate });
  };

  const submitCandidate = (candidate: string) => {
    if (!identityCurrentRef.current) return;
    const origin = captureOrigin();
    const epoch = origin.validityEpoch;
    // 同步防并发：同 epoch 下快速双击 / 重试在同一渲染帧内只发一次；旧 epoch 的锁已随会话作废。
    if (submissionInFlightEpoch.current === epoch) return;
    submissionInFlightEpoch.current = epoch;
    const round = submitRound.current + 1;
    submitRound.current = round;
    setSubmission({ kind: "saving", candidate, epoch });
    void (async () => {
      try {
        let result: UsernameSubmitResult;
        try {
          // 只有设名步骤且用户关掉了开关才带选项（开是服务端默认，不多发一次写）。
          const options: UsernameSubmitOptions | undefined =
            currentUsername === null && !showTradingStats ? { showTradingStats: false } : undefined;
          result =
            options === undefined
              ? await latest.current.ports.submit(candidate)
              : await latest.current.ports.submit(candidate, options);
        } catch {
          result = { status: "unconfirmed" };
        }
        if (submitRound.current !== round || !ownsResult(origin)) return;
        if (result.status === "saved") {
          finishSaved(result.username, origin);
          return;
        }
        if (result.status === "unconfirmed") {
          await verifySaved(candidate, origin);
          return;
        }
        if (result.status === "cooldown") {
          setSubmission({ kind: "cooldown", retryAt: result.retryAt });
          return;
        }
        if (result.status === "rateLimited") {
          setSubmission({
            kind: "rateLimited",
            retryAfterSeconds: result.retryAfterSeconds ?? null,
          });
          return;
        }
        if (result.status === "unavailable") {
          // 提交裁决优先于先前的占用提示：不能同时显示 Available 与冲突。
          setAvailability({ kind: "unavailable", candidate });
          setSubmission({ kind: "rejected", reason: "unavailable" });
          return;
        }
        setSubmission({ kind: "rejected", reason: result.status });
      } finally {
        // 旧 epoch 的 finally 不能解锁新会话的新请求。
        if (submissionInFlightEpoch.current === epoch && submitRound.current === round) {
          submissionInFlightEpoch.current = null;
        }
      }
    })();
  };

  const submit = () => {
    if (!canSubmit || !parsed.ok) return;
    submitCandidate(parsed.username);
  };

  const retryVerification = () => {
    if (submission.kind !== "unconfirmed" || !identityCurrentRef.current) return;
    const origin = captureOrigin();
    const epoch = origin.validityEpoch;
    if (submissionInFlightEpoch.current === epoch) return;
    submissionInFlightEpoch.current = epoch;
    const round = submitRound.current + 1;
    submitRound.current = round;
    void (async () => {
      try {
        await verifySaved(submission.candidate, origin);
      } finally {
        if (submissionInFlightEpoch.current === epoch && submitRound.current === round) {
          submissionInFlightEpoch.current = null;
        }
      }
    })();
  };

  const retrySubmission = () => {
    if (submission.kind !== "unconfirmed") return;
    // 只重试原候选：即使草稿已被改成别的名字，也不会把新目标发出去。
    submitCandidate(submission.candidate);
  };

  return {
    draft,
    normalized,
    validationIssue: parsed.ok ? null : parsed.issue,
    dirty: submission.kind !== "saved" && draft !== (confirmedUsername ?? ""),
    unchanged,
    pending,
    canSubmit,
    availability,
    submission,
    setDraft,
    showTradingStats,
    setShowTradingStats,
    checkAvailability,
    submit,
    retryVerification,
    retrySubmission,
  };
}
