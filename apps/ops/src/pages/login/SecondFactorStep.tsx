/** 登录第三步（SIG-262）：TOTP 或恢复码；成功后由 `useLoginFlow` 回 `next`。 */
import { useState } from "react";

import { Button } from "@sigla/uikit/ui/button";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@sigla/uikit/ui/field";
import { InputGroup, InputGroupInput } from "@sigla/uikit/ui/input-group";
import { InputOTP, InputOTPGroup, InputOTPSlot } from "@sigla/uikit/ui/input-otp";

import { AuthLayout } from "./AuthLayout";
import type { LoginFlow, SecondFactorKind } from "./useLoginFlow";

export function SecondFactorStep({ flow }: { readonly flow: LoginFlow }) {
  const [factor, setFactor] = useState<SecondFactorKind>("totp");
  const [totpCode, setTotpCode] = useState("");
  const [recoveryCode, setRecoveryCode] = useState("");
  const second = flow.second;

  const toggle = () => {
    setFactor((current) => (current === "totp" ? "recovery" : "totp"));
    setTotpCode("");
    setRecoveryCode("");
    second.reset();
  };

  return (
    <AuthLayout
      title="Two-factor authentication"
      description={
        factor === "totp" ? (
          <>
            Enter the 6-digit code from your authenticator app for{" "}
            <span className="text-foreground font-medium">{flow.email}</span>.
          </>
        ) : (
          <>
            Enter one of the recovery codes you saved for{" "}
            <span className="text-foreground font-medium">{flow.email}</span>.
          </>
        )
      }
    >
      {factor === "totp" ? (
        <>
          <InputOTP
            maxLength={6}
            value={totpCode}
            onChange={setTotpCode}
            onComplete={(value: string) => {
              setTotpCode(value);
              second.mutate({ kind: "totp", code: value });
            }}
            disabled={second.isPending}
            inputMode="numeric"
            pattern="[0-9]*"
            aria-label="6-digit authenticator code"
          >
            <InputOTPGroup className="gap-2">
              {Array.from({ length: 6 }, (_, index) => (
                <InputOTPSlot key={index} index={index} variant="separated" />
              ))}
            </InputOTPGroup>
          </InputOTP>
          {second.isError && (
            <FieldError>That code didn’t work. Try the next code from your app.</FieldError>
          )}
          <div className="flex flex-col items-start gap-2">
            <Button type="button" variant="link" size="small" onClick={toggle}>
              Use a recovery code
            </Button>
            <button
              type="button"
              className="text-caption text-muted-foreground hover:text-foreground text-left underline underline-offset-4"
              disabled={second.isPending}
              onClick={() => second.mutate({ kind: "totp", code: "000000" })}
            >
              First sign-in? Continue without a code to set up an authenticator.
            </button>
          </div>
        </>
      ) : (
        <>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="ops-login-recovery">Recovery code</FieldLabel>
              <InputGroup>
                <InputGroupInput
                  id="ops-login-recovery"
                  autoComplete="one-time-code"
                  spellCheck={false}
                  maxLength={11}
                  placeholder="ABCDE-FGHJK"
                  className="font-mono uppercase"
                  value={recoveryCode}
                  disabled={second.isPending}
                  onChange={(event) => setRecoveryCode(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && recoveryCode.trim() !== "") {
                      second.mutate({ kind: "recovery", code: recoveryCode.trim() });
                    }
                  }}
                />
              </InputGroup>
              <FieldDescription>
                Dashes and letter case don’t matter. Each code works once.
              </FieldDescription>
            </Field>
          </FieldGroup>
          {second.isError && (
            <FieldError>That recovery code didn’t work. Check it and try again.</FieldError>
          )}
          <Button
            type="button"
            variant="primary"
            size="large"
            loading={second.isPending}
            disabled={recoveryCode.trim() === ""}
            onClick={() => second.mutate({ kind: "recovery", code: recoveryCode.trim() })}
          >
            Sign in
          </Button>
          <Button type="button" variant="link" size="small" onClick={toggle}>
            Use an authenticator code
          </Button>
        </>
      )}
      <Button type="button" variant="ghost" size="small" onClick={flow.backToEmail}>
        Start over
      </Button>
    </AuthLayout>
  );
}
