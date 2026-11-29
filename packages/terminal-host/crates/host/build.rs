// napi-rs 的链接参数（macOS 上 `-undefined dynamic_lookup`，Node / Electron 运行时提供 N-API 符号）。
fn main() {
    napi_build::setup();
}
