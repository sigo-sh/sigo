// 挑观察点（SIG-210，spec §14.2 / §14.8）：内置目录按类别分组 + 搜索，定义里已有的自定义观察点排在最后（自定义观察点只能经 AI
// 新建 / 修改，这里只能引用已钉进版本的）。分钟行情这类从开采那天起才有历史的标「Since launch」（回测早段为未知，spec §14.7）。
import { useState } from "react";
import { useLingui } from "@lingui/react/macro";

import type {
  BuiltinObservationCategory,
  ObservationChoice,
  ObservationSummary,
} from "@sigla/strategy";
import { BUILTIN_OBSERVATIONS } from "@sigla/strategy/shell";
import { ListRow } from "@sigla/uikit";
import { Input } from "@sigla/uikit/ui/input";

import { builtinHint, builtinName, categoryName, observationName } from "./observationCopy";

const CATEGORIES: readonly BuiltinObservationCategory[] = [
  "indicator",
  "price",
  "market",
  "position",
  "time",
];

export interface PickedObservation {
  readonly choice: ObservationChoice;
  /** 真假型（只有自定义观察点会是）：只能「为真」。 */
  readonly isBoolean: boolean;
}

interface PickerItem {
  readonly key: string;
  readonly name: string;
  readonly hint: string | null;
  readonly trailing: string | null;
  readonly picked: PickedObservation;
}

function matches(item: PickerItem, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (needle === "") return true;
  return `${item.name} ${item.hint ?? ""}`.toLowerCase().includes(needle);
}

export function ObservationPicker({
  observations,
  numericOnly,
  onPick,
}: {
  /** 视图里的观察点（取已钉进版本的自定义观察点）。 */
  readonly observations: readonly ObservationSummary[];
  /** 比较对象只收数值型。 */
  readonly numericOnly: boolean;
  readonly onPick: (picked: PickedObservation) => void;
}) {
  const { t, i18n } = useLingui();
  const [query, setQuery] = useState("");
  const sinceLaunch = t`Since launch`;
  const groups = CATEGORIES.map((category) => ({
    title: categoryName(i18n, category),
    items: BUILTIN_OBSERVATIONS.flatMap((entry): PickerItem[] =>
      entry.category === category
        ? [
            {
              key: entry.id,
              name: builtinName(i18n, entry.id),
              hint: builtinHint(i18n, entry.id),
              trailing: entry.collectedSinceLaunch === true ? sinceLaunch : null,
              picked: { choice: { kind: "builtin", entryId: entry.id }, isBoolean: false },
            },
          ]
        : [],
    ),
  }));
  const customs = observations.flatMap((item): PickerItem[] =>
    item.source === "custom" && (!numericOnly || item.output !== "boolean")
      ? [
          {
            key: item.id,
            name: observationName(i18n, item),
            hint: null,
            trailing: item.revision === null ? null : `v${item.revision}`,
            picked: {
              choice: { kind: "existing", observationId: item.id },
              isBoolean: item.output === "boolean",
            },
          },
        ]
      : [],
  );
  const visible = [...groups, { title: t`Custom`, items: customs }].flatMap((group) => {
    const items = group.items.filter((item) => matches(item, query));
    return items.length === 0 ? [] : [{ ...group, items }];
  });

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="rule-observation-picker">
      <div className="p-panel-p pb-2">
        <Input
          type="search"
          size="sm"
          value={query}
          placeholder={t`Search observations`}
          aria-label={t`Search observations`}
          onChange={(event) => setQuery(event.target.value)}
        />
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto pb-2">
        {visible.length === 0 ? (
          <span className="text-muted-foreground text-body px-panel-p">{t`No matching observations`}</span>
        ) : (
          visible.map((group) => (
            <div key={group.title} className="flex flex-col">
              <span className="text-muted-foreground text-label px-panel-p pb-1">
                {group.title}
              </span>
              <div className="flex flex-col gap-0.5 px-1">
                {group.items.map((item) => (
                  <ListRow
                    key={item.key}
                    asChild
                    className="text-left"
                    title={item.name}
                    description={item.hint ?? undefined}
                    trailing={item.trailing ?? undefined}
                  >
                    {/* eslint-disable-next-line no-restricted-syntax -- ListRow asChild 要一个空的可点元素承接整行样式（见 ListRow 注释）；uikit Button 自带高度与内边距，会和行样式打架 */}
                    <button
                      type="button"
                      aria-label={item.name}
                      onClick={() => onPick(item.picked)}
                      data-testid="rule-observation-option"
                    />
                  </ListRow>
                ))}
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
