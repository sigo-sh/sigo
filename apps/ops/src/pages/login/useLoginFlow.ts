/**
 * 登录流程的单一状态源（SIG-258 review P1-7）：step / email / challenge / sentAt + 三个 mutation 都在这里，
 * 页面与各步只做装配与渲染，不再三层透传 `commonStart`。
 *
 * 第一因子：邮箱 + Turnstile → `auth/otp/start`；第二因子：`auth/totp` 或 `auth/recovery`。
 * 成功后回 `next`（缺省 `/`）；首次登录未注册 TOTP 时 AuthGate 会接着强制去 `/enroll`。
 */
import { useState } from "react";
import { useMutation } from "@tanstack/react-query";

import { opsAuthApi, opsErrorCode } from "../../platform/opsApi";
import { safeOpsNext } from "../../platform/opsRedirect";
import { startErrorText } from "./loginCopy";
import type { StartOtpInput } from "./StartOtpStep";

export type LoginStep = "email" | "otp" | "second";

export type SecondFactorKind = "totp" | "recovery";

export interface SecondFactorInput {
  readonly kind: SecondFactorKind;
  readonly code: string;
}

export function useLoginFlow() {
  const [next] = useState(() =>
    safeOpsNext(new URLSearchParams(window.location.search).get("next")),
  );
  const [step, setStep] = useState<LoginStep>("email");
  const [email, setEmail] = useState("");
  const [challenge, setChallenge] = useState("");
  const [sentAt, setSentAt] = useState(0);

  const start = useMutation({
    mutationFn: (input: StartOtpInput) => opsAuthApi.startOtp(input),
    onSuccess: (_result, input) => {
      setEmail(input.email);
      setSentAt(Date.now());
      setStep("otp");
    },
  });

  const verify = useMutation({
    mutationFn: opsAuthApi.verifyOtp,
    onSuccess: (result) => {
      setChallenge(result.challenge);
      setStep("second");
    },
  });

  const second = useMutation({
    mutationFn: (input: SecondFactorInput) => {
      const payload = { challenge, code: input.code };
      return input.kind === "totp" ? opsAuthApi.totp(payload) : opsAuthApi.recovery(payload);
    },
    onSuccess: () => {
      // 登录响应只有身份（票面 { operator, role }）；会话与 totpEnrolled 由 AuthGate 的 auth/me 重取。
      window.location.assign(next);
    },
  });

  const backToEmail = () => {
    setStep("email");
    setChallenge("");
    setSentAt(0);
    start.reset();
    verify.reset();
    second.reset();
  };

  return {
    next,
    step,
    email,
    challenge,
    sentAt,
    start,
    verify,
    second,
    backToEmail,
    startError: start.isError ? startErrorText(opsErrorCode(start.error)) : null,
  };
}

export type LoginFlow = ReturnType<typeof useLoginFlow>;
