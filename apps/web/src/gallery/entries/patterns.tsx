import { MonitorIcon, SearchIcon, SmartphoneIcon } from "lucide-react";
import { useState } from "react";

import {
  Badge,
  Button,
  DataTable,
  DataTableSortButton,
  EmptyState,
  FilterBar,
  FilterBarItem,
  Input,
  ListRow,
  ListRowGroup,
  PageHeader,
  Panel,
  SettingsChoiceCard,
  SettingsChoiceGroup,
  SettingsGroup,
  SettingsRow,
  SettingsSection,
  SpaceTile,
  StatusDot,
  StatusLabel,
  Switch,
  type DataTableColumn,
} from "../../ui/index.ts";
import type { GalleryGroup } from "../entry.ts";
import { GALLERY_DEVICES, GALLERY_TERMINALS, type GalleryTerminal } from "../fixtures.ts";
import { GalleryBox, GalleryState } from "../gallery-frame.tsx";

const TERMINAL_COLUMNS: readonly DataTableColumn<GalleryTerminal>[] = [
  {
    id: "name",
    header: (
      <DataTableSortButton direction="asc" aria-label="按名称排序">
        名称
      </DataTableSortButton>
    ),
    cell: (terminal) => terminal.name,
  },
  {
    id: "space",
    header: "Space",
    cell: (terminal) => (
      <span className="flex items-center gap-1.5">
        <SpaceTile name={terminal.space} />
        {terminal.space}
      </span>
    ),
  },
  {
    id: "status",
    header: "状态",
    cell: (terminal) => <StatusLabel status={terminal.status} />,
  },
  {
    id: "updated",
    header: (
      <DataTableSortButton direction={null} align="end" aria-label="按更新时间排序">
        更新
      </DataTableSortButton>
    ),
    cell: (terminal) => terminal.updated,
    numeric: true,
  },
];

function DataTableGallery() {
  return (
    <>
      {(["default", "dense"] as const).map((density) => (
        <GalleryState key={density} title={`表格 ${density}`}>
          <GalleryBox wide>
            <DataTable
              aria-label={`终端 ${density}`}
              layout="table"
              density={density}
              columns={TERMINAL_COLUMNS}
              data={GALLERY_TERMINALS}
              getRowKey={(terminal) => terminal.id}
            />
          </GalleryBox>
        </GalleryState>
      ))}
      <GalleryState title="卡片布局">
        <GalleryBox wide>
          <DataTable
            aria-label="终端卡片"
            layout="card"
            cardColumns={2}
            columns={TERMINAL_COLUMNS}
            data={GALLERY_TERMINALS.slice(0, 2)}
            getRowKey={(terminal) => terminal.id}
          />
        </GalleryBox>
      </GalleryState>
      <GalleryState title="空数据">
        <GalleryBox wide>
          <DataTable
            aria-label="空表"
            layout="table"
            columns={TERMINAL_COLUMNS}
            data={[]}
            getRowKey={(terminal) => terminal.id}
            emptyState="还没有终端"
          />
        </GalleryBox>
      </GalleryState>
    </>
  );
}

function EmptyStateGallery() {
  return (
    <GalleryState title="图标、正文、动作">
      <GalleryBox wide>
        <EmptyState
          icon={<MonitorIcon aria-hidden="true" />}
          action={<Button variant="accent">添加电脑</Button>}
        >
          还没有挂到账号的电脑。
        </EmptyState>
      </GalleryBox>
    </GalleryState>
  );
}

function FilterBarGallery() {
  const [value, setValue] = useState("all");
  return (
    <GalleryState title="选中、未选、禁用、右侧插槽">
      <GalleryBox wide>
        <FilterBar
          aria-label="电脑筛选"
          value={value}
          onValueChange={setValue}
          end={
            <Input
              size="sm"
              leftIcon={<SearchIcon aria-hidden="true" />}
              placeholder="搜索"
              aria-label="搜索电脑"
            />
          }
        >
          <FilterBarItem value="all">全部</FilterBarItem>
          <FilterBarItem value="online">在线</FilterBarItem>
          <FilterBarItem value="offline" disabled>
            离线
          </FilterBarItem>
        </FilterBar>
      </GalleryBox>
    </GalleryState>
  );
}

function ListRowGallery() {
  return (
    <GalleryState title="普通、选中、可点链接">
      <GalleryBox wide>
        <ListRowGroup>
          {GALLERY_TERMINALS.slice(0, 2).map((terminal, index) => (
            <ListRow
              key={terminal.id}
              leading={<StatusDot status={terminal.status} />}
              title={terminal.name}
              description={terminal.space}
              trailing={<span className="text-fg-muted">{terminal.updated}</span>}
              selected={index === 1}
            />
          ))}
          <ListRow asChild title="打开设置" description="链接行">
            <a href="#settings">打开设置</a>
          </ListRow>
        </ListRowGroup>
      </GalleryBox>
    </GalleryState>
  );
}

function PageHeaderGallery() {
  return (
    <GalleryState title="标题、副标题、动作、工具栏">
      <GalleryBox wide>
        <PageHeader
          title="我的电脑"
          subtitle="3 台设备"
          leading={<MonitorIcon aria-hidden="true" />}
          actions={<Button variant="accent">添加电脑</Button>}
          toolbar={<Badge color="green">全部在线</Badge>}
        />
      </GalleryBox>
    </GalleryState>
  );
}

function PanelGallery() {
  return (
    <GalleryState title="带标题与动作、无内边距">
      <GalleryBox>
        <Panel title="设备" actions={<Button size="small">管理</Button>}>
          3 台设备已连接。
        </Panel>
      </GalleryBox>
      <GalleryBox>
        <Panel flush title="终端">
          <ListRowGroup>
            <ListRow title="claude · sigo" />
          </ListRowGroup>
        </Panel>
      </GalleryBox>
    </GalleryState>
  );
}

function SettingsGallery() {
  return (
    <GalleryState title="小节、行、单选卡">
      <GalleryBox wide>
        <SettingsSection
          title="外观"
          description="只影响这台设备。"
          actions={<Button size="small">恢复默认</Button>}
        >
          <SettingsChoiceGroup aria-label="主题" defaultValue="dark">
            {(["system", "light", "dark"] as const).map((value) => (
              <SettingsChoiceCard
                key={value}
                value={value}
                preview={<div className="h-12 rounded-control bg-fill-regular" />}
              >
                {value === "system" ? "跟随系统" : value === "light" ? "浅色" : "深色"}
              </SettingsChoiceCard>
            ))}
          </SettingsChoiceGroup>
          <SettingsGroup>
            <SettingsRow
              label="完成后通知"
              description="终端等你处理时推送"
              htmlFor="gallery-settings-notify"
            >
              <Switch id="gallery-settings-notify" defaultChecked />
            </SettingsRow>
            {GALLERY_DEVICES.map((device) => (
              <SettingsRow
                key={device.id}
                label={device.name}
                description={device.kind}
                leading={
                  device.kind === "电脑" ? (
                    <MonitorIcon aria-hidden="true" />
                  ) : (
                    <SmartphoneIcon aria-hidden="true" />
                  )
                }
              >
                {device.lastSeen}
              </SettingsRow>
            ))}
          </SettingsGroup>
        </SettingsSection>
      </GalleryBox>
    </GalleryState>
  );
}

export const patternEntries = {
  "data-table": { covers: [DataTable, DataTableSortButton], render: DataTableGallery },
  "empty-state": { covers: [EmptyState], render: EmptyStateGallery },
  "filter-bar": { covers: [FilterBar, FilterBarItem], render: FilterBarGallery },
  "list-row": { covers: [ListRow, ListRowGroup], render: ListRowGallery },
  "page-header": { covers: [PageHeader], render: PageHeaderGallery },
  panel: { covers: [Panel], render: PanelGallery },
  settings: {
    covers: [SettingsChoiceCard, SettingsChoiceGroup, SettingsGroup, SettingsRow, SettingsSection],
    render: SettingsGallery,
  },
} satisfies GalleryGroup;
