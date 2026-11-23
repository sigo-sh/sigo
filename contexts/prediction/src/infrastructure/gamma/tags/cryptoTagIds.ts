/**
 * cryptoTagIds — crypto 面窄查询 / 计数公式用到的 Gamma **tag id 显式表**（ADR-0084 D1/D2）。
 *
 * 🔴 **全部是运行时实测所得（`GET /tags/slug/<slug>`），docs.polymarket.com 上无任何文档**（ADR-0084 雷 3）
 * ⇒ Gamma 改 id 会让我们**静默算错数**（不报错）。哨兵 = `cryptoNarrowQueryContract.live.test.ts`
 * 那组真打上游的契约测试（它红了就是上游变了，别当 flaky 静音）。
 *
 * 一处集中而非散落各 fetcher：两条取数路径（网格窄查询 `fetchCryptoSurface` + 侧栏计数
 * `fetchCryptoFacetCounts`）必须用**同一组** id，否则「网格排掉的」与「计数排掉的」会各走各的、
 * 自洽性闸红了也查不出。
 *
 * | slug | id | 用途 |
 * |---|---:|---|
 * | `crypto` | 21 | `tag_slug` × `tag_id` 那一路服务端 AND（把跨垂类 tag 钉回 crypto） |
 * | `5M` | 102892 | `exclude_tag_id`：把滚动窗口整个推到服务端排除 |
 * | `15M` | 102467 | 同上 |
 * | `1H` | 102175 | 同上 |
 * | `4h` | 102531 | 同上 |
 */

/**
 * crypto 面的 **root tag slug**。侧栏 `all` 档没有可直查的 facet tag ⇒ 网格与计数**都**直查它
 * （两条路径必须同一个 slug，否则「网格的 all」与「侧栏的 all」查的是两个宇宙）。
 */
export const CRYPTO_ROOT_TAG = "crypto";

/**
 * Gamma `Crypto` root tag 的 tag id。
 *
 * 🔴 **不是可选优化**：`daily`/`weekly`/`monthly` 是**跨垂类** Gamma tag——实测 `tag_slug=daily` 裸
 * `totalResults=74`，其中 **52 条根本没有 `crypto` tag**（TSLA/NVDA/META/RUT），真值 22（污染 3.4×；
 * weekly 1.6×、monthly 6.0×）。少这一路 AND：网格长出非 crypto 卡、侧栏数字虚高数倍。
 */
export const GAMMA_CRYPTO_TAG_ID = 21;

/**
 * 四个滚动 cadence tag（5M / 15M / 1H / 4h）的 tag id。
 *
 * 两处用途同一个理由——**滚动窗口的真值只能本地 collapse 出来**（`tag_slug=5m` 的 `totalResults` 报 2016、
 * 真值 7，288×，因为它把全部未来预建窗口都数了）：
 * - 计数左项：`exclude_tag_id` 排掉这四档，右项从已 collapse 的工作集白拿（`combineCryptoFacetCounts`）。
 * - 选了 type 的网格：非滚动 `type ∩ crypto` 小宇宙要排掉滚动窗口，后者另走权威窗口查询。
 */
export const GAMMA_ROLLING_CADENCE_TAG_IDS = [102892, 102467, 102175, 102531] as const;
