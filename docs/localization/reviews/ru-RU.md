# ru-RU native financial review

## Review state

- Locale: `ru-RU`
- Source locale: `en-US`
- Catalog snapshot: current working tree
- Web coverage: `1185/1185` active messages translated
- Mobile coverage: `444/444` active messages translated
- Current status: `draft`
- Required reviewer: native Russian speaker with trading/crypto product experience

Coverage, automated checks and agent review do not constitute native approval. Keep `docs/localization/review-status.json` at `draft` until the sign-off section is complete.

## Terminology baseline

| English source | Russian | Reason |
|---|---|---|
| Order / orders | Ордер / ордера | Exchange instructions, not retail purchases (`заказ`). |
| Fill / filled | Исполнение / исполнено | Exchange execution, not literal filling (`заполнение`). |
| Wallet / master wallet / API wallet | Кошелёк / основной кошелёк / API-кошелёк | Keep custody and permission roles distinct. |
| Builder fee / filled notional | Комиссия билдера / исполненный номинал | Preserve the fee basis and authorization boundary. |
| Buy / Long · Sell / Short | Купить / Long · Продать / Short | Preserve both spot and derivatives meanings. |
| Market close | Закрытие по рынку | A market-price position close, not a market lifecycle event. |
| Margin / liquidation / funding | Маржа / ликвидация / фандинг | Use Russian derivatives-product terminology. |
| Mark price / oracle price | Маркировочная цена / оракульная цена | Keep the two risk and price inputs distinct. |
| Order book / spread / trigger | Книга ордеров / спред / триггер | Keep trading terminology precise and compact. |
| Prediction market / outcome / resolution | Рынок прогнозов / исход / расчёт рынка | Keep prediction lifecycle terms distinct from order actions. |
| Vault / staking / perpetual | Vault / стейкинг / бессрочный контракт | Retain established crypto product terms consistently. |
| Size / shares | Размер / доли | Preserve the financial unit instead of physical dimensions. |
| Spot / Perps | Спот / бессрочные контракты | Use compact, recognizable product-surface names. |

## Automated and visual evidence

- Automated target-locale quality: coverage, ICU syntax, placeholders, rich-text tags, protected terms, Russian terminology expectations and SEO copy passed on `2026-08-13`.
- Web desktop review: Trade and Portfolio.
- Web narrow review: Prediction Markets and Vaults at `390 × 844`.
- iOS simulator review: Markets, Trade and Portfolio on iPhone 16 Pro.
- Locale persistence: simulator preference set to `ru-RU` and verified after an App restart.
- External-content limitation: Polymarket Gamma can return individual titles, labels or descriptions in English when its Russian field is unavailable; this is an upstream field-level fallback, not a missing Lingui message.

The visual review corrected confirmed translation and layout issues in trading navigation, market data, order entry, portfolio, Vaults and prediction-market terminology. It is an engineering QA pass, not native-language approval.

## Native reviewer checklist

Review against the English source, not another target locale. Use concise professional Russian and reject literal everyday-language wording where Russian trading products use a stable term.

### Trading and positions

- [ ] Buy/Sell and Long/Short actions remain unambiguous in buttons, confirmations and result messages.
- [ ] Market, Limit, Trigger, Post-only, Reduce-only, TP/SL, leverage, margin and liquidation terms match Russian derivatives-product usage.
- [ ] Position-close messages distinguish submission, execution and completed position reduction.
- [ ] Funding wording is not confused with generic corporate financing.
- [ ] Price labels distinguish mark, oracle, entry, limit, average execution and last traded price.

### Funds, wallets and permissions

- [ ] Deposit, withdrawal, transfer, bridge and network-fee wording describes the actual asset movement.
- [ ] `pUSD`, `USDC`, `HYPE`, protocol names, networks, tickers, addresses and trading pairs remain unchanged.
- [ ] Main-wallet, API-wallet and builder-fee authorization text states the actual permission and fee basis.
- [ ] Risk and failure messages do not promise safety, settlement or arrival time beyond the English source.

### Prediction markets and Vaults

- [ ] Market, outcome, resolution and redemption wording is natural and financially precise.
- [ ] Market lifecycle wording is not confused with market-price position closing.
- [ ] Vault deposits, withdrawals, capacity and closed status remain distinct from perpetual-position terminology.
- [ ] Upstream Gamma titles that fall back to English are recognized as external content, not missing PO translations.

### Product language and layout

- [ ] Tone is concise, professional and consistently Russian.
- [ ] Buttons use natural imperatives; compact labels avoid literal English syntax.
- [ ] Russian inflection around protected product names and placeholders reads naturally.
- [ ] Number, punctuation and placeholder placement follow Russian conventions.
- [ ] No materially clipped, overlapping or misleading text appears in the supplied Web and iOS evidence.

## Sign-off

- Reviewer name:
- Reviewer role/qualification:
- Reviewed commit:
- Review date (`YYYY-MM-DD`):
- Remaining accepted issues (or `none`):
- Decision: `approved` / `changes-requested`

After an `approved` decision, update `docs/localization/review-status.json` with the reviewer, reviewed commit and date, then advance the status according to `docs/localization/README.md`. Any later English `msgid` change invalidates approval for that message.
