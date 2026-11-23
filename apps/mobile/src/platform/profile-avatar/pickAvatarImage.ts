/**
 * pickAvatarImage —— 系统相册选图 → 居中方裁 → 缩到 512px → WebP → `Blob`（SIGLA-1963）。
 *
 * 与 web 有意不同：不校验源文件类型 / 大小（iPhone 原图常是 HEIC 且超 2 MB），只校验处理后的结果
 * ≤ 2 MB，最终以 server 的 magic bytes 为准。走系统 picker（iOS PHPicker），**不申请相册权限**。
 * 结果按判别式返回而不是抛：调用方只按 kind 映文案。
 */
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import * as ImagePicker from "expo-image-picker";

import { AVATAR_MAX_BYTES, squareCrop } from "@sigla/users/shell";

export type AvatarPickOutcome =
  | { readonly kind: "canceled" }
  | { readonly kind: "ready"; readonly image: Blob }
  | { readonly kind: "tooLarge" }
  | { readonly kind: "failed" };

const WEBP_QUALITY = 0.9;
const WEBP_TYPE = "image/webp";

/** 处理链：先整图渲染一次拿「应用 EXIF 方向后」的真实宽高，再按它裁 / 缩 / 编码。 */
async function encodeAvatar(uri: string): Promise<AvatarPickOutcome> {
  const oriented = await ImageManipulator.manipulate(uri).renderAsync();
  const { sx, sy, side, output } = squareCrop(oriented.width, oriented.height);
  const square = await ImageManipulator.manipulate(oriented)
    .crop({ originX: sx, originY: sy, width: side, height: side })
    .resize({ width: output })
    .renderAsync();
  const saved = await square.saveAsync({ format: SaveFormat.WEBP, compress: WEBP_QUALITY });
  // RN 不支持 `new Blob([ArrayBuffer | view])`（也不能用 expo-file-system 的 `File.slice`，它内部就是这么建的），
  // 只能让 RN 的 fetch 从文件 URI 取原生 Blob。产物是 cache 目录临时文件，Blob 是它的惰性视图
  // （上传前删除会读空），不手动删，交给系统清缓存。
  const fetched = await (await fetch(saved.uri)).blob();
  if (fetched.size > AVATAR_MAX_BYTES) return { kind: "tooLarge" };
  // `uploadOwnAvatar` 拿 `type` 设 Content-Type：显式钉 image/webp，不依赖 fetch 按扩展名推断。
  return { kind: "ready", image: new Blob([fetched], { type: WEBP_TYPE }) };
}

export async function pickAvatarImage(): Promise<AvatarPickOutcome> {
  let uri: string;
  try {
    const picked = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      allowsMultipleSelection: false,
      allowsEditing: false,
      quality: 1,
    });
    if (picked.canceled) return { kind: "canceled" };
    const asset = picked.assets[0];
    if (asset === undefined) return { kind: "failed" };
    uri = asset.uri;
  } catch {
    return { kind: "failed" };
  }
  try {
    return await encodeAvatar(uri);
  } catch {
    return { kind: "failed" };
  }
}
