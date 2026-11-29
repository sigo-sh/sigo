//! Sigo 终端 Host 的 Node 绑定（napi-rs）。
//!
//! 现在只报版本：Host 自己的版本与链接进来的 Ghostty（SIGO-178）。core 客户端、每终端一份 VT、
//! 屏幕差分由 SIGO-179 起接在这里。

use napi_derive::napi;
use sigo_ghostty_vt as vt;

/// 链接进来的 Ghostty。
#[napi(object)]
pub struct GhosttyInfo {
    /// Ghostty 版本（锁定提交的 `build.zig.zon`）。
    pub version: String,
    /// 锁定的 Ghostty 提交（与 herdr-core 一致）。
    pub commit: String,
    /// libghostty-vt 在运行时自报的库版本。
    pub lib_version: String,
    /// libghostty-vt 在运行时自报的编译优化档。
    pub optimize: String,
}

/// Host 自报的版本信息。
#[napi(object)]
pub struct HostInfo {
    /// Host 的版本（Cargo 工作区版本）。
    pub version: String,
    pub ghostty: GhosttyInfo,
}

/// 读 Host 与链接进来的 Ghostty 的版本；Ghostty 的库版本与优化档在运行时从库里读。
#[napi]
pub fn host_info() -> HostInfo {
    let build = vt::build_info();
    HostInfo {
        version: env!("CARGO_PKG_VERSION").to_owned(),
        ghostty: GhosttyInfo {
            version: vt::GHOSTTY_VERSION.to_owned(),
            commit: vt::COMMIT.to_owned(),
            lib_version: build.version,
            optimize: build.optimize.as_str().to_owned(),
        },
    }
}
