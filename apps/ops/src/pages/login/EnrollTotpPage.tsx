/**
 * TOTP 首次注册（SIG-262，ADR-0369 §6）：`auth/me.totpEnrolled = false` 时 AuthGate 强制停在这里。
 * 二维码 / 手输 secret 只来自 `enroll/start`；8 个恢复码只来自 `enroll/confirm`，只展示一次，
 * 勾选「I saved these codes」前不允许离开。
 */
import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { QRCodeSVG } from "qrcode.react";

import { Alert, AlertDescription } from "@sigla/uikit/ui/alert";
import { Button } from "@sigla/uikit/ui/button";
import { Checkbox } from "@sigla/uikit/ui/checkbox";
import { Field, FieldDescription, FieldError, FieldLabel } from "@sigla/uikit/ui/field";
import { InputGroup, InputGroupButton, InputGroupInput } from "@sigla/uikit/ui/input-group";
import { InputOTP, InputOTPGroup, InputOTPSlot } from "@sigla/uikit/ui/input-otp";

import { opsAuthApi, opsErrorCode } from "../../platform/opsApi";
import { safeOpsNext } from "../../platform/opsRedirect";
import { AuthLayout } from "./AuthLayout";

export function EnrollTotpPage() {
  const [next] = useState(() => {
    const raw = safeOpsNext(new URLSearchParams(window.location.search).get("next"));
    return raw.startsWith("/enroll") ? "/" : raw;
  });
  const [code, setCode] = useState("");
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState(false);

  const enrollment = useQuery({
    queryKey: ["ops", "totp-enroll"],
    queryFn: opsAuthApi.enrollStart,
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: 0,
    retry: false,
  });

  const confirm = useMutation({
    mutationFn: opsAuthApi.enrollConfirm,
    onSuccess: () => setCode(""),
  });

  const recoveryCodes = confirm.data?.recoveryCodes ?? null;

  useEffect(() => {
    if (recoveryCodes === null || saved) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      // 有的浏览器仍读 returnValue 才弹确认框。
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [recoveryCodes, saved]);

  if (recoveryCodes !== null)
    return (
      <AuthLayout
        wide
        title="Save your recovery codes"
        description="Each code signs you in once if you lose your authenticator. They won’t be shown again."
      >
        <ul className="grid grid-cols-2 gap-2" aria-label="Recovery codes">
          {recoveryCodes.map((recoveryCode) => (
            <li
              key={recoveryCode}
              className="bg-fill-2 rounded-control text-body px-3 py-2 font-mono tracking-wide"
            >
              {recoveryCode}
            </li>
          ))}
        </ul>
        <label
          htmlFor="ops-saved-recovery-codes"
          className="text-body flex cursor-pointer items-start gap-2.5"
        >
          <Checkbox
            id="ops-saved-recovery-codes"
            size="md"
            checked={saved}
            onCheckedChange={(checked) => setSaved(checked === true)}
          />
          <span>I saved these codes in a safe place.</span>
        </label>
        <Button
          type="button"
          variant="primary"
          size="large"
          disabled={!saved}
          onClick={() => window.location.assign(next)}
        >
          Continue to Sigla Ops
        </Button>
      </AuthLayout>
    );

  return (
    <AuthLayout
      wide
      title="Set up your authenticator"
      description="Scan the QR code with an authenticator app, then enter the 6-digit code it shows."
    >
      {enrollment.isPending && (
        <div className="text-body text-muted-foreground">Preparing your authenticator…</div>
      )}
      {enrollment.isError && (
        <Alert variant="destructive" className="px-3 py-2.5">
          <AlertDescription className="text-caption">
            Couldn’t start authenticator setup ({opsErrorCode(enrollment.error)}). Reload the page
            or ask an access admin.
          </AlertDescription>
        </Alert>
      )}
      {enrollment.data !== undefined && (
        <>
          <div className="flex justify-center">
            <div className="bg-on-fill rounded-container w-fit p-3">
              <QRCodeSVG value={enrollment.data.otpauthUrl} size={176} level="M" />
            </div>
          </div>
          <Field>
            <FieldLabel htmlFor="ops-totp-secret">Can’t scan it? Enter this secret</FieldLabel>
            <InputGroup>
              <InputGroupInput
                id="ops-totp-secret"
                readOnly
                value={enrollment.data.secret}
                className="font-mono"
                onFocus={(event) => event.target.select()}
              />
              <InputGroupButton
                size="sm"
                onClick={() => {
                  void navigator.clipboard
                    .writeText(enrollment.data.secret)
                    .then(() => setCopied(true))
                    .catch(() => setCopied(false));
                }}
              >
                {copied ? "Copied" : "Copy"}
              </InputGroupButton>
            </InputGroup>
            <FieldDescription>
              Use time-based (TOTP) in your app. The secret is shown only on this page.
            </FieldDescription>
          </Field>
          <Field data-invalid={confirm.isError || undefined}>
            <FieldLabel>6-digit code</FieldLabel>
            <InputOTP
              maxLength={6}
              value={code}
              onChange={setCode}
              onComplete={(value: string) => {
                setCode(value);
                confirm.mutate(value);
              }}
              disabled={confirm.isPending}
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
            {confirm.isError && (
              <FieldError>
                That code didn’t work. Check your device clock and try the next code.
              </FieldError>
            )}
          </Field>
        </>
      )}
    </AuthLayout>
  );
}
