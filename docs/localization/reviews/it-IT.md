# it-IT native financial review

## Review state

- Locale: `it-IT`
- Source locale: `en-US`
- Catalog snapshot: current working tree based on `4a99994bb8c8f9a0ae7b0bb6c3c52776c30e05d2`
- Web coverage: 1185/1185
- Mobile coverage: 443/443
- Current status: `draft`
- Required reviewer: native Italian speaker with trading/crypto product experience

Coverage, automated checks and agent review do not constitute native approval. Keep `docs/localization/review-status.json` at `draft` until the sign-off section is complete.

## Automated checks completed

- ICU syntax, placeholders, rich-text tags and protected product, network and token names
- Locale terminology rules and ambiguous-copy context rules
- SEO copy exhaustiveness
- GNU gettext format validation for both catalogs
- Desktop Web visual review plus 390 px trade and prediction review
- iOS language switching plus markets, perpetual trade, portfolio, earn and preferences visual review

Visual evidence is stored under `.scratch/localization/it-IT/`. Representative artifacts are:

- `web/trade-desktop.png`
- `web/portfolio-desktop.png`
- `web/prediction-desktop.png`
- `web/vaults-desktop.png`
- `web/trade-mobile-web.png`
- `web/prediction-mobile-web.png`
- `mobile/preferences-it.png`
- `mobile/markets-it.png`
- `mobile/trade-it.png`
- `mobile/portfolio-it.png`
- `mobile/earn-it.png`

The visual pass also found and corrected a locale leak in prediction-card dates: dates now use the active application locale rather than the browser default. Upstream Gamma titles may still fall back field-by-field to English when Polymarket has no Italian translation; that is external content and not an untranslated PO entry.

## Pre-review corrections

The repository audit corrected deterministic semantic errors before native review:

| English source | Corrected Italian | Reason |
|---|---|---|
| Order / orders | Ordine / ordini | Use exchange instructions, not unrelated legal or retail senses. |
| Fill / filled | Esecuzione / eseguito | Describe exchange execution rather than literal filling. |
| Wallet / master wallet / API wallet | Wallet / wallet principale / wallet API | Keep custody and permission roles distinct. |
| Builder fee / filled notional | Commissione del builder / valore nozionale eseguito | Preserve the actual fee basis and authorization boundary. |
| Buy / Long · Sell / Short | Acquista / Long · Vendi / Short | Preserve both spot and derivatives meanings. |
| Market close | Chiusura a mercato | Describe a market-price position close, not a market lifecycle event. |
| Margin / mark price / funding | Margine / prezzo mark / funding | Use Italian trading-product conventions rather than generic literal translations. |
| Order book / spread / trigger | Book degli ordini / spread / trigger | Keep compact trading terminology precise and consistent. |
| Prediction market / outcome / resolution | Mercato di previsione / esito / risoluzione | Keep prediction-market lifecycle terminology distinct from order actions. |
| Vault / staking / perpetual | Vault / staking / perpetual | Retain established crypto product terms consistently. |
| Size / shares | Quantità / quote | Preserve the correct unit instead of generic physical dimensions. |
| Spot / Perps | Spot / Perps | Preserve product-surface names rather than literal dictionary translations. |

Deterministic failures are blocked by `scripts/i18n-target-quality.mjs`, including protected product/network names, rejected Italian machine-translation artifacts and context-sensitive labels.

## Native reviewer checklist

Review against the English source, not another target locale. Use concise professional Italian and address the user consistently with informal `tu` forms.

### Trading and positions

- [ ] Acquista/Vendi and Long/Short actions remain unambiguous in buttons, confirmations and result messages.
- [ ] Market, Limit, Trigger, Post-only, Reduce-only, TP/SL, leverage, margin and liquidation terms match Italian derivatives-product usage.
- [ ] Position-close messages distinguish order submission, execution and completed position reduction.
- [ ] Funding rate/payment wording is not confused with generic corporate financing.
- [ ] Price labels distinguish mark, oracle, entry, limit, average execution and last traded price.

### Funds, wallets and permissions

- [ ] Deposit, withdrawal, transfer, bridge and network-fee wording describes the actual asset movement.
- [ ] `pUSD`, `USDC`, `HYPE`, protocol names, networks, tickers, addresses and trading pairs remain unchanged.
- [ ] Wallet principale, wallet API and builder-fee authorization text states the actual permission and fee basis without weakening it.
- [ ] Risk and failure messages are actionable and do not promise safety, settlement or arrival time beyond the English source.

### Prediction markets and vaults

- [ ] Mercato di previsione, esito, risoluzione and redemption wording is natural and financially precise.
- [ ] Market lifecycle wording is not confused with market-price position closing.
- [ ] Vault deposits, withdrawals, capacity and closed status are distinct from perpetual-position terminology.
- [ ] Upstream Gamma titles that fall back to English are recognized as external content, not missing PO translations.

### Product language and layout

- [ ] Tone is concise and professional, with consistent `tu` forms and natural Italian sentence structure.
- [ ] Buttons use natural imperatives or infinitives consistently; compact labels avoid literal English syntax.
- [ ] Number, punctuation and placeholder placement read naturally.
- [ ] No materially clipped, overlapping or misleading text appears in the supplied Web and iOS evidence.

## Sign-off

Complete this only after reviewing both PO catalogs and the representative visual evidence.

- Reviewer name:
- Reviewer role/qualification:
- Reviewed commit:
- Review date (`YYYY-MM-DD`):
- Remaining accepted issues (or `none`):
- Decision: `approved` / `changes-requested`

After an `approved` decision, update `docs/localization/review-status.json` with the reviewer, reviewed commit and date, then advance the status according to `docs/localization/README.md`. Any later English `msgid` change invalidates approval for that message.
