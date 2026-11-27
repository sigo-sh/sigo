import { SearchIcon } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";

import {
  Calendar,
  CalendarDayButton,
  Checkbox,
  DatePicker,
  DatePickerFooter,
  DatePickerShortcuts,
  DateRangePicker,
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
  FlatInputGroup,
  FlatNumberField,
  FlatSelectContent,
  FlatSelectTrigger,
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
  Input,
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
  InputGroupText,
  InputGroupTextarea,
  InputOTP,
  InputOTPGroup,
  InputOTPSeparator,
  InputOTPSlot,
  NativeSelect,
  NativeSelectOptGroup,
  NativeSelectOption,
  NumberField,
  RadioGroup,
  RadioGroupItem,
  RadioGroupRow,
  RatioSlider,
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
  Slider,
  SuffixDivider,
  Switch,
  Textarea,
} from "../../ui/index.ts";
import type { GalleryGroup } from "../entry.ts";
import { galleryDate } from "../fixtures.ts";
import { GalleryBox, GalleryState } from "../gallery-frame.tsx";

const noop = () => undefined;

function CheckboxGallery() {
  return (
    <>
      {(["sm", "md"] as const).map((size) => (
        <GalleryState key={size} title={`尺寸 ${size}`}>
          <Checkbox size={size} aria-label="未选" />
          <Checkbox size={size} defaultChecked aria-label="已选" />
          <Checkbox size={size} checked="indeterminate" aria-label="部分选中" />
          <Checkbox size={size} disabled aria-label="禁用" />
          <Checkbox size={size} disabled defaultChecked aria-label="禁用已选" />
        </GalleryState>
      ))}
    </>
  );
}

function SwitchGallery() {
  return (
    <>
      {(["sm", "md"] as const).map((size) => (
        <GalleryState key={size} title={`尺寸 ${size}`}>
          <Switch size={size} aria-label="关" />
          <Switch size={size} defaultChecked aria-label="开" />
          <Switch size={size} disabled aria-label="禁用" />
        </GalleryState>
      ))}
      <GalleryState title="带标签与说明">
        <Switch label="完成后通知" description="终端变成等你处理时推送到手机" defaultChecked />
      </GalleryState>
      <GalleryState title="分段" code="segmented">
        <Switch variant="segmented" options={["列表", "网格"]} aria-label="视图" />
        <Switch variant="segmented" options={["列表", "网格"]} defaultChecked aria-label="视图" />
      </GalleryState>
    </>
  );
}

function RadioGroupGallery() {
  return (
    <>
      <GalleryState title="圆点">
        <RadioGroup defaultValue="system" aria-label="主题">
          {[
            ["system", "跟随系统"],
            ["light", "浅色"],
            ["dark", "深色"],
          ].map(([value, label]) => (
            <div key={value} className="flex items-center gap-2">
              <RadioGroupItem value={value ?? ""} id={`gallery-radio-${value}`} />
              <label htmlFor={`gallery-radio-${value}`}>{label}</label>
            </div>
          ))}
          <div className="flex items-center gap-2">
            <RadioGroupItem value="off" id="gallery-radio-off" disabled />
            <label htmlFor="gallery-radio-off">禁用</label>
          </div>
        </RadioGroup>
      </GalleryState>
      <GalleryState title="整行">
        <GalleryBox>
          <RadioGroup defaultValue="b" aria-label="终端">
            <RadioGroupRow value="a">claude · sigo</RadioGroupRow>
            <RadioGroupRow value="b">codex · 中继</RadioGroupRow>
            <RadioGroupRow value="c" disabled>
              zsh · herdr
            </RadioGroupRow>
          </RadioGroup>
        </GalleryBox>
      </GalleryState>
    </>
  );
}

function SliderGallery() {
  return (
    <>
      <GalleryState title="单值与区间">
        <GalleryBox>
          <Slider defaultValue={[40]} max={100} thumbAriaLabel="字号" />
        </GalleryBox>
        <GalleryBox>
          <Slider defaultValue={[20, 70]} max={100} thumbAriaLabel="范围" />
        </GalleryBox>
      </GalleryState>
      <GalleryState title="禁用">
        <GalleryBox>
          <Slider defaultValue={[60]} max={100} disabled thumbAriaLabel="禁用" />
        </GalleryBox>
      </GalleryState>
    </>
  );
}

function RatioSliderGallery() {
  const [value, setValue] = useState(50);
  return (
    <>
      <GalleryState title="50%">
        <GalleryBox>
          <RatioSlider value={value} onChange={setValue} ariaLabel="分栏比例" />
        </GalleryBox>
      </GalleryState>
      <GalleryState title="禁用 20%">
        <GalleryBox>
          <RatioSlider value={20} onChange={noop} disabled ariaLabel="禁用比例" />
        </GalleryBox>
      </GalleryState>
    </>
  );
}

function InputGallery() {
  return (
    <>
      <GalleryState title="尺寸">
        {(["sm", "md", "lg"] as const).map((size) => (
          <GalleryBox key={size}>
            <Input size={size} placeholder={`尺寸 ${size}`} aria-label={`尺寸 ${size}`} />
          </GalleryBox>
        ))}
      </GalleryState>
      <GalleryState title="标签、提示与图标">
        <GalleryBox>
          <Input label="电脑名" hint="显示在其他设备上" defaultValue="MacBook Pro" />
        </GalleryBox>
        <GalleryBox>
          <Input
            leftIcon={<SearchIcon aria-hidden="true" />}
            placeholder="搜索终端"
            aria-label="搜索终端"
          />
        </GalleryBox>
      </GalleryState>
      <GalleryState title="错误与禁用">
        <GalleryBox>
          <Input label="中继地址" error="地址格式不对" defaultValue="relay" />
        </GalleryBox>
        <GalleryBox>
          <Input label="禁用" disabled defaultValue="不可编辑" />
        </GalleryBox>
      </GalleryState>
      <GalleryState title="bare 与 inside">
        <GalleryBox>
          <Input variant="bare" placeholder="无边" aria-label="无边" />
        </GalleryBox>
        <GalleryBox>
          <Input variant="inside" destructive defaultValue="内嵌错误" aria-label="内嵌错误" />
        </GalleryBox>
      </GalleryState>
    </>
  );
}

function InputGroupGallery() {
  return (
    <>
      <GalleryState title="前后缀">
        <GalleryBox>
          <InputGroup>
            <InputGroupAddon>
              <SearchIcon aria-hidden="true" />
            </InputGroupAddon>
            <InputGroupInput placeholder="搜索" aria-label="搜索" />
            <InputGroupAddon align="inline-end">
              <InputGroupText>12 项</InputGroupText>
            </InputGroupAddon>
          </InputGroup>
        </GalleryBox>
        <GalleryBox>
          <InputGroup>
            <InputGroupInput defaultValue="relay.example.com" aria-label="中继" />
            <InputGroupAddon align="inline-end">
              <InputGroupButton>复制</InputGroupButton>
            </InputGroupAddon>
          </InputGroup>
        </GalleryBox>
      </GalleryState>
      <GalleryState title="多行">
        <GalleryBox>
          <InputGroup>
            <InputGroupTextarea placeholder="回复 agent" aria-label="回复" />
            <InputGroupAddon align="block-end">
              <InputGroupButton size="sm">发送</InputGroupButton>
            </InputGroupAddon>
          </InputGroup>
        </GalleryBox>
      </GalleryState>
      <GalleryState title="扁平封装" code="FlatInputGroup">
        <GalleryBox>
          <FlatInputGroup>
            <InputGroupInput placeholder="扁平" aria-label="扁平" />
          </FlatInputGroup>
        </GalleryBox>
      </GalleryState>
    </>
  );
}

function InputOTPGallery() {
  return (
    <>
      <GalleryState title="分组">
        <InputOTP maxLength={6} defaultValue="1234" aria-label="验证码">
          <InputOTPGroup>
            <InputOTPSlot index={0} />
            <InputOTPSlot index={1} />
            <InputOTPSlot index={2} />
          </InputOTPGroup>
          <InputOTPSeparator />
          <InputOTPGroup>
            <InputOTPSlot index={3} />
            <InputOTPSlot index={4} />
            <InputOTPSlot index={5} />
          </InputOTPGroup>
        </InputOTP>
      </GalleryState>
      <GalleryState title="分离">
        <InputOTP maxLength={4} defaultValue="12" aria-label="核对码">
          <InputOTPGroup>
            {[0, 1, 2, 3].map((index) => (
              <InputOTPSlot key={index} index={index} variant="separated" />
            ))}
          </InputOTPGroup>
        </InputOTP>
      </GalleryState>
    </>
  );
}

function TextareaGallery() {
  return (
    <>
      <GalleryState title="默认与填写">
        <GalleryBox>
          <Textarea placeholder="写点什么" aria-label="空" />
        </GalleryBox>
        <GalleryBox>
          <Textarea defaultValue={"第一行\n第二行"} aria-label="已填" />
        </GalleryBox>
      </GalleryState>
      <GalleryState title="禁用">
        <GalleryBox>
          <Textarea disabled defaultValue="不可编辑" aria-label="禁用" />
        </GalleryBox>
      </GalleryState>
    </>
  );
}

function NativeSelectGallery() {
  return (
    <GalleryState title="默认、小号、禁用">
      {(["default", "sm"] as const).map((size) => (
        <NativeSelect key={size} size={size} defaultValue="mac" aria-label={`电脑 ${size}`}>
          <NativeSelectOptGroup label="电脑">
            <NativeSelectOption value="mac">MacBook Pro</NativeSelectOption>
            <NativeSelectOption value="mini">迷你主机</NativeSelectOption>
          </NativeSelectOptGroup>
        </NativeSelect>
      ))}
      <NativeSelect disabled aria-label="禁用">
        <NativeSelectOption value="x">禁用</NativeSelectOption>
      </NativeSelect>
    </GalleryState>
  );
}

function NumberFieldGallery() {
  const [value, setValue] = useState("13");
  return (
    <>
      <GalleryState title="布局">
        {(["stacked", "inline", "floating"] as const).map((layout) => (
          <GalleryBox key={layout}>
            <NumberField
              label={`字号 ${layout}`}
              layout={layout}
              value={value}
              onChange={setValue}
            />
          </GalleryBox>
        ))}
      </GalleryState>
      <GalleryState title="后缀、错误、禁用">
        <GalleryBox>
          <NumberField
            label="间隔"
            value="30"
            onChange={noop}
            suffix={
              <>
                <SuffixDivider />秒
              </>
            }
          />
        </GalleryBox>
        <GalleryBox>
          <NumberField label="端口" value="99999" onChange={noop} error="端口超出范围" />
        </GalleryBox>
        <GalleryBox>
          <NumberField label="禁用" value="8" onChange={noop} disabled />
        </GalleryBox>
      </GalleryState>
      <GalleryState title="扁平封装" code="FlatNumberField">
        <GalleryBox>
          <FlatNumberField label="扁平" value="42" onChange={noop} />
        </GalleryBox>
      </GalleryState>
    </>
  );
}

function FieldGallery() {
  return (
    <>
      <GalleryState title="字段组">
        <GalleryBox wide>
          <FieldSet>
            <FieldLegend>新建终端</FieldLegend>
            <FieldDescription>在当前 Space 打开一个终端。</FieldDescription>
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="gallery-field-name">名称</FieldLabel>
                <Input id="gallery-field-name" defaultValue="claude · sigo" />
                <FieldDescription>显示在窗格标题栏。</FieldDescription>
              </Field>
              <FieldSeparator>或者</FieldSeparator>
              <Field orientation="horizontal">
                <Checkbox id="gallery-field-wt" defaultChecked />
                <FieldContent>
                  <FieldLabel htmlFor="gallery-field-wt">新建 worktree</FieldLabel>
                  <FieldDescription>从当前分支切出。</FieldDescription>
                </FieldContent>
              </Field>
              <Field data-invalid="true">
                <FieldTitle>分支名</FieldTitle>
                <FieldError>分支已存在</FieldError>
              </Field>
            </FieldGroup>
          </FieldSet>
        </GalleryBox>
      </GalleryState>
    </>
  );
}

interface GalleryFormValues {
  name: string;
}

function FormGallery() {
  const form = useForm<GalleryFormValues>({ defaultValues: { name: "MacBook Pro" } });
  return (
    <GalleryState title="字段与说明">
      <GalleryBox>
        <Form {...form}>
          <FormField
            control={form.control}
            name="name"
            render={({ field }) => (
              <FormItem>
                <FormLabel>电脑名</FormLabel>
                <FormControl>
                  <Input {...field} />
                </FormControl>
                <FormDescription>显示在其他设备上。</FormDescription>
                <FormMessage />
              </FormItem>
            )}
          />
        </Form>
      </GalleryBox>
    </GalleryState>
  );
}

const SELECT_OPTIONS = [
  { value: "mac", label: "MacBook Pro" },
  { value: "mini", label: "迷你主机" },
  { value: "linux", label: "Linux 服务器", disabled: true },
];

function SelectGallery() {
  return (
    <>
      <GalleryState title="选项数组写法" code="options">
        <GalleryBox>
          <Select options={SELECT_OPTIONS} defaultValue="mac" label="电脑" />
        </GalleryBox>
        <GalleryBox>
          <Select options={SELECT_OPTIONS} placeholder="选择电脑" label="选择电脑" />
        </GalleryBox>
        <GalleryBox>
          <Select options={SELECT_OPTIONS} defaultValue="mac" label="错误" hasError />
        </GalleryBox>
      </GalleryState>
      <GalleryState title="触发器变体">
        {(["unstyled", "bordered", "filled"] as const).map((variant) => (
          <GalleryBox key={variant}>
            <Select defaultValue="mac">
              <SelectTrigger variant={variant} size="default" aria-label={`变体 ${variant}`}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="mac">MacBook Pro</SelectItem>
              </SelectContent>
            </Select>
          </GalleryBox>
        ))}
      </GalleryState>
      <GalleryState title="扁平触发器与禁用" code="FlatSelectTrigger">
        <GalleryBox>
          <Select defaultValue="mac">
            <FlatSelectTrigger variant="bordered" size="sm" aria-label="扁平">
              <SelectValue />
            </FlatSelectTrigger>
            <SelectContent>
              <SelectItem value="mac">MacBook Pro</SelectItem>
            </SelectContent>
          </Select>
        </GalleryBox>
        <GalleryBox>
          <Select defaultValue="mac" disabled>
            <SelectTrigger variant="bordered" size="default" aria-label="禁用">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="mac">MacBook Pro</SelectItem>
            </SelectContent>
          </Select>
        </GalleryBox>
      </GalleryState>
    </>
  );
}

function SelectOpenGallery() {
  return (
    <GalleryState title="展开：分组、标签、分隔、禁用项">
      <GalleryBox>
        <Select defaultValue="mac" open>
          <SelectTrigger variant="bordered" size="default" aria-label="电脑">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectScrollUpButton />
            <SelectGroup>
              <SelectLabel>电脑</SelectLabel>
              <SelectItem value="mac">MacBook Pro</SelectItem>
              <SelectItem value="mini">迷你主机</SelectItem>
            </SelectGroup>
            <SelectSeparator />
            <SelectGroup>
              <SelectLabel>服务器</SelectLabel>
              <SelectItem value="linux" disabled>
                Linux 服务器
              </SelectItem>
            </SelectGroup>
            <SelectScrollDownButton />
          </SelectContent>
        </Select>
      </GalleryBox>
    </GalleryState>
  );
}

function FlatSelectOpenGallery() {
  return (
    <GalleryState title="展开">
      <GalleryBox>
        <Select defaultValue="mac" open>
          <FlatSelectTrigger variant="bordered" size="sm" aria-label="电脑">
            <SelectValue />
          </FlatSelectTrigger>
          <FlatSelectContent>
            <SelectItem value="mac">MacBook Pro</SelectItem>
            <SelectItem value="mini">迷你主机</SelectItem>
          </FlatSelectContent>
        </Select>
      </GalleryBox>
    </GalleryState>
  );
}

function CalendarGallery() {
  return (
    <>
      <GalleryState title="单选">
        <Calendar
          mode="single"
          defaultMonth={galleryDate(1)}
          selected={galleryDate(20)}
          components={{ DayButton: CalendarDayButton }}
        />
      </GalleryState>
      <GalleryState title="区间">
        <Calendar
          mode="range"
          defaultMonth={galleryDate(1)}
          selected={{ from: galleryDate(10), to: galleryDate(14) }}
        />
      </GalleryState>
    </>
  );
}

const SHORTCUTS = [
  { label: "最近 7 天", value: { from: galleryDate(13), to: galleryDate(20) } },
  { label: "本月", value: { from: galleryDate(1), to: galleryDate(30) } },
];

function DatePickerGallery() {
  return (
    <>
      <GalleryState title="空、已选、禁用">
        <DatePicker placeholder="选择日期" />
        <DatePicker value={galleryDate(20)} />
        <DatePicker value={galleryDate(20)} disabled />
      </GalleryState>
      <GalleryState title="区间">
        <DateRangePicker value={{ from: galleryDate(10), to: galleryDate(14) }} />
        <DateRangePicker placeholder="选择区间" />
      </GalleryState>
      <GalleryState title="快捷项与底栏">
        <GalleryBox>
          <DatePickerShortcuts shortcuts={SHORTCUTS} onSelect={noop} />
        </GalleryBox>
        <GalleryBox>
          <DatePickerFooter onCancel={noop} onConfirm={noop} />
        </GalleryBox>
      </GalleryState>
    </>
  );
}

function DatePickerOpenGallery() {
  return (
    <GalleryState title="展开">
      <div data-gallery-trigger>
        <DatePicker value={galleryDate(20)} shortcuts={SHORTCUTS} showFooter />
      </div>
    </GalleryState>
  );
}

export const formEntries = {
  calendar: { covers: [Calendar, CalendarDayButton], render: CalendarGallery },
  checkbox: { covers: [Checkbox], render: CheckboxGallery },
  "date-picker": {
    covers: [DatePicker, DateRangePicker, DatePickerFooter, DatePickerShortcuts],
    render: DatePickerGallery,
  },
  "date-picker-open": { covers: [DatePicker], render: DatePickerOpenGallery },
  field: {
    covers: [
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
    ],
    render: FieldGallery,
  },
  "flat-select-open": {
    covers: [FlatSelectContent, FlatSelectTrigger],
    render: FlatSelectOpenGallery,
  },
  form: {
    covers: [Form, FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage],
    render: FormGallery,
  },
  input: { covers: [Input], render: InputGallery },
  "input-group": {
    covers: [
      InputGroup,
      InputGroupAddon,
      InputGroupButton,
      InputGroupInput,
      InputGroupText,
      InputGroupTextarea,
      FlatInputGroup,
    ],
    render: InputGroupGallery,
  },
  "input-otp": {
    covers: [InputOTP, InputOTPGroup, InputOTPSeparator, InputOTPSlot],
    render: InputOTPGallery,
  },
  "native-select": {
    covers: [NativeSelect, NativeSelectOptGroup, NativeSelectOption],
    render: NativeSelectGallery,
  },
  "number-field": {
    covers: [NumberField, FlatNumberField, SuffixDivider],
    render: NumberFieldGallery,
  },
  "radio-group": {
    covers: [RadioGroup, RadioGroupItem, RadioGroupRow],
    render: RadioGroupGallery,
  },
  "ratio-slider": { covers: [RatioSlider], render: RatioSliderGallery },
  select: {
    covers: [Select, SelectTrigger, SelectValue, SelectContent, SelectItem, FlatSelectTrigger],
    render: SelectGallery,
  },
  "select-open": {
    covers: [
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
    ],
    render: SelectOpenGallery,
  },
  slider: { covers: [Slider], render: SliderGallery },
  switch: { covers: [Switch], render: SwitchGallery },
  textarea: { covers: [Textarea], render: TextareaGallery },
} satisfies GalleryGroup;
