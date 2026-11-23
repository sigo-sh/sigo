// 官方 skill 目录（SIGLA-2495 ← web SIGLA-2494，ADR-0307 §10）——push 屏 `/bot-skill-official`，库页「Browse official skills」进入：在架官方 skill 的本地化标题 +
// 一句话说明，按钮 Add / Added / Name in use（因重名未添加，附「Rename yours」跳到撞名那条的编辑器）。
import { ScrollView } from "react-native";
import { useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";

import {
  useAddOfficialSkill,
  useBotOfficialCatalog,
  type OfficialCatalogItem,
} from "@sigla/skills";
import { BotSkillError } from "@sigla/skills/shell";

import { notify } from "../../../platform/feedback/feedback";
import { useScreenDemand } from "../../../platform/navigation/screenDemandContext";
import type { UserSessionMetadata } from "../../../platform/users/userSessionAccess";
import {
  Button,
  Header,
  LoadingPanel,
  Screen,
  SettingsGroup,
  SettingsRow,
  StatePanel,
} from "../../../ui";
import { officialSkillCopyOf } from "../officialSkillCopy";
import { useBotOwnerSession } from "../useBotOwnerSession";
import { skillFailureText } from "./skillCopy";

export function OfficialCatalogScreen() {
  const { t } = useLingui();
  const session = useBotOwnerSession();
  const demand = useScreenDemand();
  const catalog = useBotOfficialCatalog(session, demand);
  return (
    <Screen surface="grouped" underHeader testID="bot-official-catalog-screen">
      <Header title={t`Official skills`} border={false} />
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="gap-[24px] px-gutter pb-10 pt-[12px]"
      >
        {catalog.data === undefined ? (
          catalog.isError ? (
            <StatePanel
              testID="bot-official-catalog-error"
              message={t`Couldn’t load the official skills.`}
              onRetry={() => void catalog.refetch()}
            />
          ) : (
            <LoadingPanel testID="bot-official-catalog-loading" />
          )
        ) : (
          <SettingsGroup
            footer={t`Methods written by Sigla. They stay up to date, and you can copy one to your skills to change it.`}
          >
            {catalog.data.map((item, index) => (
              <CatalogRow
                key={item.key}
                session={session}
                item={item}
                last={index === (catalog.data?.length ?? 0) - 1}
              />
            ))}
          </SettingsGroup>
        )}
      </ScrollView>
    </Screen>
  );
}

function CatalogRow({
  session,
  item,
  last,
}: {
  readonly session: UserSessionMetadata | null | undefined;
  readonly item: OfficialCatalogItem;
  readonly last: boolean;
}) {
  const { t, i18n } = useLingui();
  const router = useRouter();
  const add = useAddOfficialSkill(session);
  const copy = officialSkillCopyOf(item.key);
  const { status } = item;
  const summary = copy === null ? undefined : i18n._(copy.summary);
  const sub =
    status.kind === "name_in_use"
      ? [summary, t`Not added: one of your skills already uses this name.`]
          .filter((part) => part !== undefined)
          .join("\n")
      : summary;
  return (
    <SettingsRow
      testID={`bot-official-catalog-${item.key}`}
      label={copy === null ? item.key : i18n._(copy.title)}
      {...(sub === undefined ? {} : { sub })}
      last={last}
      control={
        status.kind === "added" ? (
          <Button
            size="small"
            variant="ghost"
            disabled
            testID={`bot-official-catalog-added-${item.key}`}
          >
            {t`Added`}
          </Button>
        ) : status.kind === "name_in_use" ? (
          <Button
            size="small"
            variant="secondary"
            testID={`bot-official-catalog-rename-${item.key}`}
            onPress={() =>
              router.push({ pathname: "/bot-skill-edit", params: { skill: status.skillId } })
            }
          >
            {t`Rename yours`}
          </Button>
        ) : (
          <Button
            size="small"
            variant="secondary"
            loading={add.isPending && add.variables === item.key}
            testID={`bot-official-catalog-add-${item.key}`}
            onPress={() =>
              add.mutate(item.key, {
                onError: (error) =>
                  notify(
                    skillFailureText(i18n, error instanceof BotSkillError ? error : null),
                    "error",
                  ),
              })
            }
          >
            {t`Add`}
          </Button>
        )
      }
    />
  );
}
