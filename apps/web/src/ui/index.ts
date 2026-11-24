export { Alert, AlertDescription, AlertTitle } from "./alert.js";
export { AspectRatio } from "./aspect-ratio.js";
export { AutoHeight } from "./auto-height.js";
export {
  Avatar,
  AvatarBadge,
  AvatarFallback,
  AvatarGroup,
  AvatarGroupCount,
  AvatarImage,
} from "./avatar.js";
export { Badge, badgeVariants } from "./badge.js";
export { Button, buttonVariants } from "./button.js";
export { Calendar, CalendarDayButton } from "./calendar.js";
export { Checkbox, checkboxVariants } from "./checkbox.js";
export {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "./card.js";
export {
  Carousel,
  CarouselContent,
  CarouselItem,
  CarouselNext,
  CarouselPrevious,
} from "./carousel.js";
export type { CarouselApi } from "./carousel.js";
export {
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartStyle,
  ChartTooltip,
  ChartTooltipContent,
} from "./chart.js";
export type { ChartConfig } from "./chart.js";
export { DatePicker, DateRangePicker, DatePickerFooter, DatePickerShortcuts } from "./date-picker.js";
export type {
  DatePickerProps,
  DateRange,
  DateRangePickerProps,
  ShortcutItem,
} from "./date-picker.js";
export {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "./empty.js";
export {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSeparator,
  FieldSet,
  FieldTitle,
} from "./field.js";
export { FlatBadge, FlatButton } from "./flat.js";
export {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
  useFormField,
} from "./form.js";
export { Icon } from "./icon.js";
export type { IconProps } from "./icon.js";
export { Input, inputVariants } from "./input.js";
export type { InputProps } from "./input.js";
export {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
  InputGroupText,
  InputGroupTextarea,
} from "./input-group.js";
export { InputOTP, InputOTPGroup, InputOTPSeparator, InputOTPSlot } from "./input-otp.js";
export {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemFooter,
  ItemGroup,
  ItemHeader,
  ItemMedia,
  ItemSeparator,
  ItemTitle,
} from "./item.js";
export { Label } from "./label.js";
export { NativeSelect, NativeSelectOptGroup, NativeSelectOption } from "./native-select.js";
export { NumberField, SuffixDivider } from "./number-field.js";
export type { NumberFieldProps } from "./number-field.js";
export { Progress } from "./progress.js";
export { RadioGroup, RadioGroupItem, RadioGroupRow } from "./radio-group.js";
export { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "./resizable.js";
export { ScrollArea, ScrollBar } from "./scroll-area.js";
export {
  SegmentedToggleGroup,
  SegmentedToggleGroupItem,
} from "./segmented-toggle-group.js";
export {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectScrollDownButton,
  SelectScrollUpButton,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
  selectTriggerVariants,
} from "./select.js";
export type { SelectOption, SelectProps } from "./select.js";
export { Skeleton } from "./skeleton.js";
export { Slider } from "./slider.js";
export type { SliderProps } from "./slider.js";
export { Spinner } from "./spinner.js";
export { Switch } from "./switch.js";
export type { SwitchProps } from "./switch.js";
export { Textarea } from "./textarea.js";
export { Toggle, toggleVariants } from "./toggle.js";
export { ToggleGroup, ToggleGroupItem } from "./toggle-group.js";

// 模式组件：无领域逻辑的组合件。
export {
  DataTable,
  DataTableSortButton,
  dataTableAriaSort,
  EmptyState,
  FilterBar,
  FilterBarItem,
  ListRow,
  ListRowGroup,
  PageHeader,
  Panel,
  SettingsGroup,
  SettingsRow,
  SettingsSection,
  StatTile,
  StatTileGroup,
} from "./patterns/index.js";
export type {
  DataTableCardCollapse,
  DataTableCellProps,
  DataTableColumn,
  DataTableProps,
  DataTableRowElement,
  DataTableRowProps,
  DataTableSortButtonProps,
  DataTableVirtualize,
  EmptyStateProps,
  FilterBarProps,
  ListRowProps,
  PageHeaderProps,
  PanelProps,
  SettingsRowProps,
  SettingsSectionProps,
  StatTileProps,
} from "./patterns/index.js";

// 图表：recharts 封装与纯 SVG 图元。
export { AreaChart, BarChart, ComposedChart, LineChart, RingChart, TrendChart } from "./chart/index.js";
export type {
  AreaChartProps,
  AreaSeriesConfig,
  BarChartProps,
  ComposedChartProps,
  ComposedSeriesConfig,
  LineChartProps,
  LineSeriesConfig,
  RingChartProps,
  TrendChartProps,
} from "./chart/index.js";
export {
  AXIS_STYLE,
  CHART_COLORS,
  GRID_STYLE,
  TOOLTIP_STYLE,
  getAreaGradientStops,
} from "./chart/index.js";

// 通用 hook：只在 web 壳内使用。
export { useDraggable } from "./hooks/use-draggable.js";
export { useIsCompactViewport } from "./hooks/use-is-compact-viewport.js";
export { useMediaQuery } from "./hooks/use-media-query.js";
export { useIsMobile } from "./hooks/use-mobile.js";
export { useResizableHeight } from "./hooks/use-resizable-height.js";
export { useResizableWidth } from "./hooks/use-resizable-width.js";

export { downloadCsv } from "./lib/csv.js";

// 动画不从这里导出：避免主入口把 `motion` 拉进首屏 bundle。
// 消费方从 `./ui/motion/index.js` 取 `m` / `LazyMotion` / `motionDuration` 等。
