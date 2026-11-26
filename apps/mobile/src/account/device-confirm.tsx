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

const SESSION_EXPIRED = "登录已失效，请返回我的电脑重新登录。";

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
      return { kind: "enter", error: "短码已过期或无效，请在电脑上重新运行 sigo login。" };
    if (result.status !== "pending") return { kind: "enter", error: "这个短码已经确认或拒绝过。" };
    return { kind: "confirm", code };
  } catch (error) {
    return { kind: "enter", error: failureMessage(error, "连不上账号服务，请稍后重试。") };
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
      error: failureMessage(error, "没有提交成功。短码可能已过期，请重新输入。"),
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
        className="bg-grouped-background"
        contentContainerClassName="p-6 gap-8"
        testID="device-confirm-done"
      >
        <IconHero
          icon={step.approved ? "checkmark-circle-outline" : "close-circle-outline"}
          tone={step.approved ? "success" : "neutral"}
          size="lg"
          title={step.approved ? "已确认" : "已拒绝"}
        >
          {step.approved
            ? "回到终端，sigo login 会自动完成。电脑上线后会出现在「我的电脑」。"
            : "这台电脑不会挂到你的账号。"}
        </IconHero>
        <Button full size="large" variant="secondary" onPress={onDone}>
          返回我的电脑
        </Button>
      </FormScrollView>
    );

  if (step.kind === "confirm")
    return (
      <FormScrollView
        className="bg-grouped-background"
        contentContainerClassName="p-4 gap-6"
        testID="device-confirm"
      >
        <IconHero icon="laptop-outline" tone="accent" size="lg" title="确认登录这台电脑">
          运行 sigo login 的电脑会挂到 {accountName} 的账号上。先核对终端里显示的短码：
        </IconHero>
        <Card pad="xl" radius="grouped" className="items-center">
          <Text
            accessibilityLabel={`短码 ${formatUserCode(step.code).split("").join(" ")}`}
            className="text-display tracking-widest text-foreground font-mono-semibold"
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
            确认登录
          </Button>
          <Button
            full
            size="large"
            variant="outline"
            loading={busy === "deny"}
            disabled={!!busy}
            onPress={() => run("deny", decide(service, step.code, false))}
          >
            不是我，拒绝
          </Button>
        </View>
        <Text className="px-2 text-label text-text-3">
          短码和终端里的不一致，或者不是你刚运行的命令，请选择拒绝。
        </Text>
      </FormScrollView>
    );

  function submit() {
    if (code && !busy) run("review", review(service, code));
  }
  return (
    <FormScrollView
      className="bg-grouped-background"
      contentContainerClassName="p-4 gap-6"
      testID="device-code-entry"
    >
      <IconHero icon="terminal-outline" tone="accent" size="lg" title="确认电脑登录">
        在电脑上运行 sigo login，输入终端里显示的短码。
      </IconHero>
      <Field
        label="短码"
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
        继续
      </Button>
    </FormScrollView>
  );
}
