// 官方条目详情（SIGLA-2494，ADR-0307 §10 / §11，路由同 `/{locale}/bot/skills/official-<key>`）：只有启停 / 可见范围 / 调用方式 +「跟随最新版本」+
// 「Copy to my skills」（复制后进编辑器）+「Remove from library」；无 Edit、无 History、无 Export。Content tab 只读显示平台最新版正文。
// 已下线：顶部 Retired 横幅，只留复制与移除。视觉以设计稿票为准。
import { Trans, useLingui } from "@lingui/react/macro";
import { useNavigate, useParams } from "@tanstack/react-router";
import { Copy, Trash2 } from "lucide-react";

import { useBots, type BotOwnerSession, type BotView } from "@sigla/bot";
import { parseChatMarkdown } from "@sigla/chat-kernel";
import { ACTIVE_MARKET_DATA_DEMAND, type MarketDataDemand } from "@sigla/shared-kernel";
import {
  useBotOfficialSkillContent,
  useBotOfficialSkills,
  useCopyOfficialSkill,
  useRemoveOfficialSkill,
  useSetOfficialSkillState,
  type OfficialSkillEntry,
} from "@sigla/skills";
import { SettingsGroup, SettingsSection } from "@sigla/uikit";
import { Badge } from "@sigla/uikit/ui/badge";
import { Button } from "@sigla/uikit/ui/button";
import { Skeleton } from "@sigla/uikit/ui/skeleton";
import { toast } from "@sigla/uikit/ui/sonner";
import { Switch } from "@sigla/uikit/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@sigla/uikit/ui/tabs";
import { RichText } from "@sigla/widgets/chat";

import { officialSkillCopyOf } from "@/platform/bot/officialSkillCopy";

import { InvocationSection, ScopeSection } from "./SkillStateFields";

const DEMAND: MarketDataDemand = ACTIVE_MARKET_DATA_DEMAND;

export function OfficialSkillDetail({
  session,
  officialKey,
}: {
  readonly session: BotOwnerSession;
  readonly officialKey: string;
}) {
  const { t } = useLingui();
  const official = useBotOfficialSkills(session, DEMAND);
  const bots = useBots(session, DEMAND);
  if (official.data !== undefined && bots.data !== undefined) {
    const entry = official.data.find((item) => item.key === officialKey);
    if (entry === undefined) {
      return (
        <p className="text-muted-foreground text-body" data-testid="bot-official-skill-missing">
          {t`This official skill isn’t in your library. Add it from the official skills list.`}
        </p>
      );
    }
    return <OfficialSkillOverview session={session} entry={entry} bots={bots.data} />;
  }
  if (official.isError || bots.isError) {
    return (
      <p className="text-muted-foreground text-body" role="alert">
        {t`Couldn’t load this skill. Check your connection and try again.`}
      </p>
    );
  }
  return <Skeleton className="h-96 w-full" />;
}

function OfficialSkillOverview({
  session,
  entry,
  bots,
}: {
  readonly session: BotOwnerSession;
  readonly entry: OfficialSkillEntry;
  readonly bots: readonly BotView[];
}) {
  const { t, i18n } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  const navigate = useNavigate();
  const copy = officialSkillCopyOf(entry.key);
  const title = copy === null ? entry.key : i18n._(copy.title);
  const copySkill = useCopyOfficialSkill(session);
  const remove = useRemoveOfficialSkill(session);
  const version = String(entry.latestVersion);
  const onCopy = () =>
    copySkill.mutate(
      { key: entry.key, title },
      {
        // 复制后进编辑器（§10）：所有者在自己的副本上改
        onSuccess: (skill) =>
          void navigate({
            to: "/$locale/bot/skills/$skillId/edit",
            params: { locale, skillId: skill.skillId },
          }),
        onError: () => toast.error(t`Couldn’t copy. Check your connection and try again.`),
      },
    );
  const onRemove = () =>
    remove.mutate(entry.key, {
      onSuccess: () => void navigate({ to: "/$locale/bot/skills", params: { locale } }),
      onError: () => toast.error(t`Couldn’t remove. Check your connection and try again.`),
    });
  return (
    <div className="flex flex-col gap-6" data-testid="bot-official-skill-detail">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <h2 className="text-heading flex items-center gap-2 font-medium">
            <span className="truncate">{title}</span>
            <Badge variant="secondary">{t`Official`}</Badge>
            {entry.retired ? (
              <Badge variant="secondary" color="orange">
                {t`Retired`}
              </Badge>
            ) : (
              !entry.enabled && <Badge variant="secondary">{t`Disabled`}</Badge>
            )}
          </h2>
          <span className="text-muted-foreground text-label">
            {`${entry.key} · `}
            <Trans>Follows the latest version (v{version})</Trans>
          </span>
          {copy !== null && <p className="text-body">{i18n._(copy.summary)}</p>}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Button
            variant="secondary"
            size="small"
            leftIcon={<Copy />}
            loading={copySkill.isPending}
            onClick={onCopy}
            data-testid="bot-official-skill-copy"
          >
            {t`Copy to my skills`}
          </Button>
        </div>
      </div>

      {entry.retired && (
        <p
          className="text-warning text-label"
          role="status"
          data-testid="bot-official-skill-retired"
        >
          {t`Sigla retired this skill. Bots no longer use it and routines that reference it don’t run. You can still copy it to your skills.`}
        </p>
      )}

      <Tabs defaultValue="overview">
        <TabsList variant="line">
          <TabsTrigger value="overview" data-testid="bot-skill-tab-overview">
            {t`Overview`}
          </TabsTrigger>
          <TabsTrigger value="content" data-testid="bot-skill-tab-content">
            {t`Content`}
          </TabsTrigger>
        </TabsList>
        <TabsContent value="overview" className="flex flex-col gap-6">
          {!entry.retired && <OfficialStateSections session={session} entry={entry} bots={bots} />}
          <SettingsSection title={t`Remove from library`}>
            <p className="text-muted-foreground text-label">
              {t`Bots stop using it. Your copies stay. You can add it back from the official skills list.`}
            </p>
            <div>
              <Button
                variant="destructive"
                size="small"
                leftIcon={<Trash2 />}
                loading={remove.isPending}
                onClick={onRemove}
                data-testid="bot-official-skill-remove"
              >
                {t`Remove from library`}
              </Button>
            </div>
          </SettingsSection>
        </TabsContent>
        <TabsContent value="content">
          <OfficialSkillContent session={session} officialKey={entry.key} />
        </TabsContent>
      </Tabs>
    </div>
  );
}

function OfficialStateSections({
  session,
  entry,
  bots,
}: {
  readonly session: BotOwnerSession;
  readonly entry: OfficialSkillEntry;
  readonly bots: readonly BotView[];
}) {
  const { t } = useLingui();
  const setState = useSetOfficialSkillState(session);
  // 引用它的 Routine（§9.4）：停用开关与可见范围编辑器列「这些 Routine 将不再运行」
  const change = (patch: Parameters<typeof setState.mutate>[0]["patch"], onSaved?: () => void) =>
    setState.mutate(
      { key: entry.key, patch },
      {
        ...(onSaved === undefined ? {} : { onSuccess: onSaved }),
        onError: () => toast.error(t`Couldn’t save. Check your connection and try again.`),
      },
    );
  return (
    <>
      <SettingsSection title={t`Status`}>
        <SettingsGroup>
          <div className="flex items-center justify-between gap-3 px-4 py-3">
            <span className="flex flex-col gap-0.5">
              <span className="text-body">{t`Enabled`}</span>
              <span className="text-muted-foreground text-label">
                {t`Official skills follow the latest version from Sigla. Copy it to your skills to change it.`}
              </span>
            </span>
            <Switch
              size="md"
              aria-label={t`Enabled`}
              data-testid="bot-official-skill-enabled"
              checked={entry.enabled}
              disabled={setState.isPending}
              onCheckedChange={(enabled) => change({ enabled })}
            />
          </div>
        </SettingsGroup>
      </SettingsSection>
      <ScopeSection
        scoped={entry}
        bots={bots}
        saving={setState.isPending}
        onSave={(scope, onSaved) => change({ scope }, onSaved)}
      />
      <InvocationSection
        value={entry.invocation}
        disabled={setState.isPending}
        onChange={(invocation) => change({ invocation })}
      />
    </>
  );
}

function OfficialSkillContent({
  session,
  officialKey,
}: {
  readonly session: BotOwnerSession;
  readonly officialKey: string;
}) {
  const { t } = useLingui();
  const content = useBotOfficialSkillContent(session, officialKey, DEMAND);
  if (content.data === undefined) {
    return content.isError ? (
      <p className="text-muted-foreground text-body" role="alert">
        {t`Couldn’t load this skill. Check your connection and try again.`}
      </p>
    ) : (
      <Skeleton className="h-64 w-full" />
    );
  }
  return (
    <div className="flex flex-col gap-3" data-testid="bot-official-skill-content">
      <p className="text-muted-foreground text-label">{content.data.description}</p>
      <div className="border-border rounded-container flex flex-col gap-2 border p-3">
        <RichText text={parseChatMarkdown(content.data.body)} />
      </div>
    </div>
  );
}
