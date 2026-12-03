import { BoldIcon, ItalicIcon, PlusIcon, TerminalIcon, UnderlineIcon } from "lucide-react";

import {
  Avatar,
  AvatarBadge,
  AvatarFallback,
  AvatarGroup,
  AvatarGroupCount,
  AvatarImage,
  Badge,
  Button,
  ButtonGroup,
  ButtonGroupSeparator,
  ButtonGroupText,
  FlatBadge,
  FlatButton,
  FlatToggleGroup,
  Icon,
  Kbd,
  KbdGroup,
  Label,
  Progress,
  SegmentedToggleGroup,
  SegmentedToggleGroupItem,
  Separator,
  Skeleton,
  SpaceTile,
  Spinner,
  StatusDot,
  StatusLabel,
  Toggle,
  ToggleGroup,
  ToggleGroupItem,
  UnreadTitle,
} from "../../ui/index.ts";
import type { GalleryGroup } from "../entry.ts";
import { GALLERY_AVATAR_SRC, GALLERY_SPACES } from "../fixtures.ts";
import { GalleryState } from "../gallery-frame.tsx";

const BUTTON_VARIANTS = [
  "accent",
  "primary",
  "secondary",
  "outline",
  "ghost",
  "link",
  "destructive",
] as const;
const BUTTON_SIZES = ["small", "regular", "large"] as const;
const STATUSES = ["attention", "active", "done", "idle"] as const;

function ButtonGallery() {
  return (
    <>
      <GalleryState title="变体">
        {BUTTON_VARIANTS.map((variant) => (
          <Button key={variant} variant={variant}>
            {variant}
          </Button>
        ))}
      </GalleryState>
      <GalleryState title="尺寸">
        {BUTTON_SIZES.map((size) => (
          <Button key={size} size={size} leftIcon={<PlusIcon aria-hidden="true" />}>
            新建终端
          </Button>
        ))}
      </GalleryState>
      <GalleryState title="仅图标与圆角">
        {BUTTON_SIZES.map((size) => (
          <Button key={size} size={size} iconOnly aria-label="新建终端">
            <PlusIcon aria-hidden="true" />
          </Button>
        ))}
        <Button radius="control" variant="outline">
          小方角
        </Button>
      </GalleryState>
      <GalleryState title="禁用与加载">
        <Button disabled>禁用</Button>
        <Button variant="accent" disabled>
          禁用
        </Button>
        <Button loading>保存中</Button>
      </GalleryState>
      <GalleryState title="扁平封装" code="FlatButton">
        <FlatButton>扁平按钮</FlatButton>
        <FlatButton variant="outline" size="small">
          扁平小号
        </FlatButton>
      </GalleryState>
    </>
  );
}

const BADGE_COLORS = ["default", "brand", "orange", "green", "accent", "red"] as const;

function BadgeGallery() {
  return (
    <>
      {(["default", "secondary", "outline"] as const).map((variant) => (
        <GalleryState key={variant} title={`变体 ${variant}`}>
          {BADGE_COLORS.map((color) => (
            <Badge key={color} variant={variant} color={color}>
              {color}
            </Badge>
          ))}
        </GalleryState>
      ))}
      <GalleryState title="尺寸与圆角">
        <Badge size="sm">小</Badge>
        <Badge size="md">中</Badge>
        <Badge size="lg">大</Badge>
        <Badge rounded="full" color="accent" leftIcon={<TerminalIcon aria-hidden="true" />}>
          胶囊
        </Badge>
      </GalleryState>
      <GalleryState title="扁平封装" code="FlatBadge">
        <FlatBadge>扁平角标</FlatBadge>
      </GalleryState>
    </>
  );
}

function ButtonGroupGallery() {
  return (
    <>
      <GalleryState title="水平">
        <ButtonGroup>
          <Button variant="outline">左</Button>
          <Button variant="outline">中</Button>
          <Button variant="outline">右</Button>
        </ButtonGroup>
        <ButtonGroup>
          <ButtonGroupText>前缀</ButtonGroupText>
          <ButtonGroupSeparator />
          <Button variant="outline">动作</Button>
        </ButtonGroup>
      </GalleryState>
      <GalleryState title="垂直">
        <ButtonGroup orientation="vertical">
          <Button variant="outline">上</Button>
          <Button variant="outline">下</Button>
        </ButtonGroup>
      </GalleryState>
    </>
  );
}

function ToggleGallery() {
  return (
    <>
      {(["default", "outline", "text"] as const).map((variant) => (
        <GalleryState key={variant} title={`变体 ${variant}`}>
          <Toggle variant={variant} label="未选" iconInstance={<BoldIcon aria-hidden="true" />} />
          <Toggle
            variant={variant}
            defaultChecked
            label="已选"
            iconInstance={<ItalicIcon aria-hidden="true" />}
          />
          <Toggle variant={variant} disabled label="禁用" />
          <Toggle
            variant={variant}
            aria-label="仅图标"
            iconInstance={<UnderlineIcon aria-hidden="true" />}
          />
        </GalleryState>
      ))}
      <GalleryState title="尺寸">
        {(["sm", "default", "lg"] as const).map((size) => (
          <Toggle key={size} size={size} defaultChecked label={`尺寸 ${size}`} />
        ))}
      </GalleryState>
    </>
  );
}

function ToggleGroupGallery() {
  return (
    <>
      <GalleryState title="单选">
        <ToggleGroup type="single" defaultValue="list" aria-label="视图">
          <ToggleGroupItem value="list">列表</ToggleGroupItem>
          <ToggleGroupItem value="grid">网格</ToggleGroupItem>
          <ToggleGroupItem value="tree">树</ToggleGroupItem>
        </ToggleGroup>
      </GalleryState>
      <GalleryState title="多选 outline">
        <ToggleGroup type="multiple" variant="outline" defaultValue={["b"]} aria-label="字形">
          <ToggleGroupItem value="b" aria-label="加粗">
            <BoldIcon aria-hidden="true" />
          </ToggleGroupItem>
          <ToggleGroupItem value="i" aria-label="斜体">
            <ItalicIcon aria-hidden="true" />
          </ToggleGroupItem>
          <ToggleGroupItem value="u" aria-label="下划线" disabled>
            <UnderlineIcon aria-hidden="true" />
          </ToggleGroupItem>
        </ToggleGroup>
      </GalleryState>
      <GalleryState title="扁平封装" code="FlatToggleGroup">
        <FlatToggleGroup type="single" variant="text" defaultValue="all" aria-label="筛选">
          <ToggleGroupItem value="all">全部</ToggleGroupItem>
          <ToggleGroupItem value="mine">我的</ToggleGroupItem>
        </FlatToggleGroup>
      </GalleryState>
    </>
  );
}

function SegmentedToggleGroupGallery() {
  return (
    <>
      <GalleryState title="尺寸" code="xs">
        <SegmentedToggleGroup type="single" defaultValue="usd" aria-label="单位">
          <SegmentedToggleGroupItem value="usd">$</SegmentedToggleGroupItem>
          <SegmentedToggleGroupItem value="pct">%</SegmentedToggleGroupItem>
        </SegmentedToggleGroup>
      </GalleryState>
      <GalleryState title="尺寸" code="sm">
        <SegmentedToggleGroup
          type="single"
          segmentSize="sm"
          defaultValue="comfortable"
          aria-label="密度"
        >
          <SegmentedToggleGroupItem value="comfortable">舒适</SegmentedToggleGroupItem>
          <SegmentedToggleGroupItem value="compact">紧凑</SegmentedToggleGroupItem>
        </SegmentedToggleGroup>
      </GalleryState>
    </>
  );
}

function KbdGallery() {
  return (
    <GalleryState title="单键与组合">
      <Kbd>⎋</Kbd>
      <KbdGroup>
        <Kbd>⌘</Kbd>
        <Kbd>K</Kbd>
      </KbdGroup>
    </GalleryState>
  );
}

function SpinnerGallery() {
  return (
    <GalleryState title="默认与放大">
      <Spinner label="加载中" />
      <Spinner className="size-6" label="加载中" />
    </GalleryState>
  );
}

function StatusBadgeGallery() {
  return (
    <>
      <GalleryState title="状态图形" code="glyph">
        {STATUSES.map((status) => (
          <span key={status} className="flex items-center gap-1">
            <StatusDot status={status} />
            <StatusLabel status={status} />
          </span>
        ))}
      </GalleryState>
      <GalleryState title="dot 与自定文案">
        {STATUSES.map((status) => (
          <span key={status} className="flex items-center gap-1">
            <StatusDot status={status} variant="dot" />
            <StatusLabel status={status}>{`状态 ${status}`}</StatusLabel>
          </span>
        ))}
      </GalleryState>
    </>
  );
}

function SpaceTileGallery() {
  return (
    <>
      <GalleryState title="四色">
        {([1, 2, 3, 4] as const).map((tone) => (
          <SpaceTile key={tone} name={`Space ${tone}`} tone={tone} />
        ))}
      </GalleryState>
      <GalleryState title="按名字取色">
        {GALLERY_SPACES.map((name) => (
          <span key={name} className="flex items-center gap-1.5">
            <SpaceTile name={name} />
            {name}
          </span>
        ))}
      </GalleryState>
    </>
  );
}

function UnreadTitleGallery() {
  return (
    <GalleryState title="未读与已读">
      <UnreadTitle unread>claude · sigo 等你处理</UnreadTitle>
      <UnreadTitle unread={false}>codex · 中继 已完成</UnreadTitle>
    </GalleryState>
  );
}

function IconGallery() {
  return (
    <GalleryState title="组件图标">
      <Icon icon={TerminalIcon} className="size-4" aria-hidden="true" />
      <Icon icon={TerminalIcon} className="size-6 text-accent" aria-hidden="true" />
    </GalleryState>
  );
}

function AvatarGallery() {
  return (
    <>
      <GalleryState title="尺寸与回退">
        {(["sm", "default", "lg"] as const).map((size) => (
          <Avatar key={size} size={size}>
            <AvatarFallback>李</AvatarFallback>
          </Avatar>
        ))}
        <Avatar>
          <AvatarImage src={GALLERY_AVATAR_SRC} alt="头像" />
          <AvatarFallback>图</AvatarFallback>
        </Avatar>
      </GalleryState>
      <GalleryState title="角标与分组">
        <Avatar>
          <AvatarFallback>在</AvatarFallback>
          <AvatarBadge />
        </Avatar>
        <AvatarGroup>
          <Avatar>
            <AvatarFallback>A</AvatarFallback>
          </Avatar>
          <Avatar>
            <AvatarFallback>B</AvatarFallback>
          </Avatar>
          <AvatarGroupCount>+3</AvatarGroupCount>
        </AvatarGroup>
      </GalleryState>
    </>
  );
}

function SkeletonGallery() {
  return (
    <GalleryState title="行与块">
      <div className="flex w-80 flex-col gap-2">
        <Skeleton className="h-4 w-3/4" />
        <Skeleton className="h-4 w-1/2" />
        <Skeleton className="h-20 w-full" />
      </div>
    </GalleryState>
  );
}

function ProgressGallery() {
  return (
    <GalleryState title="0 / 40 / 100">
      {[0, 40, 100].map((value) => (
        <div key={value} className="w-60">
          <Progress value={value} aria-label={`进度 ${value}`} />
        </div>
      ))}
    </GalleryState>
  );
}

function SeparatorGallery() {
  return (
    <>
      <GalleryState title="水平">
        <div className="w-80">
          上方
          <Separator className="my-2" />
          下方
        </div>
      </GalleryState>
      <GalleryState title="垂直">
        <div className="flex h-6 items-center gap-2">
          左
          <Separator orientation="vertical" />右
        </div>
      </GalleryState>
    </>
  );
}

function LabelGallery() {
  return (
    <GalleryState title="与输入关联">
      <div className="flex items-center gap-2">
        <input id="gallery-label-input" type="checkbox" />
        <Label htmlFor="gallery-label-input">接收通知</Label>
      </div>
    </GalleryState>
  );
}

export const actionEntries = {
  avatar: {
    covers: [Avatar, AvatarBadge, AvatarFallback, AvatarGroup, AvatarGroupCount, AvatarImage],
    render: AvatarGallery,
  },
  badge: { covers: [Badge, FlatBadge], render: BadgeGallery },
  button: { covers: [Button, FlatButton], render: ButtonGallery },
  "button-group": {
    covers: [ButtonGroup, ButtonGroupSeparator, ButtonGroupText],
    render: ButtonGroupGallery,
  },
  icon: { covers: [Icon], render: IconGallery },
  kbd: { covers: [Kbd, KbdGroup], render: KbdGallery },
  label: { covers: [Label], render: LabelGallery },
  progress: { covers: [Progress], render: ProgressGallery },
  "segmented-toggle-group": {
    covers: [SegmentedToggleGroup, SegmentedToggleGroupItem],
    render: SegmentedToggleGroupGallery,
  },
  separator: { covers: [Separator], render: SeparatorGallery },
  skeleton: { covers: [Skeleton], render: SkeletonGallery },
  "space-tile": { covers: [SpaceTile], render: SpaceTileGallery },
  spinner: { covers: [Spinner], render: SpinnerGallery },
  "status-badge": { covers: [StatusDot, StatusLabel], render: StatusBadgeGallery },
  toggle: { covers: [Toggle], render: ToggleGallery },
  "toggle-group": {
    covers: [ToggleGroup, ToggleGroupItem, FlatToggleGroup],
    render: ToggleGroupGallery,
  },
  "unread-title": { covers: [UnreadTitle], render: UnreadTitleGallery },
} satisfies GalleryGroup;
