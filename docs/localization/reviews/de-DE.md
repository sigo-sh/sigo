# de-DE native financial review

## Review state

- Locale: `de-DE`
- Source locale: `en-US`
- Catalog snapshot: current working tree based on `4a99994bb8c8f9a0ae7b0bb6c3c52776c30e05d2`
- Web coverage: 1185/1185
- Mobile coverage: 443/443
- Current status: `draft`
- Required reviewer: native German speaker with trading/crypto product experience

Coverage and machine checks do not constitute native approval. Keep `docs/localization/review-status.json` at `draft` until the sign-off section is complete.

## Automated checks completed

- ICU syntax, placeholders, rich-text tags and protected product, network and token names
- Locale terminology rules and ambiguous-copy context rules
- SEO copy exhaustiveness
- GNU gettext format validation for both catalogs
- Desktop and 390 px Web visual review
- iOS language switching plus markets, perpetual trade, portfolio and earn-screen visual review

Visual evidence is stored under `.scratch/localization/`. Representative artifacts are:

- `de-visual/web-desktop-trade-final.png`
- `de-visual/web-desktop-portfolio-final.png`
- `de-visual/web-desktop-prediction-final.png`
- `de-visual/web-desktop-vaults-final.png`
- `de-visual/web-mobile-trade.png`
- `de-visual/web-mobile-prediction.png`
- `de-visual/web-mobile-vaults.png`
- `de-mobile-switch-results-final/2026-08-13_174132/de-mobile-switch/takeScreenshot/de-preferences.png`
- `de-mobile-trade-results-final/2026-08-13_174148/de-mobile-trade/takeScreenshot/de-trade.png`
- `de-mobile-core-results-final2/2026-08-13_174344/de-mobile-core-pages/takeScreenshot/de-portfolio.png`
- `de-mobile-core-results-final2/2026-08-13_174344/de-mobile-core-pages/takeScreenshot/de-earn.png`

## Pre-review corrections

The repository audit corrected deterministic semantic errors before native review:

| English source | Corrected German | Reason |
|---|---|---|
| Order / orders | Order / Orders | Use established exchange terminology, not `Bestellung`, `Befehl` or `Reihenfolge`. |
| Fill / filled | Ausführung / ausgeführt | Describe trade execution rather than literal filling. |
| Wallet / master wallet / API wallet | Wallet / Haupt-Wallet / API-Wallet | Keep custody and permission roles distinct. |
| Builder fee / filled notional | Builder-Gebühr / ausgeführtes Nominalvolumen | Preserve the actual fee basis and authorization boundary. |
| Buy / Long · Sell / Short | Kaufen / Long · Verkaufen / Short | Preserve both spot and derivatives meanings. |
| Market close | Market-Schließung | Describe a market-price position close, not a market lifecycle event. |
| Margin / mark price / funding | Margin / Markpreis / Funding | Use German trading-product conventions rather than generic literal translations. |
| Order book / spread / trigger | Orderbuch / Spread / Trigger | Avoid unrelated machine translations such as `Verbreitung` or `Auslöser` in compact trading UI. |
| Prediction market / outcome / resolution | Prognosemarkt / Outcome / Auflösung | Keep prediction-market lifecycle terminology distinct from order actions. |
| Vault / staking / perpetual | Vault / Staking / Perpetual | Retain established crypto product terms consistently. |
| High / medium / low risk | Hohes / Mittleres / Niedriges Risiko | Render complete messages so German adjective inflection is correct. |

Deterministic failures are blocked by `scripts/i18n-target-quality.mjs`, including protected product/network names, rejected German mistranslations and context-sensitive labels.

## Native reviewer checklist

Review against the English source, not another target locale. Use concise professional German and address the user consistently with `du`.

### Trading and positions

- [ ] Kaufen/Verkaufen and Long/Short actions remain unambiguous in buttons, confirmations and result messages.
- [ ] Market, Limit, Trigger, Post-only, Reduce-only, TP/SL, leverage, margin and liquidation terms match German derivatives-product usage.
- [ ] Position-close messages distinguish order submission, execution and completed position reduction.
- [ ] Funding rate/payment wording is not confused with generic corporate financing.
- [ ] Price labels distinguish mark, oracle, entry, limit, average execution and last traded price.

### Funds, wallets and permissions

- [ ] Deposit, withdrawal, transfer, bridge and network-fee wording describes the actual asset movement.
- [ ] `pUSD`, `USDC`, `HYPE`, protocol names, networks, tickers, addresses and trading pairs remain unchanged.
- [ ] Haupt-Wallet, API-Wallet and Builder-Gebühr authorization text states the actual permission and fee basis without weakening it.
- [ ] Risk and failure messages are actionable and do not promise safety, settlement or arrival time beyond the English source.

### Prediction markets and vaults

- [ ] Prognosemarkt, Outcome, Auflösung and redemption wording is natural and financially precise.
- [ ] Market lifecycle wording is not confused with market-price position closing.
- [ ] Vault deposits, withdrawals, capacity and closed status are distinct from perpetual-position terminology.
- [ ] Upstream Gamma titles that fall back to English are recognized as external content, not missing PO translations.

### Product language and layout

- [ ] Tone is concise and professional, with consistent `du` forms and correct German capitalization.
- [ ] Compound nouns and adjective inflection are idiomatic; buttons and compact labels avoid literal English syntax.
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
