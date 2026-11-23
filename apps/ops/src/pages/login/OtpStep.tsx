/** 登录第二步（SIG-262）：6 位邮箱验证码，自动提交；60 秒后可用新 Turnstile token 重发。 */
import { useEffect, useState } from "react";

import { Button } from "@sigla/uikit/ui/button";
import { FieldError } from "@sigla/uikit/ui/field";
import { InputOTP, InputOTPGroup, InputOTPSlot } from "@sigla/uikit/ui/input-otp";

import { AuthLayout } from "./AuthLayout";
import { turnstileSiteKey } from "./turnstile";
import { TurnstileWidget } from "./TurnstileWidget";
import type { LoginFlow } from "./useLoginFlow";

export function OtpStep({ flow }: { readonly flow: LoginFlow }) {
  const siteKey = turnstileSiteKey();
  const [code, setCode] = useState("");
  const [resendArmed, setResendArmed] = useState(false);
  const resend = (token: string) => {
    setResendArmed(false);
    flow.start.mutate({ email: flow.email, turnstileToken: token });
  };

  return (
    <AuthLayout
      title="Code sent"
      description={
        <>
          Enter the 6-digit code we sent to{" "}
          <span className="text-foreground font-medium">{flow.email}</span>.
        </>
      }
    >
      <InputOTP
        maxLength={6}
        value={code}
        onChange={setCode}
        onComplete={(value: string) => {
          setCode(value);
          flow.verify.mutate({ email: flow.email, code: value });
        }}
        disabled={flow.verify.isPending}
        inputMode="numeric"
        pattern="[0-9]*"
        aria-label="6-digit email code"
      >
        <InputOTPGroup className="gap-2">
          {Array.from({ length: 6 }, (_, index) => (
            <InputOTPSlot key={index} index={index} variant="separated" />
          ))}
        </InputOTPGroup>
      </InputOTP>
      {flow.verify.isError && (
        <FieldError>That code didn’t work. Check the code and try again.</FieldError>
      )}
      {flow.startError !== null && <FieldError>{flow.startError}</FieldError>}
      <div className="flex items-center justify-between gap-2">
        <Button type="button" variant="ghost" size="small" onClick={flow.backToEmail}>
          Change email
        </Button>
        <ResendCountdown
          key={flow.sentAt}
          disabled={resendArmed || flow.start.isPending}
          onResend={() => setResendArmed(true)}
        />
      </div>
      {resendArmed && siteKey !== null && (
        <div className="flex flex-col gap-1.5">
          <span className="text-label text-muted-foreground">
            Complete the check to send a new code.
          </span>
          <TurnstileWidget
            siteKey={siteKey}
            onToken={(token) => {
              if (token !== null) resend(token);
            }}
            onError={() => setResendArmed(false)}
          />
        </div>
      )}
    </AuthLayout>
  );
}

/** 60 秒重发倒计时；父组件按 `sentAt` 换 key 重挂，初始值只在 interval 回调里递减。 */
function ResendCountdown({
  disabled,
  onResend,
}: {
  readonly disabled: boolean;
  readonly onResend: () => void;
}) {
  const [seconds, setSeconds] = useState(60);
  useEffect(() => {
    const id = window.setInterval(() => setSeconds((left) => (left > 0 ? left - 1 : 0)), 1000);
    return () => window.clearInterval(id);
  }, []);
  if (seconds > 0)
    return <span className="text-caption text-muted-foreground">Resend in {seconds}s</span>;
  return (
    <Button type="button" variant="ghost" size="small" onClick={onResend} disabled={disabled}>
      Resend code
    </Button>
  );
}
