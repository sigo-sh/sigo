// Skill 详情整页（SIGLA-2482，ADR-0307 §11，路由 `/{locale}/bot/skills/$skillId`）：Overview tab = 库状态段——启用、可见范围（只在这里改）、
// 调用方式，与只读的需要的连接，目录描述与来源与信任面板（SIGLA-2486；派生自与按来源追查 SIGLA-2491），末尾危险区硬删（SIGLA-2485）与
// 级联撤销（SIGLA-2491）；History tab（SIGLA-2484）= 版本历史、
// View / Compare / Restore / Undo。内容在编辑页改。Content tab、引用它的 Routine 随后续票；视觉以设计稿票为准。
// 库状态不出版本、只影响下一 Run 的目录；每项变化写所有者级审计（库页最近活动）。顶部 Export（SIGLA-2487）单个导出当前版本。
import { useState } from "react";
import { useLingui } from "@lingui/react/macro";
import { Link, useParams, useSearch } from "@tanstack/react-router";
import { AlarmClock, ChevronLeft, Pencil } from "lucide-react";

import { useBots, type BotOwnerSession, type BotView } from "@sigla/bot";
import { ACTIVE_MARKET_DATA_DEMAND, type MarketDataDemand } from "@sigla/shared-kernel";
import { useBotSkill, useSetBotSkillState, type SkillDetail } from "@sigla/skills";
import {
  officialKeyOfSkillId,
  skillDisplayLabel,
  skillNeedsCatalogDescription,
  skillVisibleToBot,
} from "@sigla/skills/shell";
import { SettingsGroup, SettingsSection } from "@sigla/uikit";
import { Badge } from "@sigla/uikit/ui/badge";
import { Button } from "@sigla/uikit/ui/button";
import { Skeleton } from "@sigla/uikit/ui/skeleton";
import { Switch } from "@sigla/uikit/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@sigla/uikit/ui/tabs";

import { SettingsTemplate } from "@/layout/templates/SettingsTemplate";
import { BotSettingsGate } from "@/pages/bot/settings/BotSettingsPage";
import { scheduleSkillSearch } from "@/platform/bot/thread/scheduleSkill";
import { useBotTab } from "@/platform/bot/useBotTab";

import { SkillHistoryTab } from "./history/SkillHistoryTab";
import { OfficialSkillDetail } from "./OfficialSkillDetail";
import { SkillDeleteSection } from "./SkillDeleteSection";
import { SkillExportButton } from "./SkillExportButton";
import { InvocationSection, ScopeSection } from "./SkillStateFields";
import {
  SkillCatalogDescriptionSection,
  SkillEnableDialog,
  SkillProvenanceSection,
} from "./SkillTrustSection";
import { useConnectorTitles } from "./useConnectorOptions";

const DEMAND: MarketDataDemand = ACTIVE_MARKET_DATA_DEMAND;

export function SkillDetailPage() {
  const { t } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  const { skillId } = useParams({ from: "/$locale/bot_/skills_/$skillId" });
  const tab = useBotTab(DEMAND);
  return (
    <SettingsTemplate title={t`Skill`} data-testid="bot-skill-detail-page">
      <Link
        to="/$locale/bot/skills"
        params={{ locale }}
        className="text-muted-foreground hover:text-foreground text-label flex w-fit items-center gap-1"
      >
        <ChevronLeft className="size-3.5" aria-hidden="true" />
        {t`Skills`}
      </Link>
      <BotSettingsGate
        tab={tab}
        render={(session) => <SkillDetailBody session={session} skillId={skillId} />}
      />
    </SettingsTemplate>
  );
}

function SkillDetailBody({
  session,
  skillId,
}: {
  readonly session: BotOwnerSession;
  readonly skillId: string;
}) {
  // 官方引用条目（SIGLA-2494）：id = `official-<key>`，另一套详情（只有库状态 + 复制为我的）
  const officialKey = officialKeyOfSkillId(skillId);
  return officialKey === null ? (
    <OwnedSkillDetailBody session={session} skillId={skillId} />
  ) : (
    <OfficialSkillDetail session={session} officialKey={officialKey} />
  );
}

function OwnedSkillDetailBody({
  session,
  skillId,
}: {
  readonly session: BotOwnerSession;
  readonly skillId: string;
}) {
  const { t } = useLingui();
  const skill = useBotSkill(session, skillId, DEMAND);
  const bots = useBots(session, DEMAND);
  if (skill.data !== undefined && bots.data !== undefined) {
    return <SkillOverview session={session} skill={skill.data} bots={bots.data} />;
  }
  if (skill.isError || bots.isError) {
    return (
      <p className="text-muted-foreground text-body" role="alert">
        {t`Couldn’t load this skill. Check your connection and try again.`}
      </p>
    );
  }
  return <Skeleton className="h-96 w-full" />;
}

function SkillOverview({
  session,
  skill,
  bots,
}: {
  readonly session: BotOwnerSession;
  readonly skill: SkillDetail;
  readonly bots: readonly BotView[];
}) {
  const { t } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  const label = skillDisplayLabel(skill);
  // 自写回执的「View history」带 `?tab=history` 直接打开版本历史（SIGLA-2489）
  const { tab: initialTab } = useSearch({ from: "/$locale/bot_/skills_/$skillId" });
  return (
    <div className="flex flex-col gap-6" data-testid="bot-skill-detail">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <h2 className="text-heading flex items-center gap-2 font-medium">
            <span className="truncate">{label}</span>
            {!skill.enabled && <Badge variant="secondary">{t`Disabled`}</Badge>}
            {skill.locked && <Badge variant="secondary">{t`Locked`}</Badge>}
            {skill.trust === "untrusted" && (
              <Badge variant="secondary" color="orange" data-testid="bot-skill-detail-unverified">
                {t`Unverified`}
              </Badge>
            )}
          </h2>
          <span className="text-muted-foreground text-label">
            {`${skill.name} · v${String(skill.currentVersion)}`}
          </span>
          <p className="text-body">{skill.description}</p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <CreateRoutineButton skill={skill} bots={bots} />
          <SkillExportButton
            session={session}
            skill={{ skillId: skill.skillId, name: skill.name }}
          />
          <Button variant="secondary" size="small" leftIcon={<Pencil />} asChild>
            <Link
              to="/$locale/bot/skills/$skillId/edit"
              params={{ locale, skillId: skill.skillId }}
              data-testid="bot-skill-detail-edit"
            >
              {t`Edit`}
            </Link>
          </Button>
        </div>
      </div>

      <Tabs defaultValue={initialTab ?? "overview"}>
        <TabsList variant="line">
          <TabsTrigger value="overview" data-testid="bot-skill-tab-overview">
            {t`Overview`}
          </TabsTrigger>
          <TabsTrigger value="history" data-testid="bot-skill-tab-history">
            {t`History`}
          </TabsTrigger>
        </TabsList>
        <TabsContent value="overview" className="flex flex-col gap-6">
          <SkillOverviewTab session={session} skill={skill} bots={bots} />
        </TabsContent>
        <TabsContent value="history">
          <SkillHistoryTab session={session} skill={skill} />
        </TabsContent>
      </Tabs>
    </div>
  );
}

/**
 * 「Create a Routine with it」（ADR-0307 §9.5，SIGLA-2492；ADR-0370 §6）：打开能看见它的第一个 bot 的线程，
 * 只预填 task 文案并点名这份 skill；没有能看见它的 bot（停用 / 指定集合为空）不给。
 */
function CreateRoutineButton({
  skill,
  bots,
}: {
  readonly skill: SkillDetail;
  readonly bots: readonly BotView[];
}) {
  const { t, i18n } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  const bot = skill.enabled ? bots.find((item) => skillVisibleToBot(skill, item.botId)) : undefined;
  if (bot === undefined) return null;
  return (
    <Button variant="secondary" size="small" leftIcon={<AlarmClock />} asChild>
      <Link
        to="/$locale/bot/$botId"
        params={{ locale, botId: bot.botId }}
        search={scheduleSkillSearch(i18n, {
          // 用 name 点名：`read_skill` 入参与目录列的都是 name；name 为空才退回标题
          label: skill.name !== "" ? skill.name : (skill.title ?? ""),
        })}
        data-testid="bot-skill-detail-create-routine"
      >
        {t`Create a Routine with it`}
      </Link>
    </Button>
  );
}

function SkillOverviewTab({
  session,
  skill,
  bots,
}: {
  readonly session: BotOwnerSession;
  readonly skill: SkillDetail;
  readonly bots: readonly BotView[];
}) {
  const { t } = useLingui();
  const setState = useSetBotSkillState(session);
  const [enabling, setEnabling] = useState(false);
  // 引用它的 Routine（§9.4）：停用开关与可见范围编辑器列「这些 Routine 将不再运行」
  const change = (patch: Parameters<typeof setState.mutate>[0]["patch"]) =>
    setState.mutate({ skillId: skill.skillId, patch });
  return (
    <>
      <SettingsSection title={t`Status`}>
        <SettingsGroup>
          <div className="flex items-center justify-between gap-3 px-4 py-3">
            <span className="flex flex-col gap-0.5">
              <span className="text-body">{t`Enabled`}</span>
              <span className="text-muted-foreground text-label">
                {t`Disabled skills stay in your library but no bot sees them.`}
              </span>
            </span>
            <Switch
              size="md"
              aria-label={t`Enabled`}
              data-testid="bot-skill-detail-enabled"
              checked={skill.enabled}
              disabled={setState.isPending}
              onCheckedChange={(enabled) =>
                // 不可信且没有目录描述（§5.3）：先写目录描述再一并启用
                enabled && skillNeedsCatalogDescription(skill)
                  ? setEnabling(true)
                  : change({ enabled })
              }
            />
          </div>
          {/* 锁定（§8，SIGLA-2489）：bot 的 save_skill 一律 skill_locked、不出卡；所有者自己照常改。库状态，不出版本，记审计 */}
          <div className="flex items-center justify-between gap-3 px-4 py-3">
            <span className="flex flex-col gap-0.5">
              <span className="text-body">{t`Locked`}</span>
              <span className="text-muted-foreground text-label">
                {t`Bots can’t change a locked skill. You can still edit it yourself.`}
              </span>
            </span>
            <Switch
              size="md"
              aria-label={t`Locked`}
              data-testid="bot-skill-detail-locked"
              checked={skill.locked}
              disabled={setState.isPending}
              onCheckedChange={(locked) => change({ locked })}
            />
          </div>
        </SettingsGroup>
        <SkillEnableDialog
          session={session}
          skill={skill}
          open={enabling}
          onOpenChange={setEnabling}
        />
      </SettingsSection>

      <SkillCatalogDescriptionSection session={session} skill={skill} />

      <ScopeSection
        scoped={skill}
        bots={bots}
        saving={setState.isPending}
        onSave={(scope, onSaved) =>
          setState.mutate({ skillId: skill.skillId, patch: { scope } }, { onSuccess: onSaved })
        }
      />

      <InvocationSection
        value={skill.invocation}
        disabled={setState.isPending}
        onChange={(invocation) => change({ invocation })}
      />

      <RequiredConnectionsSection session={session} skill={skill} />

      <SkillProvenanceSection session={session} skill={skill} />

      <SkillDeleteSection session={session} skill={skill} />
    </>
  );
}

/** 需要的连接（只读；在编辑页改，出新版本）：某个 bot 在这些 connector 上没达到声明级别的授予时，这个 bot 看不到它。 */
function RequiredConnectionsSection({
  session,
  skill,
}: {
  readonly session: BotOwnerSession;
  readonly skill: SkillDetail;
}) {
  const { t } = useLingui();
  const titleOf = useConnectorTitles(session, DEMAND);
  return (
    <SettingsSection title={t`Required connections`}>
      <p className="text-muted-foreground text-label">
        {t`A bot only sees this skill if it has at least this access to each connection. Skills never change what a bot can access.`}
      </p>
      <SettingsGroup>
        {skill.requiredConnections.length === 0 ? (
          <div className="text-muted-foreground text-label px-4 py-3">{t`None`}</div>
        ) : (
          skill.requiredConnections.map((item) => (
            <div
              key={item.connector}
              className="flex items-center justify-between gap-3 px-4 py-3"
              data-testid={`bot-skill-required-${item.connector}`}
            >
              <span className="text-body">{titleOf(item.connector)}</span>
              <span className="text-muted-foreground text-label">
                {item.level === "write" ? t`Read and write` : t`Read`}
              </span>
            </div>
          ))
        )}
      </SettingsGroup>
    </SettingsSection>
  );
}
