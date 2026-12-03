import { InfoIcon, MonitorIcon, PlusIcon, TerminalIcon, TriangleAlertIcon } from "lucide-react";
import { useState } from "react";

import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
  Alert,
  AlertDescription,
  AlertTitle,
  AspectRatio,
  AutoHeight,
  Avatar,
  AvatarFallback,
  Badge,
  Breadcrumb,
  BreadcrumbEllipsis,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
  Button,
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  Carousel,
  CarouselContent,
  CarouselItem,
  CarouselNext,
  CarouselPrevious,
  ChatThread,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
  CommandShortcut,
  DirectionProvider,
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  FlatTabsList,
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
  Pagination,
  PaginationContent,
  PaginationEllipsis,
  PaginationItem,
  PaginationLink,
  PaginationNext,
  PaginationPrevious,
  PaginationRoot,
  PaneCard,
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
  ScrollArea,
  ScrollBar,
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupAction,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInput,
  SidebarInset,
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuLines,
  SidebarMenuSkeleton,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  SidebarProvider,
  SidebarRail,
  SidebarSeparator,
  SidebarTrigger,
  SpaceTile,
  SplitSidebar,
  StatusDot,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  type PaneCardView,
  type RequestOption,
} from "../../ui/index.ts";
import type { GalleryGroup } from "../entry.ts";
import {
  GALLERY_CHAT_ENTRIES,
  GALLERY_REQUEST,
  GALLERY_REQUEST_OPTIONS,
  GALLERY_SPACES,
  GALLERY_TERMINALS,
} from "../fixtures.ts";
import { GalleryBox, GalleryState } from "../gallery-frame.tsx";

const noop = () => undefined;

function AccordionGallery() {
  return (
    <GalleryState title="一项展开、一项收起、一项禁用">
      <GalleryBox wide>
        <Accordion type="single" defaultValue="a" collapsible>
          <AccordionItem value="a">
            <AccordionTrigger>什么是 Space？</AccordionTrigger>
            <AccordionContent>一组相关终端，通常对应一个仓库。</AccordionContent>
          </AccordionItem>
          <AccordionItem value="b">
            <AccordionTrigger>怎么添加手机？</AccordionTrigger>
            <AccordionContent>在设置里扫码。</AccordionContent>
          </AccordionItem>
          <AccordionItem value="c" disabled>
            <AccordionTrigger>暂不可用</AccordionTrigger>
            <AccordionContent>禁用项。</AccordionContent>
          </AccordionItem>
        </Accordion>
      </GalleryBox>
    </GalleryState>
  );
}

function AlertGallery() {
  return (
    <>
      <GalleryState title="default 与 destructive">
        <GalleryBox wide>
          <Alert>
            <InfoIcon aria-hidden="true" />
            <AlertTitle>电脑已连接</AlertTitle>
            <AlertDescription>可以从这台设备查看终端。</AlertDescription>
          </Alert>
        </GalleryBox>
        <GalleryBox wide>
          <Alert variant="destructive" onDismiss={noop} dismissLabel="关闭提示">
            <TriangleAlertIcon aria-hidden="true" />
            <AlertTitle>连接中断</AlertTitle>
            <AlertDescription>中继暂时不可达，正在重试。</AlertDescription>
          </Alert>
        </GalleryBox>
      </GalleryState>
      <GalleryState title="横幅">
        <GalleryBox wide>
          <Alert variant="banner">
            <AlertDescription>新版本可用，重启后生效。</AlertDescription>
          </Alert>
        </GalleryBox>
        <GalleryBox wide>
          <Alert variant="destructive-banner">
            <AlertDescription>这台电脑已离线。</AlertDescription>
          </Alert>
        </GalleryBox>
      </GalleryState>
    </>
  );
}

function AspectRatioGallery() {
  return (
    <GalleryState title="16:9 与 1:1">
      <div className="w-64">
        <AspectRatio ratio={16 / 9} className="rounded-container bg-fill-regular" />
      </div>
      <div className="w-32">
        <AspectRatio ratio={1} className="rounded-container bg-fill-strong" />
      </div>
    </GalleryState>
  );
}

function AutoHeightGallery() {
  return (
    <GalleryState title="包住多行内容">
      <GalleryBox>
        <AutoHeight className="rounded-container border border-line">
          <p className="m-0">第一行说明</p>
          <p className="m-0">第二行说明</p>
        </AutoHeight>
      </GalleryBox>
    </GalleryState>
  );
}

function BreadcrumbGallery() {
  return (
    <GalleryState title="链接、省略、当前页">
      <Breadcrumb>
        <BreadcrumbList>
          <BreadcrumbItem>
            <BreadcrumbLink href="#home">首页</BreadcrumbLink>
          </BreadcrumbItem>
          <BreadcrumbSeparator />
          <BreadcrumbItem>
            <BreadcrumbEllipsis />
          </BreadcrumbItem>
          <BreadcrumbSeparator />
          <BreadcrumbItem>
            <BreadcrumbPage>账号与设备</BreadcrumbPage>
          </BreadcrumbItem>
        </BreadcrumbList>
      </Breadcrumb>
    </GalleryState>
  );
}

function CardGallery() {
  return (
    <GalleryState title="完整卡片">
      <GalleryBox>
        <Card>
          <CardHeader>
            <CardTitle>MacBook Pro</CardTitle>
            <CardDescription>4 个终端 · 在线</CardDescription>
            <CardAction>
              <Badge color="green">在线</Badge>
            </CardAction>
          </CardHeader>
          <CardContent>最近活动：claude · sigo 等你处理。</CardContent>
          <CardFooter>
            <Button variant="outline">打开</Button>
          </CardFooter>
        </Card>
      </GalleryBox>
    </GalleryState>
  );
}

function CarouselGallery() {
  return (
    <GalleryState title="三页，停在第一页">
      <div className="w-80 px-12">
        <Carousel>
          <CarouselContent>
            {["第一页", "第二页", "第三页"].map((label) => (
              <CarouselItem key={label}>
                <div className="grid h-32 place-items-center rounded-container bg-fill-regular">
                  {label}
                </div>
              </CarouselItem>
            ))}
          </CarouselContent>
          <CarouselPrevious />
          <CarouselNext />
        </Carousel>
      </div>
    </GalleryState>
  );
}

function CollapsibleGallery() {
  return (
    <>
      {[true, false].map((open) => (
        <GalleryState key={String(open)} title={open ? "展开" : "收起"}>
          <GalleryBox>
            <Collapsible defaultOpen={open}>
              <CollapsibleTrigger asChild>
                <Button variant="ghost">已完成（2）</Button>
              </CollapsibleTrigger>
              <CollapsibleContent>
                <p className="m-0">zsh · herdr</p>
                <p className="m-0">opencode · 文档</p>
              </CollapsibleContent>
            </Collapsible>
          </GalleryBox>
        </GalleryState>
      ))}
    </>
  );
}

function CommandGallery() {
  return (
    <>
      <GalleryState title="内联列表">
        <GalleryBox>
          <Command className="rounded-container border border-line">
            <CommandInput placeholder="搜索终端" />
            <CommandList>
              <CommandEmpty>没有匹配的终端</CommandEmpty>
              <CommandGroup heading="终端">
                {GALLERY_TERMINALS.map((terminal) => (
                  <CommandItem key={terminal.id}>
                    <TerminalIcon aria-hidden="true" />
                    {terminal.name}
                  </CommandItem>
                ))}
              </CommandGroup>
              <CommandSeparator />
              <CommandGroup heading="动作">
                <CommandItem>
                  <PlusIcon aria-hidden="true" />
                  新建终端
                  <CommandShortcut>⌘T</CommandShortcut>
                </CommandItem>
              </CommandGroup>
            </CommandList>
          </Command>
        </GalleryBox>
      </GalleryState>
      <GalleryState title="无结果">
        <GalleryBox>
          <Command className="rounded-container border border-line">
            <CommandInput placeholder="搜索终端" value="不存在" />
            <CommandList>
              <CommandEmpty>没有匹配的终端</CommandEmpty>
            </CommandList>
          </Command>
        </GalleryBox>
      </GalleryState>
    </>
  );
}

function DirectionGallery() {
  return (
    <>
      {(["ltr", "rtl"] as const).map((dir) => (
        <GalleryState key={dir} title={dir}>
          <DirectionProvider dir={dir}>
            <div dir={dir} className="w-80">
              <Tabs defaultValue="a">
                <TabsList>
                  <TabsTrigger value="a">第一</TabsTrigger>
                  <TabsTrigger value="b">第二</TabsTrigger>
                </TabsList>
                <TabsContent value="a">第一页内容</TabsContent>
              </Tabs>
            </div>
          </DirectionProvider>
        </GalleryState>
      ))}
    </>
  );
}

function EmptyGallery() {
  return (
    <GalleryState title="图标、标题、说明、动作">
      <GalleryBox wide>
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <MonitorIcon aria-hidden="true" />
            </EmptyMedia>
            <EmptyTitle>还没有电脑</EmptyTitle>
            <EmptyDescription>在电脑上运行 sigo login 挂到账号。</EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button variant="accent">查看步骤</Button>
          </EmptyContent>
        </Empty>
      </GalleryBox>
    </GalleryState>
  );
}

function ItemGallery() {
  return (
    <>
      {(["default", "outline", "muted"] as const).map((variant) => (
        <GalleryState key={variant} title={`变体 ${variant}`}>
          <GalleryBox wide>
            <Item variant={variant}>
              <ItemMedia variant="icon">
                <MonitorIcon aria-hidden="true" />
              </ItemMedia>
              <ItemContent>
                <ItemTitle>MacBook Pro</ItemTitle>
                <ItemDescription>4 个终端 · 在线</ItemDescription>
              </ItemContent>
              <ItemActions>
                <Button variant="outline" size="small">
                  打开
                </Button>
              </ItemActions>
            </Item>
          </GalleryBox>
        </GalleryState>
      ))}
      <GalleryState title="分组、页眉页脚、小号">
        <GalleryBox wide>
          <ItemGroup>
            <Item size="sm" variant="outline" role="listitem">
              <ItemHeader>手机</ItemHeader>
              <ItemContent>
                <ItemTitle>iPhone</ItemTitle>
              </ItemContent>
              <ItemFooter>3 分钟前</ItemFooter>
            </Item>
          </ItemGroup>
          <ItemSeparator />
          <ItemGroup>
            <Item size="sm" variant="outline" role="listitem">
              <ItemContent>
                <ItemTitle>iPad</ItemTitle>
              </ItemContent>
            </Item>
          </ItemGroup>
        </GalleryBox>
      </GalleryState>
    </>
  );
}

function PaginationGallery() {
  const [page, setPage] = useState(5);
  return (
    <>
      <GalleryState title="组合件">
        <Pagination total={12} current={page} onPageChange={setPage} />
      </GalleryState>
      <GalleryState title="原件拼装">
        <PaginationRoot>
          <PaginationContent>
            <PaginationItem>
              <PaginationPrevious href="#prev" />
            </PaginationItem>
            <PaginationItem>
              <PaginationLink href="#1">1</PaginationLink>
            </PaginationItem>
            <PaginationItem>
              <PaginationLink href="#2" isActive>
                2
              </PaginationLink>
            </PaginationItem>
            <PaginationItem>
              <PaginationEllipsis />
            </PaginationItem>
            <PaginationItem>
              <PaginationNext href="#next" />
            </PaginationItem>
          </PaginationContent>
        </PaginationRoot>
      </GalleryState>
    </>
  );
}

const PANE_CARD_STATES = ["attention", "active", "idle", "exited"] as const;

function PaneCardGallery() {
  return (
    <>
      {PANE_CARD_STATES.map((status) => (
        <GalleryState key={status} title={`status=${status}`}>
          <div className="flex gap-1.5 bg-surface-ground p-1.5">
            {[true, false].map((focused) => (
              <div key={String(focused)} className="flex h-36 w-80">
                <PaneCard
                  className="flex-1"
                  status={status}
                  focused={focused}
                  title={`${focused ? "SIGO-13" : "SIGO-22"} ${status}`}
                  meta="claude · sigo-13 · feat/sigo-13"
                  view="terminal"
                  menu={
                    <Button size="small" variant="ghost" iconOnly aria-label="窗格菜单">
                      <PlusIcon aria-hidden="true" />
                    </Button>
                  }
                >
                  <code>$ pnpm check</code>
                </PaneCard>
              </div>
            ))}
          </div>
        </GalleryState>
      ))}
      <GalleryState title="失联">
        <div className="flex gap-1.5 bg-surface-ground p-1.5">
          <div className="flex h-36 w-80">
            <PaneCard
              className="flex-1"
              status="idle"
              focused={false}
              offline
              title="东京部署日志"
              meta="vps-tokyo"
            >
              <code>$ tail -f deploy.log</code>
            </PaneCard>
          </div>
        </div>
      </GalleryState>
    </>
  );
}

/** PaneCard 对话视图（SIGO-142）：受控 `view` 换主体（切换在窗格菜单里）；对话里请求卡片取代等你回复条。 */
function PaneCardChatDemo({
  initial,
  chatAvailable,
  options,
}: {
  initial: PaneCardView;
  chatAvailable: boolean;
  options?: readonly RequestOption[] | undefined;
}) {
  const [view, setView] = useState<PaneCardView>(initial);
  return (
    <div className="flex h-155 w-180 bg-surface-ground p-1.5">
      <PaneCard
        className="flex-1"
        status="attention"
        focused
        title="SIGO-13 收尾"
        meta="claude · sigo-13 · feat/sigo-13"
        view={view}
        chatAvailable={chatAvailable}
        chat={
          <ChatThread
            bare
            entries={GALLERY_CHAT_ENTRIES}
            request={{ ...GALLERY_REQUEST, options }}
            onSend={noop}
            onKey={noop}
            onTerminal={() => setView("terminal")}
          />
        }
      >
        <code>$ claude</code>
      </PaneCard>
    </div>
  );
}

function PaneCardChatGallery() {
  return (
    <>
      <GalleryState title="普通终端：对话置灰写原因" code="view=terminal chatAvailable=false">
        <PaneCardChatDemo initial="terminal" chatAvailable={false} />
      </GalleryState>
      <GalleryState title="agent 终端：可切到对话" code="view=terminal chatAvailable=true">
        <PaneCardChatDemo initial="terminal" chatAvailable />
      </GalleryState>
      <GalleryState title="对话视图" code="view=chat requestMode=keys">
        <PaneCardChatDemo initial="chat" chatAvailable />
      </GalleryState>
      <GalleryState title="对话视图" code="view=chat requestMode=options">
        <PaneCardChatDemo initial="chat" chatAvailable options={GALLERY_REQUEST_OPTIONS} />
      </GalleryState>
    </>
  );
}

function ResizableGallery() {
  return (
    <GalleryState title="水平与垂直">
      <div className="h-40 w-96 rounded-container border border-line">
        <ResizablePanelGroup orientation="horizontal">
          <ResizablePanel defaultSize="40%">
            <div className="p-3">左</div>
          </ResizablePanel>
          <ResizableHandle withHandle />
          <ResizablePanel defaultSize="60%">
            <ResizablePanelGroup orientation="vertical">
              <ResizablePanel defaultSize="50%">
                <div className="p-3">右上</div>
              </ResizablePanel>
              <ResizableHandle />
              <ResizablePanel defaultSize="50%">
                <div className="p-3">右下</div>
              </ResizablePanel>
            </ResizablePanelGroup>
          </ResizablePanel>
        </ResizablePanelGroup>
      </div>
    </GalleryState>
  );
}

function ScrollAreaGallery() {
  return (
    <GalleryState title="纵向与横向">
      <ScrollArea className="h-32 w-60 rounded-container border border-line">
        <div className="p-3">
          {Array.from({ length: 12 }, (_, index) => (
            <p key={index} className="m-0">{`第 ${index + 1} 行`}</p>
          ))}
        </div>
      </ScrollArea>
      <ScrollArea className="w-60 rounded-container border border-line whitespace-nowrap">
        <div className="flex gap-2 p-3">
          {GALLERY_TERMINALS.map((terminal) => (
            <Badge key={terminal.id}>{terminal.name}</Badge>
          ))}
        </div>
        <ScrollBar orientation="horizontal" />
      </ScrollArea>
    </GalleryState>
  );
}

function SidebarGallery() {
  return (
    <>
      <GalleryState title="不折叠侧栏 + 内容区">
        <div className="h-96 w-full overflow-hidden rounded-container border border-line">
          <SidebarProvider className="min-h-0">
            <Sidebar collapsible="none">
              <SidebarHeader>
                <SidebarInput placeholder="搜索" aria-label="搜索终端" />
              </SidebarHeader>
              <SidebarSeparator />
              <SidebarContent>
                <SidebarGroup>
                  <SidebarGroupLabel>Spaces</SidebarGroupLabel>
                  <SidebarGroupAction aria-label="新建 Space">
                    <PlusIcon aria-hidden="true" />
                  </SidebarGroupAction>
                  <SidebarGroupContent>
                    <SidebarMenu>
                      {GALLERY_SPACES.map((name, index) => (
                        <SidebarMenuItem key={name}>
                          <SidebarMenuButton isActive={index === 0}>
                            <SpaceTile name={name} />
                            <span>{name}</span>
                          </SidebarMenuButton>
                          <SidebarMenuBadge>{index + 1}</SidebarMenuBadge>
                        </SidebarMenuItem>
                      ))}
                      <SidebarMenuItem>
                        <SidebarMenuButton>
                          <StatusDot status="attention" />
                          <span>claude · sigo</span>
                        </SidebarMenuButton>
                        <SidebarMenuAction aria-label="更多">
                          <PlusIcon aria-hidden="true" />
                        </SidebarMenuAction>
                        <SidebarMenuSub>
                          <SidebarMenuSubItem>
                            <SidebarMenuSubButton href="#worktree" isActive>
                              worktree · 主分支
                            </SidebarMenuSubButton>
                          </SidebarMenuSubItem>
                        </SidebarMenuSub>
                      </SidebarMenuItem>
                      <SidebarMenuItem>
                        <SidebarMenuSkeleton showIcon />
                      </SidebarMenuItem>
                    </SidebarMenu>
                  </SidebarGroupContent>
                </SidebarGroup>
              </SidebarContent>
              <SidebarFooter>
                <SidebarMenuButton>设置</SidebarMenuButton>
              </SidebarFooter>
              <SidebarRail />
            </Sidebar>
            <SidebarInset className="p-3">
              <SidebarTrigger />
              <p>内容区</p>
            </SidebarInset>
          </SidebarProvider>
        </div>
      </GalleryState>
      <FloatingSidebarGallery />
    </>
  );
}

// 决策 0055 的浮起侧栏：半透明圆角面板 + 两行 Bot 行（头像 32、名字 + 最后一句话），选中是圆角 10 的浅灰底。
const GALLERY_BOT_ROWS = [
  { name: "Iris", last: "#43 护栏等你批准", time: "刚刚", waiting: 2 },
  { name: "Sentry 值班", last: "在查 Sentry #88213", time: "2 分钟", waiting: 0 },
  { name: "PR 验收", last: "MacBook 离线 · 排队 2", time: "1 小时", waiting: 0 },
] as const;

function FloatingSidebarGallery() {
  return (
    <GalleryState title="浮起面板 + 两行行" code='variant="floating" size="two-line"'>
      <div className="flex h-96 w-full overflow-hidden rounded-container bg-surface-ground p-2">
        <SidebarProvider className="h-full min-h-0">
          <Sidebar collapsible="none" variant="floating">
            <SidebarHeader>
              <SidebarInput placeholder="搜索" aria-label="搜索 Bot" />
            </SidebarHeader>
            <SidebarContent>
              <SidebarGroup>
                <SidebarGroupLabel>我的 Bot</SidebarGroupLabel>
                <SidebarGroupContent>
                  <SidebarMenu>
                    {GALLERY_BOT_ROWS.map((bot, index) => (
                      <SidebarMenuItem key={bot.name}>
                        <SidebarMenuButton size="two-line" isActive={index === 0}>
                          <Avatar>
                            <AvatarFallback>{bot.name.slice(0, 1)}</AvatarFallback>
                          </Avatar>
                          <SidebarMenuLines
                            title={bot.name}
                            description={bot.last}
                            meta={bot.time}
                            badge={
                              bot.waiting > 0 ? (
                                <Badge color="orange" rounded="full">
                                  {bot.waiting}
                                  <span className="sr-only">个等你处理</span>
                                </Badge>
                              ) : undefined
                            }
                          />
                        </SidebarMenuButton>
                      </SidebarMenuItem>
                    ))}
                  </SidebarMenu>
                </SidebarGroupContent>
              </SidebarGroup>
            </SidebarContent>
          </Sidebar>
          <SidebarInset className="bg-transparent p-3">
            <p>内容区</p>
          </SidebarInset>
        </SidebarProvider>
      </div>
    </GalleryState>
  );
}

function SplitSidebarGallery() {
  return (
    <GalleryState title="上段展开、下段收起">
      {[false, true].map((bottomOpen) => (
        <div
          key={String(bottomOpen)}
          className="flex h-80 w-64 rounded-container bg-surface-ground"
        >
          <SplitSidebar
            aria-label={bottomOpen ? "侧栏（下段展开）" : "侧栏"}
            top={{
              title: "Inbox",
              adornment: <Badge size="sm">2</Badge>,
              content: GALLERY_TERMINALS.map((terminal) => (
                <button
                  key={terminal.id}
                  type="button"
                  className="flex cursor-pointer items-center gap-2 border-0 bg-transparent px-2 text-left text-fg"
                >
                  <StatusDot status={terminal.status} />
                  {terminal.name}
                </button>
              )),
            }}
            bottom={{
              title: "Spaces",
              defaultOpen: bottomOpen,
              content: GALLERY_SPACES.map((name) => (
                <button
                  key={name}
                  type="button"
                  className="flex cursor-pointer items-center gap-2 border-0 bg-transparent px-2 text-left text-fg"
                >
                  <SpaceTile name={name} />
                  {name}
                </button>
              )),
            }}
          />
        </div>
      ))}
    </GalleryState>
  );
}

const TAB_VARIANTS = ["default", "line", "big", "secondary", "third"] as const;

function TabsGallery() {
  return (
    <>
      {TAB_VARIANTS.map((variant) => (
        <GalleryState key={variant} title={`变体 ${variant}`}>
          <Tabs defaultValue="inbox">
            <TabsList variant={variant}>
              <TabsTrigger value="inbox">Inbox</TabsTrigger>
              <TabsTrigger value="spaces">Spaces</TabsTrigger>
              <TabsTrigger value="off" disabled>
                禁用
              </TabsTrigger>
            </TabsList>
            <TabsContent value="inbox">两条等你处理</TabsContent>
          </Tabs>
        </GalleryState>
      ))}
      <GalleryState title="扁平封装与小号" code="FlatTabsList">
        <Tabs defaultValue="a">
          <FlatTabsList>
            <TabsTrigger value="a">全部</TabsTrigger>
            <TabsTrigger value="b">我的</TabsTrigger>
          </FlatTabsList>
          <TabsContent value="a">全部终端</TabsContent>
        </Tabs>
        <Tabs defaultValue="a">
          <TabsList size="sm">
            <TabsTrigger value="a">小号</TabsTrigger>
            <TabsTrigger value="b">标签</TabsTrigger>
          </TabsList>
          <TabsContent value="a">小号内容</TabsContent>
        </Tabs>
      </GalleryState>
    </>
  );
}

export const layoutEntries = {
  accordion: {
    covers: [Accordion, AccordionContent, AccordionItem, AccordionTrigger],
    render: AccordionGallery,
  },
  alert: { covers: [Alert, AlertDescription, AlertTitle], render: AlertGallery },
  "aspect-ratio": { covers: [AspectRatio], render: AspectRatioGallery },
  "auto-height": { covers: [AutoHeight], render: AutoHeightGallery },
  breadcrumb: {
    covers: [
      Breadcrumb,
      BreadcrumbEllipsis,
      BreadcrumbItem,
      BreadcrumbLink,
      BreadcrumbList,
      BreadcrumbPage,
      BreadcrumbSeparator,
    ],
    render: BreadcrumbGallery,
  },
  card: {
    covers: [Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle],
    render: CardGallery,
  },
  carousel: {
    covers: [Carousel, CarouselContent, CarouselItem, CarouselNext, CarouselPrevious],
    render: CarouselGallery,
  },
  collapsible: {
    covers: [Collapsible, CollapsibleContent, CollapsibleTrigger],
    render: CollapsibleGallery,
  },
  command: {
    covers: [
      Command,
      CommandEmpty,
      CommandGroup,
      CommandInput,
      CommandItem,
      CommandList,
      CommandSeparator,
      CommandShortcut,
    ],
    render: CommandGallery,
  },
  direction: { covers: [DirectionProvider], render: DirectionGallery },
  empty: {
    covers: [Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle],
    render: EmptyGallery,
  },
  item: {
    covers: [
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
    ],
    render: ItemGallery,
  },
  pagination: {
    covers: [
      Pagination,
      PaginationContent,
      PaginationEllipsis,
      PaginationItem,
      PaginationLink,
      PaginationNext,
      PaginationPrevious,
      PaginationRoot,
    ],
    render: PaginationGallery,
  },
  "pane-card": { covers: [PaneCard], render: PaneCardGallery },
  "pane-card-chat": { covers: [PaneCard, ChatThread], render: PaneCardChatGallery },
  resizable: {
    covers: [ResizableHandle, ResizablePanel, ResizablePanelGroup],
    render: ResizableGallery,
  },
  "scroll-area": { covers: [ScrollArea, ScrollBar], render: ScrollAreaGallery },
  sidebar: {
    covers: [
      Sidebar,
      SidebarContent,
      SidebarFooter,
      SidebarGroup,
      SidebarGroupAction,
      SidebarGroupContent,
      SidebarGroupLabel,
      SidebarHeader,
      SidebarInput,
      SidebarInset,
      SidebarMenu,
      SidebarMenuAction,
      SidebarMenuBadge,
      SidebarMenuButton,
      SidebarMenuItem,
      SidebarMenuLines,
      SidebarMenuSkeleton,
      SidebarMenuSub,
      SidebarMenuSubButton,
      SidebarMenuSubItem,
      SidebarProvider,
      SidebarRail,
      SidebarSeparator,
      SidebarTrigger,
    ],
    render: SidebarGallery,
  },
  "split-sidebar": { covers: [SplitSidebar], render: SplitSidebarGallery },
  tabs: {
    covers: [Tabs, TabsContent, TabsList, TabsTrigger, FlatTabsList],
    render: TabsGallery,
  },
} satisfies GalleryGroup;
