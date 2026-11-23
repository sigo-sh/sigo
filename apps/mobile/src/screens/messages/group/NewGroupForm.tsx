// 「新建群」（SIGLA-2289 曳光弹；私密群 SIGLA-2307）：「新建私信」sheet 里的第二步，问群名 + 可见性，
// 私密群可要求审批。公开群直接加入，私密群只能经邀请链接进。照稿还原归 SIGLA-2318。
import { useState } from "react";
import { Text, useWindowDimensions, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import { useCreateGroup } from "@sigla/social";
import { normalizeGroupName } from "@sigla/social/shell";

import {
  Button,
  Field,
  FieldError,
  PillTabs,
  SettingsRow,
  sheetBodyListMaxHeight,
  SheetHeader,
  SheetScrollView,
  Toggle,
} from "../../../ui";

export function NewGroupForm({ onCreated }: { readonly onCreated: (groupId: string) => void }) {
  const { t } = useLingui();
  const { height } = useWindowDimensions();
  const [name, setName] = useState("");
  const [visibility, setVisibility] = useState<"public" | "private">("public");
  const [approvalRequired, setApprovalRequired] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const creation = useCreateGroup();
  const valid = normalizeGroupName(name) !== null;

  const submit = async () => {
    const result = await creation.create(name, { visibility, approvalRequired });
    if ("groupId" in result) {
      onCreated(result.groupId);
      return;
    }
    setError(
      result.error === "USERNAME_REQUIRED"
        ? t`Set a username before creating a group.`
        : result.error === "INVALID_GROUP_NAME"
          ? t`Use 1–40 visible characters.`
          : result.error === "PROTECTED_GROUP_NAME"
            ? t`This name isn’t available.`
            : t`Couldn’t create the group. Try again.`,
    );
  };

  return (
    <>
      <SheetHeader title={t`New group`} />
      <SheetScrollView
        style={{ maxHeight: sheetBodyListMaxHeight(height) }}
        contentContainerClassName="gap-3 px-gutter pb-[24px]"
      >
        <Text className="text-caption text-muted-foreground">
          {visibility === "public"
            ? t`Anyone with the link can read and join a public group.`
            : t`Only people with an invite link can join a private group.`}
        </Text>
        <PillTabs<"public" | "private">
          testID="new-group-visibility"
          value={visibility}
          onChange={(next) => {
            setVisibility(next);
            if (next === "public") setApprovalRequired(false);
          }}
          options={[
            { value: "public", label: t`Public` },
            { value: "private", label: t`Private` },
          ]}
        />
        <Field
          testID="new-group-name"
          label={t`Group name`}
          mono={false}
          value={name}
          onChangeText={(text) => {
            setName(text);
            setError(null);
          }}
        />
        {visibility === "private" && (
          <View className="rounded-card bg-fill-2 px-[14px]">
            <SettingsRow
              testID="new-group-approval"
              label={t`Require approval`}
              last
              control={
                <Toggle
                  on={approvalRequired}
                  onChange={setApprovalRequired}
                  accessibilityLabel={t`Require approval`}
                  testID="new-group-approval-toggle"
                />
              }
            />
          </View>
        )}
        {error !== null && <FieldError>{error}</FieldError>}
        <View>
          <Button
            testID="new-group-create"
            disabled={!valid}
            loading={creation.pending}
            onPress={() => void submit()}
          >
            {t`Create group`}
          </Button>
        </View>
      </SheetScrollView>
    </>
  );
}
