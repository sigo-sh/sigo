/**
 * SettingsPage —— `/$locale/settings/$section`：左栏分组导航 + 右栏当前分组（ADR-0234，SIGLA-1919）。
 *
 * 设置是壳层页面装配：条目目录见 `settingsItems.tsx`，状态各归原 context，这里只做导航 / 搜索 / 深链定位。
 * 项级深链用 hash：`/settings/agent#model-key` 进入后滚到该行并短暂高亮。
 */
import { useEffect, useState, type JSX } from "react";
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react";
import { Trans } from "@lingui/react/macro";
import { Link, useLocation, useParams } from "@tanstack/react-router";

import { cn, PageHeader, SettingsGroup, SettingsRow } from "@sigla/uikit";
import { Input } from "@sigla/uikit/ui/input";

import { SETTINGS_ITEMS, type SettingsItem } from "./settingsItems";
import {
  isSettingsSection,
  SETTINGS_GROUPS,
  SETTINGS_SECTION_TITLES,
  SETTINGS_SECTIONS,
  type SettingsSectionId,
} from "./settingsModel";

const HIGHLIGHT_MS = 1600;

export function SettingsPage(): JSX.Element {
  const { locale, section: rawSection } = useParams({ from: "/$locale/settings/$section" });
  const section: SettingsSectionId = isSettingsSection(rawSection) ? rawSection : "account";
  const { i18n } = useLingui();
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();

  const available = SETTINGS_ITEMS.filter((item) => item.isAvailable?.() ?? true);
  const matches = (item: SettingsItem) =>
    `${i18n._(item.label)} ${item.description ? i18n._(item.description) : ""}`
      .toLowerCase()
      .includes(needle);

  return (
    <main data-template="settings" className="flex min-w-0 flex-1 flex-col">
      <PageHeader title={<Trans>Settings</Trans>} />
      <div className="px-page-x flex min-w-0 flex-1 flex-col gap-4 md:flex-row md:justify-center md:gap-8">
        <nav
          aria-label={i18n._(msg`Settings sections`)}
          className="py-section-gap flex shrink-0 flex-col gap-4 md:w-[220px]"
        >
          <Input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={i18n._(msg`Search settings`)}
            aria-label={i18n._(msg`Search settings`)}
            data-testid="settings-search"
          />
          {SETTINGS_GROUPS.map((group) => (
            <div key={group.sections[0]} className="flex flex-col gap-0.5">
              <span className="text-caption text-muted-foreground px-2.5 pb-1">
                {i18n._(group.title)}
              </span>
              {group.sections.map((id) => (
                <Link
                  key={id}
                  to="/$locale/settings/$section"
                  params={{ locale, section: id }}
                  onClick={() => setQuery("")}
                  aria-current={id === section ? "page" : undefined}
                  data-testid={`settings-nav-${id}`}
                  className={cn(
                    "rounded-control text-body px-2.5 py-[7px]",
                    "hover:bg-fill-2",
                    id === section
                      ? "bg-fill-2 text-foreground font-medium"
                      : "text-muted-foreground",
                  )}
                >
                  {i18n._(SETTINGS_SECTION_TITLES[id])}
                </Link>
              ))}
            </div>
          ))}
        </nav>
        <div className="py-section-gap gap-section-gap flex min-w-0 flex-1 flex-col pb-16 md:max-w-[640px]">
          {needle === "" ? (
            <>
              <h2 className="text-title">{i18n._(SETTINGS_SECTION_TITLES[section])}</h2>
              <SectionItems
                section={section}
                items={available.filter((item) => item.section === section)}
              />
            </>
          ) : (
            <SearchResults
              items={available.filter(matches)}
              empty={
                <p
                  className="text-muted-foreground text-body-lg"
                  data-testid="settings-search-empty"
                >
                  <Trans>No settings match your search.</Trans>
                </p>
              }
            />
          )}
        </div>
      </div>
    </main>
  );
}

function SearchResults({
  items,
  empty,
}: {
  readonly items: readonly SettingsItem[];
  readonly empty: JSX.Element;
}): JSX.Element {
  const { i18n } = useLingui();
  const hit = SETTINGS_SECTIONS.filter((id) => items.some((item) => item.section === id));
  if (hit.length === 0) return empty;
  return (
    <>
      {hit.map((id) => (
        <div key={id} className="gap-section-gap flex flex-col">
          <h2 className="text-title">{i18n._(SETTINGS_SECTION_TITLES[id])}</h2>
          <SectionItems section={id} items={items.filter((item) => item.section === id)} />
        </div>
      ))}
    </>
  );
}

/** 连续的行并进一个 SettingsGroup，整块（自带容器）独立成段；每条目挂 `id` / `data-testid` 锚点。 */
function SectionItems({
  section,
  items,
}: {
  readonly section: SettingsSectionId;
  readonly items: readonly SettingsItem[];
}): JSX.Element {
  const { i18n } = useLingui();
  useHashFocus(section);
  const runs: (readonly SettingsItem[])[] = [];
  for (const item of items) {
    const last = runs.at(-1);
    if (item.kind === "row" && last?.[0]?.kind === "row") runs[runs.length - 1] = [...last, item];
    else runs.push([item]);
  }
  return (
    <>
      {runs.map((run) =>
        run[0]?.kind === "row" ? (
          <SettingsGroup key={run[0].id}>
            {run.map(
              (item) =>
                item.kind === "row" && (
                  <div
                    key={item.id}
                    id={`settings-${item.id}`}
                    data-testid={`settings-${item.id}`}
                    className="settings-anchor"
                  >
                    <SettingsRow
                      label={i18n._(item.label)}
                      description={item.description ? i18n._(item.description) : undefined}
                    >
                      {item.control}
                    </SettingsRow>
                  </div>
                ),
            )}
          </SettingsGroup>
        ) : (
          run.map(
            (item) =>
              item.kind === "block" && (
                <div
                  key={item.id}
                  id={`settings-${item.id}`}
                  data-testid={`settings-${item.id}`}
                  className="settings-anchor gap-section-gap flex flex-col"
                >
                  {item.content}
                </div>
              ),
          )
        ),
      )}
    </>
  );
}

/**
 * hash 深链：进入 / 切换分组后把 `#<item-id>` 对应条目滚到视野并短暂高亮。
 * 这是对 DOM 的外部同步（滚动 + 临时 class），不是派生状态。
 */
function useHashFocus(section: SettingsSectionId): void {
  const hash = useLocation({ select: (location) => location.hash });
  useEffect(() => {
    if (hash === "") return;
    const element = document.getElementById(`settings-${hash}`);
    if (!element) return;
    element.scrollIntoView({ block: "center" });
    element.classList.add("bg-fill-2", "rounded-container");
    const timer = setTimeout(
      () => element.classList.remove("bg-fill-2", "rounded-container"),
      HIGHLIGHT_MS,
    );
    return () => {
      clearTimeout(timer);
      element.classList.remove("bg-fill-2", "rounded-container");
    };
  }, [hash, section]);
}
