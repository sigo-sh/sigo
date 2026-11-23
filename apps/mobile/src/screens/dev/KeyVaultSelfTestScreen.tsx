// 密钥金库 dev-only 自检页（SIGLA-1479，替代 spike 的 KeyVaultSpikeScreen）：无入口，深链 `sigla-testnet://dev/key-vault` 打开。
// Release 包只渲染一行说明——原生侧的测试向量注入口（debugStageSecretInput）在 Release 里本就不存在。
// 文案是开发者工具，不走 i18n。
import { useState } from "react";
import { ScrollView, Text, View } from "react-native";

import { useThemeColors } from "../../platform/theme/useThemeColors";
import { Button, Header } from "../../ui";
import type { ConfirmationFlow, SelfTestCheck } from "./keyVaultSelfTest";

// 自检套件连同测试向量（含公开测试私钥的 viem-vectors.json）只进 Debug 包：Release 构建期 `__DEV__` 内联为 false，
// metro 常量折叠先剪掉这条 import() 再收集依赖，JSON 不进 Release bundle。别改回静态 import。
const loadSelfTest = __DEV__ ? () => import("./keyVaultSelfTest") : undefined;

type SelfTestModule = Awaited<ReturnType<NonNullable<typeof loadSelfTest>>>;

// Sigla 用户登录自检（SIGLA-1630 / SIGLA-1702）：同一条 `__DEV__` 剪枝口径，iOS / Android 都开放。
const loadUserLogin = __DEV__
  ? () =>
      Promise.all([
        import("./userLoginSelfTest"),
        import("./preauthorizedLoginSelfTest"),
        import("./userLoginSelfTestDeps"),
      ]).then(([suite, preauthorized, deps]) => ({
        ...suite,
        ...preauthorized,
        deps: deps.userLoginSelfTestDeps(),
        preauthorizedDeps: deps.preauthorizedLoginSelfTestDeps(),
      }))
  : undefined;

type UserLoginModule = Awaited<ReturnType<NonNullable<typeof loadUserLogin>>>;

/** 原生确认面逐流程验证（SIGLA-1502）：每个按钮签一批，确认面亮起后人工 / agent-device 点确认或取消。 */
const CONFIRMATION_FLOWS: readonly ConfirmationFlow[] = [
  "enableTrading",
  "cctpDeposit",
  "withdraw",
  "coreTransfer",
  "externalAgent",
  "computerWithdraw",
  "signIn",
  "policyReject",
];

type RunState =
  { status: "idle" } | { status: "running" } | { status: "done"; checks: SelfTestCheck[] };

function CheckRow({ check }: { check: SelfTestCheck }) {
  const colors = useThemeColors();
  return (
    <View testID={`selftest-${check.id}`} className="gap-1 py-2">
      <Text
        style={{ color: check.pass ? colors.long : colors.short }}
        className="font-mono text-body"
      >
        {check.pass ? "PASS" : "FAIL"} · {check.id}
      </Text>
      <Text style={{ color: colors.mutedForeground }} className="font-mono text-caption" selectable>
        {check.detail}
      </Text>
    </View>
  );
}

export function KeyVaultSelfTestScreen() {
  const colors = useThemeColors();
  const [state, setState] = useState<RunState>({ status: "idle" });

  const settle = (pending: Promise<SelfTestCheck[]>) => {
    setState({ status: "running" });
    void pending.then(
      (checks) => setState({ status: "done", checks }),
      (error: unknown) =>
        setState({
          status: "done",
          checks: [{ id: "crash", pass: false, detail: String(error) }],
        }),
    );
  };

  const run = (suite: (selfTest: SelfTestModule) => Promise<SelfTestCheck[]>) => {
    if (loadSelfTest) settle(loadSelfTest().then(suite));
  };

  const runUserLogin = (suite: (userLogin: UserLoginModule) => Promise<SelfTestCheck[]>) => {
    if (loadUserLogin) settle(loadUserLogin().then(suite));
  };

  if (!loadSelfTest) {
    return (
      <View className="flex-1 p-gutter" style={{ backgroundColor: colors.background }}>
        <Text style={{ color: colors.mutedForeground }}>
          Key vault self-test is only available in debug builds.
        </Text>
      </View>
    );
  }

  const checks = state.status === "done" ? state.checks : [];
  const allPass = checks.length > 0 && checks.every((check) => check.pass);
  return (
    <View className="flex-1" style={{ backgroundColor: colors.background }}>
      <Header title="Key vault self-test" />
      <ScrollView contentContainerClassName="gap-3 p-gutter">
        <View className="flex-row gap-2">
          <Button
            variant="primary"
            size="regular"
            disabled={state.status === "running"}
            onPress={() => run((selfTest) => selfTest.runKeyVaultSelfTest())}
          >
            Run self-test
          </Button>
          <Button
            variant="secondary"
            size="regular"
            disabled={state.status === "running"}
            onPress={() => run((selfTest) => selfTest.runDeviceGateProbe())}
          >
            Probe device gate
          </Button>
        </View>
        <View className="flex-row gap-2">
          <Button
            variant="secondary"
            size="regular"
            disabled={state.status === "running"}
            onPress={() => run((selfTest) => selfTest.createProbeEntries())}
          >
            Keep probe entries
          </Button>
          <Button
            variant="secondary"
            size="regular"
            disabled={state.status === "running"}
            onPress={() => run((selfTest) => selfTest.listVaultEntries())}
          >
            List entries
          </Button>
        </View>
        <View className="flex-row flex-wrap gap-2">
          {CONFIRMATION_FLOWS.map((flow) => (
            <Button
              key={flow}
              testID={`selftest-flow-${flow}`}
              variant="secondary"
              size="regular"
              disabled={state.status === "running"}
              onPress={() => run((selfTest) => selfTest.runConfirmationFlow(flow))}
            >
              {flow}
            </Button>
          ))}
        </View>
        {loadUserLogin && (
          <View className="flex-row flex-wrap gap-2">
            <Button
              testID="selftest-user-login"
              variant="secondary"
              size="regular"
              disabled={state.status === "running"}
              onPress={() =>
                runUserLogin((userLogin) => userLogin.runUserLoginSelfTest(userLogin.deps))
              }
            >
              userLogin
            </Button>
            <Button
              testID="selftest-user-login-paired-batch"
              variant="secondary"
              size="regular"
              disabled={state.status === "running"}
              onPress={() =>
                runUserLogin((userLogin) =>
                  userLogin.runUserLoginSelfTest(userLogin.deps, "pairedBatch"),
                )
              }
            >
              pairedLoginBatch
            </Button>
            <Button
              testID="selftest-user-login-rejections"
              variant="secondary"
              size="regular"
              disabled={state.status === "running"}
              onPress={() =>
                runUserLogin((userLogin) => userLogin.runUserLoginRejections(userLogin.deps))
              }
            >
              userLoginRejections
            </Button>
            <Button
              testID="selftest-preauth-login"
              variant="secondary"
              size="regular"
              disabled={state.status === "running"}
              onPress={() =>
                runUserLogin((userLogin) =>
                  userLogin.runPreauthorizedLoginSelfTest(userLogin.preauthorizedDeps),
                )
              }
            >
              preauthLogin
            </Button>
            <Button
              testID="selftest-preauth-rejections"
              variant="secondary"
              size="regular"
              disabled={state.status === "running"}
              onPress={() =>
                runUserLogin((userLogin) =>
                  userLogin.runPreauthorizationRejections(userLogin.preauthorizedDeps),
                )
              }
            >
              preauthRejections
            </Button>
          </View>
        )}
        <Text
          testID="selftest-summary"
          style={{ color: allPass ? colors.long : colors.mutedForeground }}
          className="font-mono text-body"
        >
          {state.status === "idle" && "idle"}
          {state.status === "running" && "running…"}
          {state.status === "done" &&
            `${allPass ? "ALL PASS" : "HAS FAILURES"} (${checks.filter((check) => check.pass).length}/${checks.length})`}
        </Text>
        {/* react-doctor-disable-next-line react-doctor/rn-no-scrollview-mapped-list -- dev 自检页，检查项固定十来条，不虚拟化 */}
        {checks.map((check) => (
          <CheckRow key={check.id} check={check} />
        ))}
      </ScrollView>
    </View>
  );
}
