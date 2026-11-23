# ms-MY localization review

- Locale: `ms-MY`
- Current status: `draft`
- Source locale: `en-US`
- Catalog owners: Web shell and Mobile shell
- Review owner: native Bahasa Melayu financial-product reviewer (unassigned)

## Engineering review completed

- Complete active Web and Mobile catalog coverage
- ICU, placeholder, rich-text tag, and protected-token validation
- Malaysian Malay trading terminology checks
- Context-specific review for order types, market labels, position close actions, wallet roles, funding, margin, liquidation, Vault, and prediction-market copy
- SEO coverage for every server-reachable localized route
- Representative Web and Mobile visual QA

## Terminology baseline

本表由 SIGLA-532 补写：此前 ms-MY 是唯一没有 terminology baseline 的 locale，质量闸的
`scripts/i18n-target-quality-ms-my-rules.mjs` 因此无处追溯（连 `Order` 一行都没有）。
表中每行都能在 catalog 现有用法里找到对应，未引入新的产品用词决策。

| English source | Malay | Reason |
|---|---|---|
| Order / order book | Pesanan / Buku pesanan | 马来语用 `Pesanan`；印尼语禁用的 `pesanan` 判据不适用于本 locale。`tempahan`（预订）是错义。 |
| Fill / filled | Pelaksanaan / dilaksanakan | 描述撮合成交，不是「装满」。 |
| Wallet / main wallet / API wallet | Dompet / Dompet utama / Dompet API | 保持托管与授权角色可区分；`beg tangan` / `dompet duit` 是日常钱包义。 |
| Builder fee / filled notional | Yuran Builder / nilai nosional dilaksanakan | 保住计费基数与授权边界。 |
| Buy / Long · Sell / Short | Beli / Long · Jual / Short | 现货与衍生品两义都要保住。 |
| Market close | Tutup kedudukan pada harga pasaran | 是按市价平仓，不是市场生命周期事件。 |
| Margin / leverage / liquidation | Margin / Leveraj / Likuidasi | 马来语衍生品语域的既有说法；`tuil`（撬棍）是错义。 |
| Funding / Funding rate | Pendanaan / Kadar pendanaan | catalog 既有用法（29 处），亦是本文件下方复核清单点名的词；避免「募资 / 融资」义（`pengumpulan dana` / `pembiayaan`）。 |
| Mark price / oracle price | Harga tanda / Harga oracle | catalog 既有用法；两个风险与定价输入必须可区分。 |
| Vault / Perps / Spot / Long / Short / Cross / Isolated / Bridge | Retain English | 产品面名与紧凑标签；`gudang` / `peti besi` / `jambatan` 是字面直译。 |
| Deposit / withdrawal / transfer | Deposit / Pengeluaran / Pemindahan | 用马来语金融动作词。 |
| Window / validator | Tetingkap / Validator | `jendela` / `Sahator` 分别是印尼语借词与生造词（SIGLA-526 / 531 已修）。 |
| Money | Wang | `uang` 是印尼语。 |

⚠️ 印尼语材料不能当马来语的证据（见 `../README.md`「邻近语言的旁证不算数」）。闸里有一条
印尼语词形探测专门抓这类渗漏。它是**渗漏证据**的清单，不是用词偏好清单：只收
`akun` / `uang` / `saldo` 这种两语真正分叉的词。`transfer` / `mode` / `browser` / `email` /
`minimal` / `waktu` 在马来语（与英语）里同样成立，出现它们证明不了这条译文来自印尼语，
所以不在表内——这跟上表把 `transfer` 的**首选**译法定为 `Pemindahan` 并不矛盾。

## Native review required before release-ready

- Confirm tone and brevity across onboarding, trading, portfolio, Vault, and prediction flows
- Confirm `Pesanan`, `Pelaksanaan`, `Pendanaan`, `Leveraj`, and `Likuidasi` match Malaysian crypto-market conventions
- Confirm risk, authorization, fee, settlement, deposit, and withdrawal copy preserves the English source meaning
- Confirm compact labels remain clear at mobile widths

Do not promote this locale to `release-ready` until a native financial-product reviewer signs off and the evidence is recorded here.
