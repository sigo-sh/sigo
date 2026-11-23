// 观察点详情的两只 sheet（SIG-213，由详情屏持有，ADR-0233）：
// - View code：只读代码（行号、横滑），底部一行「改动只经 AI」+ Edit with AI；不给编辑框。
// - Update：确认把策略最新版本钉的这条观察点更新到库里最新——存成新版本，在跑的部署留在原版本、换版本仍走部署页。新修订让这条
//   策略校验不过时什么都没存，sheet 里列出全部问题；其它失败一句话、可重试。成功以新版本号结算，由详情屏给提示。
import { useState } from "react";
import { Text, useWindowDimensions, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import {
  useCustomObservation,
  useUpdateStrategyObservations,
  type CustomObservationListItem,
  type CustomObservationUse,
  type StrategyOwnerSession,
} from "@sigla/strategy";
import { readStrategyError } from "@sigla/strategy/shell";

import { useScreenDemand } from "../../../platform/navigation/screenDemandContext";
import {
  Button,
  Callout,
  Card,
  LoadingPanel,
  Row,
  Sheet,
  sheetBodyListMaxHeight,
  SheetHeader,
  SheetScrollView,
  StatePanel,
  type SubjectSheet,
} from "../../../ui";
import { CodeView } from "../DetailSections";

export interface UpdateObservationSubject {
  readonly observation: CustomObservationListItem;
  readonly use: CustomObservationUse;
}

export function ObservationCodeSheet({
  sheet,
  session,
  onEditWithAi,
}: {
  readonly sheet: SubjectSheet<CustomObservationListItem, void>;
  readonly session: StrategyOwnerSession;
  readonly onEditWithAi: () => void;
}) {
  return (
    <Sheet controller={sheet.controller} size="large" testID="observation-code-native-sheet">
      {sheet.subject !== null && (
        <CodeBody
          observation={sheet.subject}
          session={session}
          onEditWithAi={() => {
            sheet.controller.cancel();
            onEditWithAi();
          }}
        />
      )}
    </Sheet>
  );
}

function CodeBody({
  observation,
  session,
  onEditWithAi,
}: {
  readonly observation: CustomObservationListItem;
  readonly session: StrategyOwnerSession;
  readonly onEditWithAi: () => void;
}) {
  const { t, i18n } = useLingui();
  const demand = useScreenDemand();
  const detail = useCustomObservation(session, observation.id, demand, observation.revision);
  return (
    <View>
      <SheetHeader
        title={i18n._(
          msg({
            message: `${ph({ name: observation.name })} · v${ph({ revision: observation.revision })}`,
          }),
        )}
      />
      <SheetScrollView contentContainerClassName="gap-[12px] px-gutter pb-8 pt-[4px]">
        {detail.data !== undefined ? (
          <CodeView source={detail.data.code} testID="observation-code" />
        ) : detail.isError ? (
          <StatePanel
            testID="observation-code-error"
            tone="short"
            message={t`Couldn’t load the code.`}
            onRetry={() => void detail.refetch()}
          />
        ) : (
          <LoadingPanel />
        )}
        <Text className="text-center text-caption text-text-3">{t`Read only. Custom observations change through AI.`}</Text>
        <Button
          variant="secondary"
          size="large"
          full
          leftIcon="sparkles-outline"
          onPress={onEditWithAi}
          testID="observation-code-edit-with-ai"
        >
          {t`Edit with AI`}
        </Button>
      </SheetScrollView>
    </View>
  );
}

export function UpdateObservationSheet({
  sheet,
  session,
}: {
  readonly sheet: SubjectSheet<UpdateObservationSubject, number>;
  readonly session: StrategyOwnerSession;
}) {
  return (
    <Sheet controller={sheet.controller} testID="observation-update-native-sheet">
      {sheet.subject !== null && (
        <UpdateBody
          subject={sheet.subject}
          session={session}
          onSaved={(number) => sheet.controller.confirm(number)}
        />
      )}
    </Sheet>
  );
}

function UpdateBody({
  subject,
  session,
  onSaved,
}: {
  readonly subject: UpdateObservationSubject;
  readonly session: StrategyOwnerSession;
  readonly onSaved: (versionNumber: number) => void;
}) {
  const { t, i18n } = useLingui();
  const { height } = useWindowDimensions();
  const update = useUpdateStrategyObservations(session);
  const [failure, setFailure] = useState<{
    readonly message: string;
    readonly problems: readonly string[];
  } | null>(null);
  const { observation, use } = subject;
  const strategy = use.scriptName;
  const from = use.versionNumber;
  const to = use.versionNumber + 1;
  const save = () => {
    setFailure(null);
    void update.mutateAsync({ scriptId: use.scriptId, observationIds: [observation.id] }).then(
      (run) => onSaved(run.version.number),
      (error: unknown) => {
        const info = readStrategyError(error);
        const problems = [...info.definitionIssues, ...info.issues].map(
          (problem) => problem.message,
        );
        const message =
          info.code === "UP_TO_DATE"
            ? t`This strategy already uses the latest version.`
            : info.code === "INVALID_DEFINITION" ||
                info.code === "INVALID_SCRIPT" ||
                info.code === "UNKNOWN_MARKET"
              ? t`Nothing was saved. The new version doesn’t work with this strategy.`
              : t`Couldn’t save. Please try again.`;
        setFailure({ message, problems });
      },
    );
  };
  return (
    <View>
      <SheetHeader title={i18n._(msg({ message: `Update ${ph({ name: observation.name })}?` }))} />
      <SheetScrollView
        style={{ maxHeight: sheetBodyListMaxHeight(height) }}
        contentContainerClassName="gap-[14px] px-gutter pb-8 pt-[8px]"
      >
        <Text className="text-body text-muted-foreground">
          {i18n._(
            msg({
              message: `Saves ${ph({ strategy })} as a new version. Running deployments stay on v${ph({ from })} until you switch them.`,
            }),
          )}
        </Text>
        <Card pad="none" className="px-[14px] py-[4px]">
          <Row label={strategy} value={`v${from} → v${to}`} />
          <Row
            label={observation.name}
            value={`v${use.revision} → v${observation.revision}`}
            divider
          />
        </Card>
        {failure === null ? (
          <Text className="text-caption text-text-3">
            {i18n._(
              msg({ message: `Backtest v${ph({ to })} before you switch a deployment to it.` }),
            )}
          </Text>
        ) : (
          <Callout tone="short" alert testID="observation-update-failure">
            {[failure.message, ...failure.problems.map((problem) => `• ${problem}`)].join("\n")}
          </Callout>
        )}
        <Button
          variant="primary"
          size="large"
          full
          loading={update.isPending}
          onPress={save}
          testID="observation-update-confirm"
        >
          {i18n._(msg({ message: `Save as v${ph({ to })}` }))}
        </Button>
      </SheetScrollView>
    </View>
  );
}
