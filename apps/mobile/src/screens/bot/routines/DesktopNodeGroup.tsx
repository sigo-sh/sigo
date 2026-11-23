// Routine「允许使用你的电脑」（SIGLA-2259 / 2265，规格 §6，ADR-0267 §2 / ADR-0274 §9）：关，或一台打开着
// 「允许 Bot 使用这台电脑」的电脑；稿 `mobile-bot-routines-sheet-form`。说明写明未信任时每一步推手机、电脑离线时这一步失败。
// 绑定的电脑已被移除时保留原 id 并标出来，用户可改绑或关掉。
import { useLingui } from "@lingui/react/macro";

import type { BotOwnerSession } from "@sigla/bot";
import { useBotDesktopNodes } from "@sigla/execution-target";

import { useScreenDemand } from "../../../platform/navigation/screenDemandContext";
import { Callout, SettingsGroup, SettingsRow } from "../../../ui";

/** 菜单里「关」的取值：`SettingsRow` 的菜单只认字符串档位。 */
const OFF = "off";

export function DesktopNodeGroup({
  session,
  value,
  onChange,
}: {
  session: BotOwnerSession | null | undefined;
  value: string | null;
  onChange: (nodeId: string | null) => void;
}) {
  const { t } = useLingui();
  const nodes = useBotDesktopNodes(session, useScreenDemand()).data?.nodes ?? [];
  const eligible = nodes.filter((node) => node.enabled);
  // 绑定的电脑已不在这台账户的执行端名单里 = 被移除（SIGLA-2259）：保留原 id，标出并让用户改绑或关掉。
  const missingId = value !== null && !nodes.some((node) => node.nodeId === value) ? value : null;
  const options = [
    { value: OFF, label: t({ message: "Off", context: "toggle-value" }) },
    ...eligible.map((node) => ({ value: node.nodeId, label: node.name })),
    ...(missingId === null ? [] : [{ value: missingId, label: t`Removed computer` }]),
  ];
  return (
    <>
      {missingId !== null && (
        <Callout testID="bot-routine-form-computer-removed" tone="warning">
          {t`The computer this routine was bound to was removed. Pick another computer or turn it off.`}
        </Callout>
      )}
      <SettingsGroup
        footer={t`Only this computer. Until it's trusted, every step waits for your approval on your phone; if the computer is offline, that step fails.`}
      >
        <SettingsRow
          testID="bot-routine-form-computer"
          label={t`Use your computer`}
          menu={{
            title: t`Use your computer`,
            options,
            value: value ?? OFF,
            onSelect: (next) => onChange(next === OFF ? null : next),
            testID: "bot-routine-form-computer-menu",
          }}
        />
      </SettingsGroup>
    </>
  );
}
