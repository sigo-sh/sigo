import { readServiceAddress } from "@sigo/relay/contract";
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";

import { Button, Field, FieldError } from "../ui/index.ts";
import { accountApi } from "./account-api.ts";
import { isOfficial, officialService } from "./service-choice.ts";
import type { ServiceProblem } from "./use-account.ts";

// IOSStateEmpty 画板底部的「服务器 · 官方」：点开填自建服务地址，读 `/.well-known/sigo` 校验通过才切换；
// 不通过时留在原服务并说明原因。

type ChoiceProblem = ServiceProblem | { ok: false; reason: "invalid_address" };

/** 填错服务地址或服务配错时给用户看的原因。 */
export function serviceProblemText(problem: ChoiceProblem): string {
  switch (problem.reason) {
    case "invalid_address":
      return "Service address must start with https:// and have no path.";
    case "unreachable":
      return "Could not reach this address. Check the URL and your network.";
    case "not_sigo":
      return "This address is not a Sigo service.";
    case "unsupported_version":
      return "This server is newer than the app. Update the app and try again.";
    case "origin_mismatch":
      return `This server declares ${new URL(problem.declared).host}, which does not match the address entered. Check its SIGO_SERVICE_ORIGIN.`;
    case "web_not_allowed":
      // Mobile does not enforce web origins; kept for exhaustive union handling.
      return "This server does not allow signing in from here.";
    case "no_providers":
      return "This server has no sign-in methods configured.";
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
        label="Service address"
        accessibilityLabel="Service address"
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
            Cancel
          </Button>
        )}
        <Button disabled={!address.trim()} loading={checking} onPress={submit}>
          Connect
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
      <Text className="text-label text-fg-subtle">
        Server · {official ? "official" : service.host}
      </Text>
      <Button size="small" variant="ghost" onPress={() => setEditing(true)}>
        {official ? "Use self-hosted server" : "Change server"}
      </Button>
      {fallback && (
        <Button size="small" variant="ghost" onPress={() => onChange(fallback)}>
          Switch back to official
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
});
