import { readServiceAddress } from "@herdbeat/relay/contract";
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";

import { useThemeColors } from "../platform/theme/useThemeColors.ts";
import { Button, Field, FieldError } from "../ui/index.ts";
import { accountApi } from "./account-api.ts";
import { isOfficial, officialService } from "./service-choice.ts";
import type { ServiceProblem } from "./use-account.ts";

// IOSStateEmpty 画板底部的「服务器 · 官方」：点开填自建服务地址，读 `/.well-known/herdbeat` 校验通过才切换；
// 不通过时留在原服务并说明原因。

type ChoiceProblem = ServiceProblem | { ok: false; reason: "invalid_address" };

/** 填错服务地址或服务配错时给用户看的原因。 */
export function serviceProblemText(problem: ChoiceProblem): string {
  switch (problem.reason) {
    case "invalid_address":
      return "服务地址要用 https:// 开头，不带路径。";
    case "unreachable":
      return "连不上这个地址，请检查地址和网络。";
    case "not_herdbeat":
      return "这个地址不是 Herdbeat 服务。";
    case "unsupported_version":
      return "这台服务器的版本比 App 新，请更新 App 后重试。";
    case "origin_mismatch":
      return `这台服务器声明的地址是 ${new URL(problem.declared).host}，与填写的不一致。请检查它的 HERDBEAT_SERVICE_ORIGIN。`;
    case "web_not_allowed":
      // App 不检查 Web origin，不会出现；留着让判别联合完整。
      return "这台服务器不允许从这里登录。";
    case "no_providers":
      return "这台服务器还没有配置登录方式。";
  }
}

async function chooseService(input: string): Promise<URL | ChoiceProblem> {
  const service = readServiceAddress(input);
  if (!service) return { ok: false, reason: "invalid_address" };
  const probe = await accountApi(service)
    .probe()
    .catch((): ServiceProblem => ({
      ok: false,
      reason: "unreachable",
    }));
  return probe.ok ? service : probe;
}

/** 填写并校验服务地址；通过后交给 onChoose。 */
export function ServiceForm({
  onChoose,
  onCancel,
}: {
  onChoose: (service: URL) => void;
  onCancel?: () => void;
}) {
  const [address, setAddress] = useState("");
  const [checking, setChecking] = useState(false);
  const [problem, setProblem] = useState<ChoiceProblem>();

  function submit() {
    if (checking) return;
    setChecking(true);
    setProblem(undefined);
    void chooseService(address).then((result) => {
      setChecking(false);
      if (result instanceof URL) onChoose(result);
      else setProblem(result);
    });
  }

  return (
    <View style={styles.form}>
      <Field
        label="服务地址"
        accessibilityLabel="服务地址"
        mono={false}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        returnKeyType="go"
        value={address}
        onChangeText={setAddress}
        onSubmitEditing={submit}
      />
      {problem && <FieldError testID="service-problem">{serviceProblemText(problem)}</FieldError>}
      <View style={styles.buttons}>
        {onCancel && (
          <Button variant="ghost" onPress={onCancel}>
            取消
          </Button>
        )}
        <Button disabled={!address.trim()} loading={checking} onPress={submit}>
          连接
        </Button>
      </View>
    </View>
  );
}

/** 登录页底部：当前服务器与切换入口。 */
export function ServiceSwitch({
  service,
  onChange,
}: {
  service: URL;
  onChange: (service: URL) => void;
}) {
  const colors = useThemeColors();
  const [editing, setEditing] = useState(false);
  const official = isOfficial(service);
  const fallback = official ? undefined : officialService;
  if (editing)
    return (
      <ServiceForm
        onChoose={(next) => {
          setEditing(false);
          onChange(next);
        }}
        onCancel={() => setEditing(false)}
      />
    );
  return (
    <View style={styles.row}>
      <Text style={[styles.server, { color: colors.text3 }]}>
        服务器 · {official ? "官方" : service.host}
      </Text>
      <Button size="small" variant="ghost" onPress={() => setEditing(true)}>
        {official ? "使用自建服务器" : "更换服务器"}
      </Button>
      {fallback && (
        <Button size="small" variant="ghost" onPress={() => onChange(fallback)}>
          切回官方
        </Button>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  form: { gap: 10 },
  buttons: { flexDirection: "row", justifyContent: "flex-end", gap: 8 },
  row: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
  },
  server: { fontSize: 13 },
});
