// ui 唯一公开入口：外部只准 `import { … } from "../ui"`，不要深 import 子目录。
// foundation：token 消费面（命中区 / 圆角 / 动效 / tone）。
export { hitSlopFor, verticalHitSlop, MIN_HIT_TARGET } from "./foundation/hitTarget";
export { capsule, capsuleShape, concentric, RAD } from "./foundation/radius";
export { motionDurations, motionEasings } from "./foundation/motionTokens";
export { toneClass, type TextTone } from "./foundation/toneClass";

// primitives：纯视觉、零业务。
export { Button } from "./primitives/button/Button";
export { Card, type CardPadding, type CardRadius } from "./primitives/card/Card";
export { Icon } from "./primitives/icon/Icon";
export type { IconProps } from "./primitives/icon/iconProps";
export type { IconName } from "./foundation/iconName";
export { Spinner, type SpinnerTone } from "./primitives/spinner/Spinner";
export { Tag, type TagTone } from "./primitives/tag/Tag";
export { Divider } from "./primitives/divider/Divider";
export { Skeleton, SkeletonBlocks } from "./primitives/skeleton/Skeleton";
export { skeletonSlotKeys } from "./primitives/skeleton/skeletonSlotKeys";
export { Input, type InputProps } from "./primitives/input/Input";
export { Checkbox } from "./primitives/checkbox/Checkbox";
export { Chip } from "./primitives/chip/Chip";
export { DropButton } from "./primitives/drop-button/DropButton";
export { FieldError } from "./primitives/field-error/FieldError";
export { PercentSlider } from "./primitives/percent-slider/PercentSlider";
export {
  PERCENT_NOTCHES,
  clampPercent,
  notchInBand,
  positionToPercent,
  snapToNotch,
} from "./primitives/percent-slider/percentSliderMath";
export { Segmented } from "./primitives/segmented/Segmented";
export { TimePicker } from "./primitives/time-picker/TimePicker";
export { Toggle } from "./primitives/toggle/Toggle";

// patterns：表单组合件。
export { Field, type FieldProps, type FieldSize } from "./patterns/field/Field";
export { SearchField, type SearchFieldProps } from "./patterns/search-field/SearchField";
export {
  TextareaField,
  type TextareaFieldProps,
} from "./patterns/textarea-field/TextareaField";
export { HoldButton } from "./patterns/hold-button/HoldButton";

// infra：键盘与表单滚动容器。
export { FormScrollView } from "./infra/form-scroll-view/FormScrollView";
export {
  KEYBOARD_BOTTOM_OFFSET,
  type FormScrollViewProps,
  type FormScrollViewRef,
} from "./infra/form-scroll-view/formScrollViewProps";
