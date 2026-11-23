/** 登录第一步（SIG-262）：邮箱 + Turnstile → `auth/otp/start`。 */
import { useState } from "react";

import { Alert, AlertDescription } from "@sigla/uikit/ui/alert";
import { Button } from "@sigla/uikit/ui/button";
import { Field, FieldError, FieldGroup, FieldLabel } from "@sigla/uikit/ui/field";
import { InputGroup, InputGroupInput } from "@sigla/uikit/ui/input-group";

import { AuthLayout } from "./AuthLayout";
import { turnstileSiteKey } from "./turnstile";
import { TurnstileWidget } from "./TurnstileWidget";
import type { LoginFlow } from "./useLoginFlow";

export interface StartOtpInput {
  readonly email: string;
  readonly turnstileToken: string;
}

export function StartOtpStep({ flow }: { readonly flow: LoginFlow }) {
  const siteKey = turnstileSiteKey();
  const [email, setEmail] = useState("");
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);

  const submit = () => {
    const address = email.trim();
    if (address === "" || turnstileToken === null) return;
    flow.start.mutate({ email: address, turnstileToken });
  };
  const startError = flow.startError;

  return (
    <AuthLayout
      title="Sign in"
      description="Use your registered operator email. We’ll send a 6-digit code to confirm it."
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="ops-login-email">Email</FieldLabel>
            <InputGroup>
              <InputGroupInput
                id="ops-login-email"
                type="email"
                autoComplete="email"
                value={email}
                placeholder="name@sigla.pro"
                onChange={(event) => setEmail(event.target.value)}
              />
            </InputGroup>
          </Field>
        </FieldGroup>
        {siteKey === null ? (
          <Alert variant="destructive" className="px-3 py-2.5">
            <AlertDescription className="text-caption">
              Sign-in isn’t configured on this environment: the Turnstile site key is missing.
            </AlertDescription>
          </Alert>
        ) : (
          <div className="flex flex-col gap-1.5">
            <span className="text-label text-muted-foreground">Verification</span>
            <TurnstileWidget
              siteKey={siteKey}
              onToken={setTurnstileToken}
              onError={() => setTurnstileToken(null)}
            />
          </div>
        )}
        {startError !== null && <FieldError>{startError}</FieldError>}
        <Button
          type="submit"
          variant="primary"
          size="large"
          loading={flow.start.isPending}
          disabled={siteKey === null || email.trim() === "" || turnstileToken === null}
        >
          Continue
        </Button>
        <p className="text-caption text-muted-foreground m-0">
          No access? Ask an access admin to add your email to the operator directory.
        </p>
      </form>
    </AuthLayout>
  );
}
