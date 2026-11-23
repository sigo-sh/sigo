// 新建账户页（SIGLA-1546 / ADR-0182 决策 3，稿 `accounts.jsx` 的 `CreateAccountPage`）：在已有助记词下派生一个新账户。
// - 名字预填「Account N」可改：N 按默认命名规则取「将要派生的索引 + 1」，与命令缺省命名同一份规则（`derivedAccountDraftOf` +
//   `derivedAccountNameOf`）；用户没动过名字时，换归属助记词预填跟着变。清空名字不能提交（稿）。
// - 有多粒助记词才显示「Recovery phrase」归属选择（默认活跃账户所在的那粒，否则最早建的那粒）；只有一粒时不出这一步。
// - 选中的助记词已满 10 个账户（含隐藏）/ 全机已满 50 个 ⇒ 明确说明并禁用 Create。
// - 提交经账户切换命令（`deriveLocalAccount`，唯一编排点）：派生取该助记词当前最大索引 + 1，入列并成为活跃账户 ⇒ 回到账户切换页（稿 `app.jsx`：建完回 switcher，新账户已在列表里、打着勾）。
//   闸在账户 sheet 的「Add account」上已过（含停 Chase 的确认）；本页停留期间的状态变化由命令自身的闸兜住，拒绝走统一提示。
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { Plural, useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";

import {
  AccountSwitchError,
  classifyWalletError,
  derivedAccountNameOf,
  SAVED_ACCOUNT_RULES,
} from "@sigla/account/shell";
import type { Address } from "@sigla/shared-kernel";
import type { SeedWallet } from "@sigla/wallet";
import { derivedAccountDraftOf, localWalletViewOf } from "@sigla/wallet/shell";

import { accountSwitcher } from "../../../../platform/auth/accountSwitch";
import { useSavedAccounts } from "../../../../platform/auth/useActiveSavedAccount";
import { useLocalWallets } from "../../../../platform/key-vault/localWallets";
import { useThemeColors } from "../../../../platform/theme/useThemeColors";
import {
  accountCreationSignInAvailable,
  discardAccountCreationSignIn,
  signInAfterAccountCreation,
} from "../../../../platform/users/signInAfterAccountCreation";
import {
  BottomActionBar,
  Button,
  Field,
  FieldError,
  FormScrollView,
  Header,
  Icon,
  RAD,
  Screen,
  useSheet,
} from "../../../../ui";
import { useReportAccountSwitchRejection } from "../../../portfolio/useReportAccountSwitchRejection";
import { useRecoveryPhraseName } from "../../../wallet/recoveryPhraseName";
import { RecoveryPhrasePickerSheet } from "./RecoveryPhrasePickerSheet";

type Problem = "phraseFull" | "limitReached" | "failed";

export function NewAccountScreen() {
  const { i18n, t } = useLingui();
  const phraseName = useRecoveryPhraseName();
  const router = useRouter();
  const colors = useThemeColors();
  const reportGateRejection = useReportAccountSwitchRejection();
  const { accounts, activeAddress } = useSavedAccounts();
  const phrases = (useLocalWallets() ?? [])
    .filter((wallet): wallet is SeedWallet => wallet.kind === "seed")
    .sort((a, b) => a.createdAt - b.createdAt);
  const [picked, setPicked] = useState<Address | undefined>(undefined);
  // `null` = 用户还没动过名字 ⇒ 显示随归属助记词变化的默认名。
  const [draft, setDraft] = useState<string | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [creating, setCreating] = useState(false);
  const phraseSheet = useSheet<Address>();

  const active = accounts.find((account) => account.address === activeAddress);
  const activeVault =
    active?.source.kind === "localSeed" ? active.source.vaultId.toLowerCase() : undefined;
  const phrase =
    phrases.find((candidate) => candidate.vaultId === picked) ??
    phrases.find((candidate) => candidate.vaultId === activeVault) ??
    phrases[0];
  const derivation = derivedAccountDraftOf(phrase);
  const phraseView = phrase && localWalletViewOf(phrase);
  const derivedName = derivedAccountNameOf(derivation.nextIndex);
  const name = draft ?? derivedName ?? "";
  const phraseFull = derivation.full;
  const { limit, nicknameMaxLength } = SAVED_ACCOUNT_RULES;
  const atLimit = accounts.length >= limit;
  const phraseLimit = derivation.limit;

  const pickPhrase = async () => {
    if (phrase === undefined) return;
    const outcome = await phraseSheet.present();
    if (outcome.status !== "confirmed") return;
    setPicked(outcome.value);
    setProblem(null);
  };

  const create = () => {
    if (creating || phrase === undefined || name.trim() === "") return;
    setCreating(true);
    setProblem(null);
    const withSignIn = accountCreationSignInAvailable();
    // 预授权交给后台登录后由它收尾；没交出去（被拒 / 满额 / 抛错）就在这里放弃，不留认证过的 context
    let handedOff = false;
    accountSwitcher
      // 建号即登录（ADR-0362）：派生那一次原生确认同时签发登录预授权；能力未开放时不亮新确认面，退回普通派生
      .deriveLocalAccount({ vaultId: phrase.vaultId, nickname: name, withSignIn })
      .then(async (result) => {
        if (result.outcome === "added") {
          // 登录在后台跑，不挡导航；结局只体现在会话状态上（Chats 门兜底）
          if (result.signInAuthorized) {
            handedOff = true;
            await signInAfterAccountCreation(result.address, "granted");
          }
          router.dismissAll();
        } else if (result.outcome === "limitReached") setProblem("limitReached");
        else if (result.reason === "accountLimitReached") setProblem("phraseFull");
        else setProblem("failed");
      })
      .catch((error: unknown) => {
        // 用户在系统认证面上取消：什么都没变，不打扰。
        if (classifyWalletError(error) === "userRejected") return;
        // 前置闸拒绝走切换命令的统一报错；其余是金库失败（派生读 seed），留在屏内说明，可重试。
        if (error instanceof AccountSwitchError) reportGateRejection(error);
        else setProblem("failed");
      })
      .finally(() => {
        if (withSignIn && !handedOff) void discardAccountCreationSignIn();
        setCreating(false);
      });
  };

  const shownProblem: Problem | null = phraseFull
    ? "phraseFull"
    : atLimit
      ? "limitReached"
      : problem;
  const problemText: Record<Problem, string> = {
    phraseFull: i18n._(
      msg({
        message: `This recovery phrase already has ${ph({ phraseLimit })} accounts, including hidden ones. Create a new recovery phrase to add more.`,
        comment:
          "New account screen: the chosen recovery phrase reached its derived-account limit.",
      }),
    ),
    limitReached: i18n._(
      msg({
        message: `You can save up to ${ph({ limit })} accounts on this device. Remove one to add another.`,
        comment: "New account screen: the saved-account list on this device is full.",
      }),
    ),
    failed: t`Couldn’t add an account. Try again.`,
  };

  return (
    <Screen surface="grouped" underHeader>
      <Header title={t`New account`} border={false} />
      <FormScrollView
        contentInsetAdjustmentBehavior="automatic"
        className="flex-1"
        contentContainerClassName="gap-5 px-gutter pb-6 pt-1"
      >
        <Field
          testID="new-account-name"
          label={t`Name`}
          value={name}
          onChangeText={(text) => {
            setDraft(text);
            setProblem(null);
          }}
          onClear={() => setDraft("")}
          clearTestID="new-account-name-clear"
          maxLength={nicknameMaxLength}
          mono={false}
          size="auth"
          returnKeyType="done"
          onSubmitEditing={create}
        />
        {phrase !== undefined && phrases.length > 1 && (
          <View>
            <Text className="mb-2 text-label font-medium text-text-3">{t`Recovery phrase`}</Text>
            <Pressable
              testID="new-account-phrase"
              accessibilityRole="button"
              accessibilityLabel={t`Recovery phrase`}
              accessibilityValue={{
                text: phraseName({ name: phrase.name, defaultNumber: phraseView?.defaultNumber }),
              }}
              onPress={() => void pickPhrase()}
              style={{ height: 48, borderRadius: RAD.xl }}
              className="flex-row items-center gap-2 bg-fill-2 pl-4 pr-3.5"
            >
              <Text numberOfLines={1} className="flex-1 text-title font-semibold text-foreground">
                {phraseName({ name: phrase.name, defaultNumber: phraseView?.defaultNumber })}
              </Text>
              <Text className="font-normal text-body text-text-3">
                <Plural value={phrase.accounts.length} one="# account" other="# accounts" />
              </Text>
              <Icon name="chevron-forward" size={16} color={colors.text3} />
            </Pressable>
            <Text className="font-normal px-1 pt-2 text-label leading-[18px] text-text-3">
              {t`The new account is derived from this phrase and shares its backup.`}
            </Text>
          </View>
        )}
        {shownProblem !== null && (
          <FieldError testID={`new-account-${shownProblem}`} size="lg">
            {problemText[shownProblem]}
          </FieldError>
        )}
      </FormScrollView>
      <BottomActionBar variant="stack">
        <Button
          loading={creating}
          testID="new-account-create"
          size="large"
          full
          disabled={phrase === undefined || name.trim() === "" || phraseFull || atLimit}
          onPress={create}
        >
          {t`Create`}
        </Button>
      </BottomActionBar>
      <RecoveryPhrasePickerSheet
        controller={phraseSheet}
        phrases={phrases}
        selected={phrase?.vaultId}
      />
    </Screen>
  );
}
