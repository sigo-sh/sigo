// 「技能」库页（SIGLA-2480，ADR-0307 §11，路由 `/{locale}/bot/skills`）：所有者级整页，与「连接」并列。列表 + New skill + 启用开关；每行点进详情。
// `?bot=<id>`（SIGLA-2482）只看对这个 bot 可见的 skill（bot 编辑入口「Skills · N available」跳过来）；页底「最近活动」= 库状态变化的审计
//（启停 / 可见范围 / 调用方式，含删 bot 致自动停用）；页底容量行（SIGLA-2484，ADR-0307 §3.2：数量与当前内容，物理存储不显示）。
// Import（SIGLA-2486 / 2487）= 粘贴 SKILL.md 或上传 `.md` / `.zip` / `.skill`（选文件或把文件拖到页上），落库停用、不可信，行上 Unverified 徽章；
// Export all（SIGLA-2487）= 全部导出一个 zip。官方 skill（SIGLA-2494）：库里的官方条目单列一组，菜单与空库给「官方目录」。筛选 / 批量随后续票，视觉
// 以设计稿票为准。状态筛选（SIGLA-2479）与 mobile 同一份口径（`skillMatchesLibraryFilter`），官方组同样受筛选。
import { useState, type DragEvent } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { Link, useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { ChevronLeft, Plus, Upload, X } from "lucide-react";

import { useBots, type BotOwnerSession } from "@sigla/bot";
import { ACTIVE_MARKET_DATA_DEMAND, type MarketDataDemand } from "@sigla/shared-kernel";
import { useBotSkills, type SkillLibraryFilter } from "@sigla/skills";
import { skillMatchesLibraryFilter, skillVisibleToBot } from "@sigla/skills/shell";
import { SettingsGroup, SettingsSection } from "@sigla/uikit";
import { Badge } from "@sigla/uikit/ui/badge";
import { Button } from "@sigla/uikit/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@sigla/uikit/ui/empty";
import { Skeleton } from "@sigla/uikit/ui/skeleton";

import { SettingsTemplate } from "@/layout/templates/SettingsTemplate";
import { BotSettingsGate } from "@/pages/bot/settings/BotSettingsPage";
import { useBotTab } from "@/platform/bot/useBotTab";

import { SkillImportDialog } from "./import/SkillImportDialog";
import { SkillActivitySection, SkillUsageRow } from "./library/SkillActivitySection";
import { SkillFilterBar } from "./library/SkillFilterBar";
import { SkillRow } from "./library/SkillRow";
import { OfficialCatalogDialog, OfficialSkillsSection } from "./OfficialSkills";
import { SkillExportButton } from "./SkillExportButton";
import { droppedFile, isFileDrag, readSkillUpload, type SkillUploadSource } from "./skillFiles";
import { SkillLibraryMenu } from "./SkillLibraryMenu";

const DEMAND: MarketDataDemand = ACTIVE_MARKET_DATA_DEMAND;

export function SkillsPage() {
  const { t } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  const tab = useBotTab(DEMAND);
  return (
    <SettingsTemplate title={t`Skills`} data-testid="bot-skills-page">
      <Link
        to="/$locale/bot/settings"
        params={{ locale }}
        className="text-muted-foreground hover:text-foreground text-label flex w-fit items-center gap-1"
      >
        <ChevronLeft className="size-3.5" aria-hidden="true" />
        {t`Bot settings`}
      </Link>
      <p className="text-muted-foreground text-body-lg">
        {t`Methods your bots read and follow when a task matches what a skill is for. Skills never give a bot new permissions.`}
      </p>
      <BotSettingsGate tab={tab} render={(session) => <SkillsBody session={session} />} />
    </SettingsTemplate>
  );
}

function SkillsBody({ session }: { readonly session: BotOwnerSession }) {
  const { t } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  const { bot: botFilter } = useSearch({ from: "/$locale/bot_/skills" });
  const navigate = useNavigate();
  const [importing, setImporting] = useState(false);
  const [browsingOfficial, setBrowsingOfficial] = useState(false);
  // 拖到库页上的文件：打开导入对话框并带着它预览（ADR-0307 §11「web 与桌面支持拖放导入」）
  const [dropped, setDropped] = useState<SkillUploadSource | null>(null);
  const [dragging, setDragging] = useState(false);
  const [filter, setFilter] = useState<SkillLibraryFilter>("all");
  const onDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (importing || !isFileDrag(event.dataTransfer)) return;
    event.preventDefault();
    setDragging(true);
  };
  const onDrop = async (event: DragEvent<HTMLDivElement>) => {
    if (importing || !isFileDrag(event.dataTransfer)) return;
    event.preventDefault();
    setDragging(false);
    const file = droppedFile(event.dataTransfer);
    if (file === null) return;
    setDropped(await readSkillUpload(file));
    setImporting(true);
  };
  const skills = useBotSkills(session, DEMAND);
  const bots = useBots(session, DEMAND);
  const allBots = bots.data ?? [];
  const filterBot =
    botFilter === undefined ? null : (allBots.find((bot) => bot.botId === botFilter) ?? null);
  const nowMs = skills.dataUpdatedAt;
  const listed = skills.data?.filter(
    (skill) =>
      (botFilter === undefined || skillVisibleToBot(skill, botFilter)) &&
      skillMatchesLibraryFilter(skill, filter, nowMs),
  );
  return (
    <div
      className={
        dragging ? "rounded-container outline-primary outline-2 outline-dashed" : undefined
      }
      role="region"
      aria-label={t`Your skills`}
      data-testid="bot-skills-drop"
      onDragOver={onDragOver}
      onDragLeave={() => setDragging(false)}
      onDrop={(event) => void onDrop(event)}
    >
      <SettingsSection
        title={t`Your skills`}
        actions={
          <div className="flex items-center gap-2">
            {(skills.data?.length ?? 0) > 0 && <SkillExportButton session={session} />}
            <Button
              variant="secondary"
              size="small"
              leftIcon={<Upload />}
              data-testid="bot-skills-import"
              onClick={() => {
                setDropped(null);
                setImporting(true);
              }}
            >
              {t`Import`}
            </Button>
            <Button variant="primary" size="small" leftIcon={<Plus />} asChild>
              <Link to="/$locale/bot/skills/new" params={{ locale }} data-testid="bot-skills-new">
                {t`New skill`}
              </Link>
            </Button>
            <SkillLibraryMenu
              session={session}
              onBrowseOfficial={() => setBrowsingOfficial(true)}
            />
          </div>
        }
      >
        {botFilter !== undefined && (
          <div className="flex items-center gap-2" data-testid="bot-skills-filter">
            <Badge variant="secondary">
              {filterBot === null ? (
                <Trans>Visible to one bot</Trans>
              ) : (
                <FilterBotName name={filterBot.name} />
              )}
            </Badge>
            <Button
              variant="ghost"
              size="small"
              iconOnly
              aria-label={t`Show all skills`}
              data-testid="bot-skills-filter-clear"
              onClick={() =>
                void navigate({ to: "/$locale/bot/skills", params: { locale }, search: {} })
              }
            >
              <X />
            </Button>
          </div>
        )}
        <SkillFilterBar value={filter} onChange={setFilter} />
        {listed === undefined ? (
          skills.isError ? (
            <p className="text-muted-foreground text-body" role="alert">
              {t`Couldn’t reach Bot. Check your connection and try again.`}
            </p>
          ) : (
            <Skeleton className="h-24 w-full" />
          )
        ) : listed.length === 0 ? (
          <Empty data-testid="bot-skills-empty">
            <EmptyHeader>
              <EmptyTitle>
                {(skills.data?.length ?? 0) > 0 && filter !== "all"
                  ? t`No skills match this filter.`
                  : botFilter === undefined
                    ? t`No skills yet`
                    : t`No skills for this bot`}
              </EmptyTitle>
              <EmptyDescription>
                {t`Write down how you want a recurring task done, like your morning brief or a risk check. Your bots read it when a task matches.`}
              </EmptyDescription>
            </EmptyHeader>
            <Button
              variant="secondary"
              size="small"
              data-testid="bot-skills-browse-official"
              onClick={() => setBrowsingOfficial(true)}
            >
              {t`Browse official skills`}
            </Button>
          </Empty>
        ) : (
          <SettingsGroup>
            {listed.map((skill) => (
              <SkillRow key={skill.skillId} session={session} skill={skill} bots={allBots} />
            ))}
          </SettingsGroup>
        )}
      </SettingsSection>
      <OfficialSkillsSection
        session={session}
        botFilter={botFilter}
        filter={filter}
        nowMs={nowMs}
      />
      <SkillActivitySection session={session} bots={allBots} />
      <SkillUsageRow session={session} />
      <OfficialCatalogDialog
        session={session}
        open={browsingOfficial}
        onOpenChange={setBrowsingOfficial}
      />
      <SkillImportDialog
        session={session}
        open={importing}
        onOpenChange={setImporting}
        initialUpload={dropped}
      />
    </div>
  );
}

function FilterBotName({ name }: { readonly name: string }) {
  return <Trans>Visible to {name}</Trans>;
}
