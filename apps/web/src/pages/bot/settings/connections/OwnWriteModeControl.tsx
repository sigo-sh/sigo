// 自有写的确认方式（ADR-0290 §3：`write` 授予上的附加项，三端都能切；SIGLA-2395）：Ask = 每次确认，Auto = 自有写自动执行（仍要过
// 对外写闸：读过外部内容、非预设模型、到当日上限、写进别人看得到的地方时照样转人审）。发出永远逐次确认，没有开关。
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type { BotOwnerSession } from "@sigla/bot";
import { useSetConnectionGrant, type WriteMode } from "@sigla/connectors";
import { isWriteMode, WRITE_MODES } from "@sigla/connectors/shell";
import {
  SegmentedToggleGroup,
  SegmentedToggleGroupItem,
} from "@sigla/uikit/ui/segmented-toggle-group";
import { toast } from "@sigla/uikit/ui/sonner";

const WRITE_MODE_LABELS = {
  ask: msg({ message: "Ask", context: "own-writes" }),
  auto_own: msg({ message: "Auto", context: "own-writes" }),
} as const satisfies Record<WriteMode, unknown>;

export function OwnWriteModeControl({
  session,
  connectionId,
  botId,
  writeMode,
  label,
}: {
  readonly session: BotOwnerSession;
  readonly connectionId: string;
  readonly botId: string;
  readonly writeMode: WriteMode;
  /** 无障碍名：「<bot> own writes on <connection>」。 */
  readonly label: string;
}) {
  const { t, i18n } = useLingui();
  const { setGrant } = useSetConnectionGrant(session);
  const change = (value: string) => {
    if (!isWriteMode(value) || value === writeMode) return;
    setGrant(
      { connectionId, botId, level: "write", writeMode: value },
      { onError: () => toast.error(t`Couldn’t change this setting. Please try again.`) },
    );
  };
  return (
    <SegmentedToggleGroup
      type="single"
      value={writeMode}
      onValueChange={change}
      aria-label={label}
      data-testid={`own-writes-${connectionId}-${botId}`}
    >
      {WRITE_MODES.map((mode) => (
        <SegmentedToggleGroupItem
          key={mode}
          value={mode}
          data-testid={`own-writes-${connectionId}-${botId}-${mode}`}
        >
          {i18n._(WRITE_MODE_LABELS[mode])}
        </SegmentedToggleGroupItem>
      ))}
    </SegmentedToggleGroup>
  );
}
