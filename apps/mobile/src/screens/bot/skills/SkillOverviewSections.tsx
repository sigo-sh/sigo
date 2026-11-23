// Skill 详情 Overview 的只读分组（SIGLA-2495）：需要的连接（品牌名与编辑器同一份可选项）。
import { useLingui } from "@lingui/react/macro";

import type { SkillDetail } from "@sigla/skills";

import { useScreenDemand } from "../../../platform/navigation/screenDemandContext";
import type { UserSessionMetadata } from "../../../platform/users/userSessionAccess";
import { SettingsGroup, SettingsRow } from "../../../ui";
import { useSkillConnectorOptions } from "./useSkillConnectorOptions";

export function SkillRequiredConnectionsList({
  session,
  skill,
}: {
  readonly session: UserSessionMetadata | null | undefined;
  readonly skill: SkillDetail;
}) {
  const { t } = useLingui();
  const options = useSkillConnectorOptions(session, useScreenDemand());
  return (
    <SettingsGroup
      caption={t`Required connections`}
      footer={t`A bot only sees this skill if it has at least this access to each connection. Skills never change what a bot can access.`}
    >
      {skill.requiredConnections.length === 0 ? (
        <SettingsRow label={t`None`} last />
      ) : (
        skill.requiredConnections.map((item, index) => (
          <SettingsRow
            key={item.connector}
            testID={`bot-skill-required-${item.connector}`}
            label={
              options.find((option) => option.connectorId === item.connector)?.title ??
              item.connector
            }
            value={item.level === "write" ? t`Read and write` : t`Read`}
            last={index === skill.requiredConnections.length - 1}
          />
        ))
      )}
    </SettingsGroup>
  );
}
