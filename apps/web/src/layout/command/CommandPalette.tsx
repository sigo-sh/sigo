/**
 * ⌘K 全局命令面板（ADR-0199 / ADR-0251，设计稿 web-command）：
 * 搜市场直达交易页 · 搜交易员（`@` 只搜人、完整地址直达）· 页面跳转 · 常用动作。
 * 键盘：↑↓ 选、↵ 执行、Esc 关（cmdk + Radix Dialog 自带）；开合快捷键 ⌘K / Ctrl+K 挂 window。
 * 意图解析与交易员分组投影复用 `@sigla/unified-search`，与 mobile 搜索 tab 同一套规则（SIGLA-2111）。
 */
import { useEffect, useState, type ReactNode } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { useNavigate, useParams } from "@tanstack/react-router";
import {
  ArrowDownToLine,
  ArrowLeftRight,
  ArrowUpFromLine,
  Droplets,
  MessageSquare,
  MonitorSmartphone,
  Moon,
  Search,
  Settings,
  Sun,
  Trophy,
  Users,
  type LucideIcon,
} from "lucide-react";

import {
  DEFAULT_MARKET_SELECTOR_PREFERENCES,
  recordRecentMarket,
  selectMarkets,
  useRecentMarketKeys,
} from "@sigla/market-selector";
import { usePerpSelectorEntries } from "@sigla/perps";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import {
  useSpotMarketCapDisplay,
  useSpotSelectorEntries,
  useSpotTokenSymbolByIndex,
} from "@sigla/spot";
import { Command, CommandGroup, CommandItem, CommandList } from "@sigla/uikit/ui/command";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@sigla/uikit/ui/dialog";

import { useNavItems } from "@/layout/sidebar/navModel";
import { projectMarketsRow, type MarketsRow } from "@/pages/markets/marketsRows";
import { tradeLink } from "@/platform/routing/appEntry";
import { useOpenTrader } from "@/platform/routing/useOpenTrader";
import { isTestnet } from "@/platform/shell/env";
import {
  useOpenDeposit,
  useOpenInternalTransfer,
  useOpenWithdraw,
} from "@/platform/shell/fundingDialogStore";
import { useThemeStore } from "@/platform/theme/theme";

import { askBotCopyOf } from "./commandAsk";
import { CommandGroupRow, SeeAllGroupsRow } from "./CommandGroupRows";
import {
  AskBotRow,
  COMMAND_ITEM_CLASS,
  CommandIconSlot,
  MarketResultRow,
  SearchingTradersRow,
} from "./CommandListRows";
import { matchesCommandQuery } from "./commandMatch";
import { CommandPaletteFooter } from "./CommandPaletteFooter";
import { CommandPaletteHeader } from "./CommandPaletteHeader";
import {
  useCommandPaletteOpen,
  useSetCommandPaletteOpen,
  useToggleCommandPalette,
} from "./commandPaletteStore";
import { firstCommandValue } from "./commandSelection";
import { CommandTraderRow, SeeAllTradersRow } from "./CommandTraderRows";
import { commandTraderTargetOf, type CommandTrader } from "./commandTraders";
import { useCommandAskBot } from "./useCommandAskBot";
import { useCommandGroups } from "./useCommandGroups";
import { useCommandMessage } from "./useCommandMessage";
import { useCommandTraders } from "./useCommandTraders";

/** 搜索态最多列几个市场；空查询展示的热门市场数。 */
const MARKET_LIMIT = 6;
const PAGE_LIMIT_QUERY = 8;
const PAGE_LIMIT_IDLE = 6;

const GROUP_CLASS =
  "p-0 pb-1.5 [&_[cmdk-group-heading]]:text-muted-foreground [&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:pt-2 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:text-label [&_[cmdk-group-heading]]:font-normal";

/** ⌘K / Ctrl+K 开合：输入框内也生效，故挂 window（冒泡最后一站，页面级同键处理先行）。 */
function useCommandPaletteShortcut() {
  const toggle = useToggleCommandPalette();
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && !event.shiftKey && event.code === "KeyK") {
        // 交易页的 MarketSelector 在 document 上先接住 ⌘K 并 preventDefault（ADR-0142）：让位给它，
        // 否则同一次按键两边都开，命令面板的模态层盖住刚聚焦的选择器搜索框。
        if (event.defaultPrevented) return;
        event.preventDefault();
        toggle();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [toggle]);
}

interface Entry {
  readonly id: string;
  readonly label: string;
  readonly hint?: string;
  readonly icon: LucideIcon;
  readonly keywords: ReadonlyArray<string>;
  readonly run: () => void;
}

function PaletteBody({ onClose }: { readonly onClose: () => void }) {
  const { t, i18n } = useLingui();
  const navigate = useNavigate();
  const { locale } = useParams({ from: "/$locale" });
  const [query, setQuery] = useState("");
  // 选中项由我们控：换查询时回到首项，避免上一档的 Ask / 旧结果还占着 ↵。
  const [selectedValue, setSelectedValue] = useState<string | null>(null);
  const navItems = useNavItems();
  const openDeposit = useOpenDeposit();
  const openWithdraw = useOpenWithdraw();
  const openTransfer = useOpenInternalTransfer();
  const openTrader = useOpenTrader();
  const askBot = useCommandAskBot();
  const theme = useThemeStore((s) => s.theme);
  const setTheme = useThemeStore((s) => s.setTheme);
  const traders = useCommandTraders(query);
  const groups = useCommandGroups(traders.intent);
  const messageCommand = useCommandMessage(query);
  const messageTrader = messageCommand.trader;
  const messageHandle = messageCommand.handle ?? "";
  const messageUserId = messageTrader?.userId ?? null;

  const perp = usePerpSelectorEntries(ACTIVE_MARKET_DATA_DEMAND, {
    tokenSymbolByIndex: useSpotTokenSymbolByIndex(ACTIVE_MARKET_DATA_DEMAND),
  });
  const spot = useSpotSelectorEntries(ACTIVE_MARKET_DATA_DEMAND);
  const marketCap = useSpotMarketCapDisplay(false);
  const rows = [...perp.entries, ...spot.entries].map((entry) =>
    projectMarketsRow(entry, marketCap),
  );
  const marketPreferences = { ...DEFAULT_MARKET_SELECTOR_PREFERENCES, mainTab: "all" as const };
  const marketSearchQuery = traders.intent.kind === "text" ? traders.intent.query : "";
  // 搜索走 market-selector 的相关度排序；空查询 = All 视图（按成交额），即「热门市场」。
  const popularMarkets = selectMarkets(rows, {
    preferences: marketPreferences,
    searchQuery: marketSearchQuery,
  }).rows;
  const recentKeys = useRecentMarketKeys();
  const rowByKey = new Map(rows.map((row) => [row.key, row]));
  const recentMarkets = recentKeys.flatMap((key) => {
    const row = rowByKey.get(key);
    return row === undefined ? [] : [row];
  });
  const showRecentMarkets = traders.intent.kind === "empty" && recentMarkets.length > 0;
  const markets =
    traders.intent.kind === "text"
      ? popularMarkets.slice(0, MARKET_LIMIT)
      : traders.intent.kind === "empty"
        ? (showRecentMarkets ? recentMarkets : popularMarkets).slice(0, MARKET_LIMIT)
        : [];

  const go = (run: () => void) => () => {
    onClose();
    run();
  };
  const goPath = (to: string, search?: Record<string, string>) =>
    go(() => void navigate({ to, params: { locale }, ...(search ? { search } : {}) }));

  const selectMarket = (row: MarketsRow) => {
    recordRecentMarket(row.key);
    go(() => void navigate(tradeLink(locale, row.markets.locator)))();
  };

  const selectTrader = (trader: CommandTrader) => {
    const target = commandTraderTargetOf(trader);
    if (target === null) return;
    go(() => openTrader(target))();
  };

  const selectGroup = (groupId: string) =>
    go(
      () =>
        void navigate({
          to: "/$locale/groups/$groupId",
          params: { locale, groupId },
        }),
    );

  const pageEntries: ReadonlyArray<Entry> = [
    ...navItems.map((item): Entry => ({
      id: item.key,
      label: item.label,
      icon: item.icon,
      keywords: [],
      run: go(() => void navigate(item.link)),
    })),
    ...[
      ["vaults", t`Vaults`],
      ["staking", t`Staking`],
      ["lend", t`Lend`],
    ].map(([tab, label]): Entry => ({
      id: `earn-${tab}`,
      label: label ?? "",
      hint: t`Earn`,
      icon: navItems.find((i) => i.key === "earn")?.icon ?? Search,
      keywords: [],
      run: goPath("/$locale/earn", { tab: tab ?? "vaults" }),
    })),
    {
      id: "outcomes",
      label: t({ message: "Outcomes", context: "market-kind" }),
      hint: t`Markets`,
      icon: navItems.find((i) => i.key === "markets")?.icon ?? Search,
      keywords: [],
      run: goPath("/$locale/markets", { tab: "outcome" }),
    },
    {
      id: "funding",
      label: t`Funding rates`,
      hint: t`Markets`,
      icon: navItems.find((i) => i.key === "markets")?.icon ?? Search,
      keywords: [],
      run: goPath("/$locale/markets", { view: "funding" }),
    },
    {
      id: "referrals",
      label: t`Referrals`,
      hint: t`Account`,
      icon: Users,
      keywords: [],
      run: goPath("/$locale/referrals"),
    },
    {
      id: "devices",
      label: t`Devices`,
      hint: t`Account`,
      icon: MonitorSmartphone,
      keywords: [],
      run: go(
        () =>
          void navigate({
            to: "/$locale/settings/$section",
            params: { locale, section: "devices" },
          }),
      ),
    },
    {
      id: "settings",
      label: t`Settings`,
      hint: t`Account`,
      icon: Settings,
      keywords: [],
      run: goPath("/$locale/settings"),
    },
  ];
  const navigable = traders.intent.kind === "empty" || traders.intent.kind === "text";
  const pages = navigable
    ? pageEntries
        .filter((e) =>
          matchesCommandQuery(
            traders.intent.kind === "text" ? traders.intent.query : "",
            e.label,
            e.hint ?? "",
            ...e.keywords,
          ),
        )
        .slice(0, query.trim() ? PAGE_LIMIT_QUERY : PAGE_LIMIT_IDLE)
    : [];

  const actionEntries: ReadonlyArray<Entry> = [
    {
      id: "deposit",
      label: t`Deposit`,
      icon: ArrowDownToLine,
      keywords: [],
      run: go(openDeposit),
    },
    {
      id: "withdraw",
      label: t`Withdraw`,
      icon: ArrowUpFromLine,
      keywords: [],
      run: go(openWithdraw),
    },
    {
      id: "transfer",
      label: t`Transfer Perps ⇄ Spot`,
      icon: ArrowLeftRight,
      keywords: ["transfer"],
      run: go(() => openTransfer()),
    },
    ...(isTestnet
      ? [
          {
            id: "faucet",
            label: t`Testnet faucet`,
            icon: Droplets,
            keywords: [],
            run: go(() =>
              window.open(
                "https://app.hyperliquid-testnet.xyz/drip",
                "_blank",
                "noopener,noreferrer",
              ),
            ),
          } satisfies Entry,
        ]
      : []),
    {
      id: "theme",
      label: theme === "light" ? t`Switch to dark theme` : t`Switch to light theme`,
      icon: theme === "light" ? Moon : Sun,
      keywords: ["theme", "dark", "light"],
      run: go(() => setTheme(theme === "light" ? "dark" : "light")),
    },
  ];
  const actions = navigable
    ? actionEntries.filter((e) =>
        matchesCommandQuery(
          traders.intent.kind === "text" ? traders.intent.query : "",
          e.label,
          ...e.keywords,
        ),
      )
    : [];

  const renderEntries = (entries: ReadonlyArray<Entry>, prefix: string): ReactNode =>
    entries.map((e) => (
      <CommandItem
        key={e.id}
        value={`${prefix}:${e.id}`}
        data-testid={`command-${prefix}-${e.id}`}
        onSelect={e.run}
        className={COMMAND_ITEM_CLASS}
      >
        <CommandIconSlot icon={e.icon} />
        <span className="flex min-w-0 flex-1 items-baseline gap-1.5 truncate">
          <span className="truncate">{e.label}</span>
          {e.hint ? <span className="text-muted-foreground text-label">{e.hint}</span> : null}
        </span>
      </CommandItem>
    ));

  const intent = traders.intent;
  const traderRows = traders.searchRows;
  const showTraders = traderRows.length > 0 || (traders.searchPending && intent.kind !== "empty");
  const peopleRows = traders.discoveryRows;
  const topRows = traders.topRows;
  const resultCount =
    markets.length +
    pages.length +
    actions.length +
    traderRows.length +
    peopleRows.length +
    groups.rows.length +
    topRows.length;
  const ask = askBotCopyOf(intent, i18n, traderRows[0]?.userId ?? null);
  const askFirst = intent.kind === "text" && resultCount === 0 && !traders.searchPending;
  const askValue = ask === null ? null : `ask:${intent.kind}:${query.trim()}`;
  const askNode =
    ask === null ? null : (
      <AskBotRow
        value={askValue ?? "ask:bot"}
        title={ask.title}
        secondary={ask.secondary}
        onSelect={go(() => askBot(ask.request))}
      />
    );

  // 首项 = 列表真实渲染顺序的第一条；cmdk 的选中值跟着它走（见 `<Command value>`）。
  const firstValue = firstCommandValue([
    messageTrader === null ? null : `message:${messageTrader.key}`,
    askFirst ? askValue : null,
    markets[0] === undefined ? null : `market:${markets[0].markets.locator}`,
    traderRows[0] === undefined ? null : `trader:${traderRows[0].key}`,
    peopleRows[0] === undefined ? null : `trader:${peopleRows[0].key}`,
    groups.rows[0] === undefined ? null : `group:${groups.rows[0].groupId}`,
    topRows[0] === undefined ? null : `trader:${topRows[0].key}`,
    pages[0] === undefined ? null : `page:${pages[0].id}`,
    actions[0] === undefined ? null : `action:${actions[0].id}`,
    askValue,
  ]);

  const footerHint =
    intent.kind === "users"
      ? t`@ searches people only. Paste a full 0x address to open any Hyperliquid trader.`
      : intent.kind === "address"
        ? t`Any address opens — Sigla account or not. A Sigla name shows only if its owner made their trading public.`
        : t`Type a question to ask a bot`;

  const empty =
    intent.kind !== "users" && intent.kind !== "address" && resultCount === 0 && ask === null;

  return (
    <Command
      shouldFilter={false}
      loop
      value={selectedValue ?? firstValue ?? ""}
      onValueChange={setSelectedValue}
      className="rounded-surface max-h-[inherit]"
      data-testid="command-palette"
    >
      <CommandPaletteHeader
        query={query}
        onQueryChange={(value) => {
          setQuery(value);
          setSelectedValue(null);
        }}
      />
      <CommandList className="max-h-none flex-1 px-2 pt-1.5 pb-2">
        {empty ? (
          <div className="text-muted-foreground text-body-lg py-8 text-center">{t`No results`}</div>
        ) : null}
        {messageTrader !== null && messageUserId !== null ? (
          <CommandGroup
            heading={t({ message: "Message", context: "message-noun" })}
            className={GROUP_CLASS}
          >
            <CommandItem
              value={`message:${messageTrader.key}`}
              data-testid="command-message-user"
              onSelect={go(
                () =>
                  void navigate({
                    to: "/$locale/messages/$userId",
                    params: { locale, userId: messageUserId },
                  }),
              )}
              className={COMMAND_ITEM_CLASS}
            >
              <CommandIconSlot icon={MessageSquare} />
              <span className="flex min-w-0 flex-1 items-baseline gap-1.5 truncate">
                <span className="truncate">
                  <Trans>Message @{messageHandle}</Trans>
                </span>
                <span className="text-muted-foreground text-label truncate">
                  {messageTrader.label}
                </span>
              </span>
            </CommandItem>
          </CommandGroup>
        ) : null}
        {askFirst && askNode !== null ? (
          <CommandGroup className={GROUP_CLASS}>{askNode}</CommandGroup>
        ) : null}
        {markets.length > 0 ? (
          <CommandGroup
            heading={
              intent.kind === "text"
                ? t`Markets`
                : showRecentMarkets
                  ? t`Recent markets`
                  : t`Popular markets`
            }
            className={GROUP_CLASS}
          >
            {markets.map((row) => (
              <MarketResultRow key={row.key} row={row} onSelect={selectMarket} />
            ))}
          </CommandGroup>
        ) : null}
        {showTraders || peopleRows.length > 0 ? (
          <CommandGroup
            heading={intent.kind === "address" ? t`Hyperliquid address` : t`Traders`}
            className={GROUP_CLASS}
          >
            {traderRows.map((trader) => (
              <CommandTraderRow
                key={trader.key}
                trader={trader}
                variant={intent.kind === "address" ? "address" : "row"}
                onSelect={selectTrader}
              />
            ))}
            {traderRows.length === 0 && traders.searchPending ? <SearchingTradersRow /> : null}
            {intent.kind === "text" && traders.showSeeAll ? (
              <SeeAllTradersRow total={traders.searchTotal} onSelect={traders.expandTraders} />
            ) : null}
            {peopleRows.map((trader) => (
              <CommandTraderRow key={trader.key} trader={trader} onSelect={selectTrader} />
            ))}
          </CommandGroup>
        ) : null}
        {groups.rows.length > 0 || groups.pending ? (
          <CommandGroup heading={t`Groups`} className={GROUP_CLASS}>
            {groups.rows.map((group) => (
              <CommandGroupRow
                key={group.groupId}
                group={group}
                onSelect={() => selectGroup(group.groupId)}
              />
            ))}
            {groups.rows.length === 0 && groups.pending ? (
              <CommandItem value="groups:loading" disabled className={COMMAND_ITEM_CLASS}>
                <CommandIconSlot icon={MessageSquare} />
                <span className="text-muted-foreground">{t`Searching groups…`}</span>
              </CommandItem>
            ) : null}
            {groups.showSeeAll && groups.seeAllQuery !== null ? (
              <SeeAllGroupsRow
                onSelect={goPath("/$locale/groups/discover", { q: groups.seeAllQuery })}
              />
            ) : null}
          </CommandGroup>
        ) : null}
        {topRows.length > 0 ? (
          <CommandGroup heading={t`Top traders · 30D`} className={GROUP_CLASS}>
            {topRows.map((trader) => (
              <CommandTraderRow key={trader.key} trader={trader} onSelect={selectTrader} />
            ))}
            <CommandItem
              value="page:leaderboard"
              data-testid="command-page-leaderboard"
              onSelect={goPath("/$locale/leaderboard")}
              className={COMMAND_ITEM_CLASS}
            >
              <CommandIconSlot icon={Trophy} />
              <span className="truncate">{t`Leaderboard`}</span>
            </CommandItem>
          </CommandGroup>
        ) : null}
        {pages.length > 0 ? (
          <CommandGroup heading={t`Go to`} className={GROUP_CLASS}>
            {renderEntries(pages, "page")}
          </CommandGroup>
        ) : null}
        {actions.length > 0 ? (
          <CommandGroup heading={t`Actions`} className={GROUP_CLASS}>
            {renderEntries(actions, "action")}
          </CommandGroup>
        ) : null}
        {!askFirst && askNode !== null ? (
          <CommandGroup className={GROUP_CLASS}>{askNode}</CommandGroup>
        ) : null}
      </CommandList>
      <CommandPaletteFooter hint={footerHint} />
    </Command>
  );
}

export function CommandPalette() {
  const { t } = useLingui();
  const open = useCommandPaletteOpen();
  const setOpen = useSetCommandPaletteOpen();
  useCommandPaletteShortcut();

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent
        anchor="top"
        draggable={false}
        showCloseButton={false}
        aria-describedby={undefined}
        // eslint-disable-next-line no-restricted-syntax -- 设计稿 web-command 钉 640px，不在 480/560/720 三档内
        className="rounded-surface max-h-[calc(100vh-192px)] gap-0 overflow-hidden p-0 sm:max-w-160"
      >
        <DialogTitle className="sr-only">{t`Command palette`}</DialogTitle>
        <DialogDescription className="sr-only">
          {t`Search markets, traders, pages and actions`}
        </DialogDescription>
        <PaletteBody onClose={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}
