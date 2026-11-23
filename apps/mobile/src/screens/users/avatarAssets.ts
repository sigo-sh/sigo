// 默认头像的本地素材（SIGLA-1633，ADR-0189）：预设头像只剩 `default`（SIGLA-1935）。
// 素材是静态图，**不**从钱包地址 / userId 生成、不来自外部头像服务。
import defaultAvatar from "../../../assets/avatars/default.png";

export const DEFAULT_AVATAR_SOURCE: number = defaultAvatar;
