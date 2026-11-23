// 单选分段（表单内 2~4 项互斥选项）：uikit `ToggleGroup` 的薄封装——Radix single 模式点已选项会回 ""，这里吞掉，保证恒有选中值。
import { ToggleGroup, ToggleGroupItem } from "@sigla/uikit/ui/toggle-group";

export function Segmented<T extends string>({
  label,
  options,
  value,
  onChange,
  "data-testid": testId,
}: {
  readonly label: string;
  readonly options: readonly { readonly value: T; readonly label: string }[];
  readonly value: T;
  readonly onChange: (value: T) => void;
  readonly "data-testid"?: string;
}) {
  return (
    <ToggleGroup
      type="single"
      variant="outline"
      size="sm"
      aria-label={label}
      data-testid={testId}
      value={value}
      onValueChange={(next) => {
        const match = options.find((option) => option.value === next);
        if (match !== undefined) onChange(match.value);
      }}
      className="flex-wrap"
    >
      {options.map((option) => (
        <ToggleGroupItem key={option.value} value={option.value} aria-label={option.label}>
          {option.label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}
