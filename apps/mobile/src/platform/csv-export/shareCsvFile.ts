/**
 * shareCsvFile —— CSV 文本 → app 缓存目录临时文件 → 系统分享面板（SIGLA-1057）。
 *
 * web 的同位原语是 `@sigla/uikit/lib/csv` 的 `downloadCsv`（浏览器下载）；CSV 内容与文件名由各 context
 * 包根的 `build*Csv` / `*_CSV_FILE_NAME` 给出，两壳同源，本层只管「落盘 + 交给系统」。
 *
 * 与 `shareCardImage` 同一套约定：原生边界各自能失败，**结果按判别式返回**而不是抛；临时文件每条路径
 * 都要清，删不掉静默（缓存目录由系统回收兜底），不能因为删不掉把成功报成失败。
 *
 * 两端都走 `expo-sharing`（不走 RN `Share`）：CSV 只发文件、没有随附文字，RN `Share` 在 Android 会丢
 * `url`；`expo-sharing` 在 iOS 是 `UIActivityViewController`、completion 四种结局都结算，Android 在 chooser
 * 返回后才结算——故 resolve 之后删临时文件不会抢在接收方（存到「文件」/ 邮件附件）读之前。
 */
import { Directory, File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";

/** `shared` 含用户自己关掉面板（`expo-sharing` 不区分取消）——两者 UX 一致，都不出反馈。 */
export type CsvExportOutcome =
  | { readonly kind: "shared" }
  | { readonly kind: "unavailable" }
  | { readonly kind: "writeFailed" }
  | { readonly kind: "shareFailed" };

/** 独立子目录：文件名要与 web 一致（分享出去显示的就是它），同名文件只会是上一次本功能的残留。 */
const EXPORT_DIR_NAME = "csv-export";

const CSV_MIME_TYPE = "text/csv";
/** iOS 按 UTI 选可接收的 App（Numbers / 文件 / 邮件）；Android 只看 mimeType。 */
const CSV_UTI = "public.comma-separated-values-text";

function writeCsvFile(content: string, fileName: string): File | null {
  try {
    const file = new File(new Directory(Paths.cache, EXPORT_DIR_NAME), fileName);
    file.create({ intermediates: true, overwrite: true });
    // SDK 58 起 `write()` 改异步；这里要同步落盘、失败当场进 catch 回 writeFailed，故用 `writeSync`。
    file.writeSync(content);
    return file;
  } catch {
    return null;
  }
}

function discardCsvFile(file: File): void {
  try {
    if (file.exists) file.delete();
  } catch {
    // 缓存目录由系统回收兜底：删不掉不能把一次成功的导出报成失败。
  }
}

export async function shareCsvFile(content: string, fileName: string): Promise<CsvExportOutcome> {
  // 先判可用性再落盘：不可用时不产生任何需要清理的临时文件。
  let available: boolean;
  try {
    available = await Sharing.isAvailableAsync();
  } catch {
    available = false;
  }
  if (!available) return { kind: "unavailable" };

  const file = writeCsvFile(content, fileName);
  if (file === null) return { kind: "writeFailed" };

  try {
    await Sharing.shareAsync(file.uri, {
      mimeType: CSV_MIME_TYPE,
      UTI: CSV_UTI,
      dialogTitle: fileName,
    });
    return { kind: "shared" };
  } catch {
    return { kind: "shareFailed" };
  } finally {
    discardCsvFile(file);
  }
}
