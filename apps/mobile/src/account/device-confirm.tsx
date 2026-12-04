import { formatUserCode, normalizeUserCode } from "@sigo/accounts/contract";
import { useState } from "react";
import { Text, View } from "react-native";

import { Button, Callout, Card, Field, FormScrollView, IconHero } from "../ui/index.ts";
import { accountApi, AccountSessionExpired } from "./account-api.ts";

// 在手机上确认 `sigo login`：输入电脑终端里显示的短码，核对后批准或拒绝。
// 没有专门画板（IOSStateNoMachine 的脚注指向这里），沿用 Web 确认页的文案与 iOS 分组样式。

type Step =
  | { kind: "enter"; error?: string }
  | { kind: "confirm"; code: string; error?: string }
  | { kind: "done"; approved: boolean };

const SESSION_EXPIRED = "Sign-in expired. Go back to My computers and sign in again.";

/** 请求失败的提示：会话失效要重新登录；其他（网络、超时、服务出错）给出 `fallback`。 */
function failureMessage(error: unknown, fallback: string): string {
  if (error instanceof AccountSessionExpired) return SESSION_EXPIRED;
  // fetch 的网络失败、超时和服务错误都是 Error；不是 Error 的异常不是这里能处理的。
  if (error instanceof Error) return fallback;
  throw error;
}

/** 读短码（读取即认领到当前账号）：能确认时进入核对页，否则留在输入页并说明原因。 */
async function review(service: URL, code: string): Promise<Step> {
  try {
    const result = await accountApi(service).readDeviceReview(code);
    if (!result)
      return {
        kind: "enter",
        error: "This device code is invalid or expired. Run sigo login again on the computer.",
      };
    if (result.status !== "pending")
      return { kind: "enter", error: "This device code has already been confirmed or denied." };
    return { kind: "confirm", code };
  } catch (error) {
    return {
      kind: "enter",
      error: failureMessage(error, "Could not reach the account service. Please try again later."),
    };
  }
}

async function decide(service: URL, code: string, approve: boolean): Promise<Step> {
  try {
    await accountApi(service).decideDevice(code, approve ? "approve" : "deny");
    return { kind: "done", approved: approve };
  } catch (error) {
    return {
      kind: "confirm",
      code,
      error: failureMessage(
        error,
        "Could not submit your decision. The device code may have expired. Please enter it again.",
      ),
    };
  }
}

export function DeviceConfirmScreen({
  service,
  accountName,
  onDone,
}: {
  service: URL;
  accountName: string;
  onDone: () => void;
}) {
  const [input, setInput] = useState("");
  const [step, setStep] = useState<Step>({ kind: "enter" });
  const [busy, setBusy] = useState<"review" | "approve" | "deny">();
  const code = normalizeUserCode(input);

  function run(kind: "review" | "approve" | "deny", task: Promise<Step>) {
    setBusy(kind);
    void task.then((next) => {
      setStep(next);
      setBusy(undefined);
    });
  }

  if (step.kind === "done")
    return (
      <FormScrollView
        className="bg-surface-grouped"
        contentContainerClassName="p-6 gap-8"
        testID="device-confirm-done"
      >
        <IconHero
          icon={step.approved ? "checkmark-circle-outline" : "close-circle-outline"}
          tone={step.approved ? "success" : "neutral"}
          size="lg"
          title={step.approved ? "Confirmed" : "Denied"}
        >
          {step.approved
            ? "Return to your terminal and sigo login will finish automatically. The computer will appear in My computers once online."
            : "This computer will not be linked to your account."}
        </IconHero>
        <Button full size="large" variant="secondary" onPress={onDone}>
          Back to My computers
        </Button>
      </FormScrollView>
    );

  if (step.kind === "confirm")
    return (
      <FormScrollView
        className="bg-surface-grouped"
        contentContainerClassName="p-4 gap-6"
        testID="device-confirm"
      >
        <IconHero icon="laptop-outline" tone="accent" size="lg" title="Confirm computer sign-in">
          The computer running sigo login will be linked to {accountName}'s account. Verify the
          device code shown in the terminal:
        </IconHero>
        <Card pad="xl" radius="grouped" className="items-center">
          <Text
            accessibilityLabel={`Device code ${formatUserCode(step.code).split("").join(" ")}`}
            className="text-display tracking-widest text-fg font-mono-semibold"
          >
            {formatUserCode(step.code)}
          </Text>
        </Card>
        {step.error !== undefined && (
          <Callout tone="destructive" alert>
            {step.error}
          </Callout>
        )}
        <View className="gap-2.5">
          <Button
            full
            size="large"
            loading={busy === "approve"}
            disabled={!!busy}
            onPress={() => run("approve", decide(service, step.code, true))}
          >
            Confirm sign-in
          </Button>
          <Button
            full
            size="large"
            variant="outline"
            loading={busy === "deny"}
            disabled={!!busy}
            onPress={() => run("deny", decide(service, step.code, false))}
          >
            Not me, deny
          </Button>
        </View>
        <Text className="px-2 text-label text-fg-subtle">
          If the device code does not match your terminal or you did not run this command, choose
          deny.
        </Text>
      </FormScrollView>
    );

  function submit() {
    if (code && !busy) run("review", review(service, code));
  }
  return (
    <FormScrollView
      className="bg-surface-grouped"
      contentContainerClassName="p-4 gap-6"
      testID="device-code-entry"
    >
      <IconHero icon="terminal-outline" tone="accent" size="lg" title="Confirm computer sign-in">
        Run sigo login on the computer and enter the device code shown in the terminal.
      </IconHero>
      <Field
        label="Device code"
        value={input}
        onChangeText={setInput}
        autoCapitalize="characters"
        autoCorrect={false}
        autoComplete="off"
        maxLength={9}
        returnKeyType="go"
        onSubmitEditing={submit}
      />
      {step.error !== undefined && (
        <Callout tone="destructive" alert testID="device-code-error">
          {step.error}
        </Callout>
      )}
      <Button
        full
        size="large"
        loading={busy === "review"}
        disabled={!code || !!busy}
        onPress={submit}
      >
        Continue
      </Button>
    </FormScrollView>
  );
}
