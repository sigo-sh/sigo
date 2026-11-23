// 官方模板（SIGLA-1660 / SIGLA-1685；SIGLA-1955 独立页，钉稿 `mobile-bot-templates` + `mobile-bot-templates-sheet-detail`
// @1793001613-4a8f）——overlay `/bot-templates`，Bot 列表「+」菜单 Browse templates 进入。
// 列表 = 一张卡里的紧凑行（头像 44 + 名字 / 频率 / 一行摘要 + chevron）；点行开详情 sheet（头像 72 + Schedule / Usage，
// Usage = N × K 相乘）。未连可用模型时不常驻 Callout，详情主按钮换成「Connect a model」，连完回到详情。
import { Pressable, ScrollView, Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";

import { useBotAccess, useStartTemplate, type BotTemplate } from "@sigla/bot";
import { BOT_TEMPLATES, templatesUsable } from "@sigla/bot/shell";
import {
  deviceTimeZone,
  TEMPLATE_INSTANTIATION_CLIENT,
  TEMPLATE_ROUTINE_TRIGGERS,
} from "@sigla/routines/shell";

import { useScreenDemand } from "../../../platform/navigation/screenDemandContext";
import { useThemeColors } from "../../../platform/theme/useThemeColors";
import {
  Button,
  Card,
  FieldError,
  Header,
  Icon,
  Screen,
  SettingsRow,
  Sheet,
  SheetHeader,
  useSheetWith,
} from "../../../ui";
import { BotAvatar } from "../BotAvatar";
import { isAvailableTemplate, TEMPLATE_COPY, type AvailableTemplateKey } from "../templateCopy";
import { useTriggerSummary } from "../triggerCopy";
import { useBotOwnerSession } from "../useBotOwnerSession";
import { useTemplateCopy } from "../useTemplateCopy";
import { useDailyUsageLabel, useRoutineFailureMessage } from "./routineCopy";

function useScheduleLabel() {
  const triggerSummary = useTriggerSummary();
  return (template: BotTemplate) => {
    // 预置 Routine 的触发器归 routines，按模板 key 取
    const trigger = TEMPLATE_ROUTINE_TRIGGERS[template.key];
    return trigger.type === "schedule"
      ? triggerSummary({ ...trigger, tz: deviceTimeZone() })
      : triggerSummary(trigger);
  };
}

export function BotTemplatesScreen() {
  const { t } = useLingui();
  const router = useRouter();
  const session = useBotOwnerSession();
  const access = useBotAccess(session, useScreenDemand());
  const usable = templatesUsable(access);
  const instantiate = useStartTemplate(session, useTemplateCopy(), TEMPLATE_INSTANTIATION_CLIENT);
  const failureMessage = useRoutineFailureMessage();
  const detail = useSheetWith<AvailableTemplateKey, "add">();
  const canAdd = usable === true && session != null && !instantiate.isPending;
  // 建好直接进它的对话：替换掉模板页，返回落回 Bot 列表
  const add = (key: AvailableTemplateKey) =>
    instantiate.start(key, (botId) =>
      router.replace({ pathname: "/bot-chat", params: { bot: botId } }),
    );
  const openDetail = (key: AvailableTemplateKey) =>
    void detail.present(key).then((outcome) => {
      // 详情里的 Add 在原生关闭完成后才开跑（关闭中不叠导航）
      if (outcome.status === "confirmed") add(key);
    });
  const availableTemplates = BOT_TEMPLATES.flatMap((template) =>
    isAvailableTemplate(template.key) ? [{ template, key: template.key }] : [],
  );

  return (
    <Screen surface="grouped" underHeader testID="bot-templates-screen">
      <Header title={t`Templates`} border={false} />
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="gap-[7px] px-gutter pb-10 pt-2"
      >
        <Card pad="none" className="overflow-hidden">
          {availableTemplates.map(({ template, key }, index) => (
            <TemplateRow
              key={key}
              templateKey={key}
              template={template}
              last={index === availableTemplates.length - 1}
              onOpen={() => openDetail(key)}
            />
          ))}
        </Card>
        {instantiate.failure !== null && (
          <FieldError>{failureMessage(instantiate.failure)}</FieldError>
        )}
        <Text className="px-gutter text-caption text-text-3">
          {t`Each template comes with a routine you can change or turn off any time.`}
        </Text>
      </ScrollView>
      <Sheet controller={detail.controller} testID="bot-template-detail">
        {detail.subject !== null && (
          <TemplateDetail
            templateKey={detail.subject}
            canAdd={canAdd}
            needsModel={usable === false}
            pending={instantiate.isPending}
            onAdd={() => detail.controller.confirm("add")}
            onConnectModel={() =>
              router.push({ pathname: "/bot-models", params: { from: "templates" } })
            }
          />
        )}
      </Sheet>
    </Screen>
  );
}

function templateOf(key: AvailableTemplateKey): BotTemplate {
  // 目录由 `BOT_TEMPLATES` 与 `AVAILABLE_TEMPLATES` 同源保证：上架的 key 必在目录里
  const found = BOT_TEMPLATES.find((item) => item.key === key);
  if (found === undefined) throw new Error(`unknown template ${key}`);
  return found;
}

function TemplateRow({
  templateKey: key,
  template,
  last,
  onOpen,
}: {
  templateKey: AvailableTemplateKey;
  template: BotTemplate;
  last: boolean;
  onOpen: () => void;
}) {
  const { i18n } = useLingui();
  const colors = useThemeColors();
  const schedule = useScheduleLabel()(template);
  const copy = TEMPLATE_COPY[key];

  return (
    <Pressable
      testID={`bot-template-${key}`}
      accessibilityRole="button"
      accessibilityLabel={i18n._(copy.name)}
      onPress={onOpen}
      className={
        last
          ? "flex-row items-center gap-[12px] px-[14px] py-[12px]"
          : "flex-row items-center gap-[12px] border-b border-hair px-[14px] py-[12px]"
      }
    >
      <BotAvatar avatar={template.avatar} size={44} />
      <View className="min-w-0 flex-1 gap-[1px]">
        <Text numberOfLines={1} className="text-title font-semibold text-foreground">
          {i18n._(copy.name)}
        </Text>
        <Text
          testID={`bot-template-${key}-schedule`}
          numberOfLines={1}
          className="text-label text-muted-foreground"
        >
          {schedule}
        </Text>
        <Text numberOfLines={1} className="text-label text-text-3">
          {i18n._(copy.blurb)}
        </Text>
      </View>
      <Icon name="chevron-forward" size={17} color={colors.text3} />
    </Pressable>
  );
}

/** 详情 sheet（钉稿 `mobile-bot-templates-sheet-detail`）：大头像 + Official + 说明；Schedule / Usage；Add 或连模型。 */
function TemplateDetail({
  templateKey: key,
  canAdd,
  needsModel,
  pending,
  onAdd,
  onConnectModel,
}: {
  templateKey: AvailableTemplateKey;
  canAdd: boolean;
  needsModel: boolean;
  pending: boolean;
  onAdd: () => void;
  onConnectModel: () => void;
}) {
  const { t, i18n } = useLingui();
  const template = templateOf(key);
  const schedule = useScheduleLabel()(template);
  const usage = useDailyUsageLabel()(template.costEstimate);
  const copy = TEMPLATE_COPY[key];
  return (
    <View testID="bot-template-detail-body" className="gap-[20px] px-gutter pb-8">
      <SheetHeader title="" />
      <View className="items-center gap-[6px]">
        <BotAvatar avatar={template.avatar} size={72} />
        <Text className="mt-[6px] text-headline font-bold text-foreground">
          {i18n._(copy.name)}
        </Text>
        <Text className="text-label text-text-3">{t`Official template`}</Text>
        <Text className="mt-[6px] text-center text-body text-muted-foreground">
          {i18n._(copy.summary)}
        </Text>
      </View>
      <View className="gap-[7px]">
        <Card pad="none" className="overflow-hidden">
          <SettingsRow label={t`Schedule`} value={schedule} last={false} />
          <SettingsRow label={t`Usage`} value={usage} />
        </Card>
        <Text className="px-gutter text-caption text-text-3">
          {t`The routine is yours to change or turn off. Later template updates won’t overwrite it.`}
        </Text>
      </View>
      {needsModel ? (
        <View className="gap-2">
          <Button testID="bot-template-detail-connect" size="large" full onPress={onConnectModel}>
            {t`Connect a model`}
          </Button>
          <Text className="text-center text-caption text-text-3">
            {t`Bots need a working model. You’ll come back here after.`}
          </Text>
        </View>
      ) : (
        <Button
          testID="bot-template-detail-add"
          size="large"
          full
          disabled={!canAdd}
          loading={pending}
          onPress={onAdd}
        >
          {t`Add bot`}
        </Button>
      )}
    </View>
  );
}
