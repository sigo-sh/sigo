# 被 build-*.sh / eas-build-pre-install.sh source：让 cargo / rustup 在任何调用方下都找得到。
# pod install（Ruby 子进程）、gradle Exec、EAS 各 step 都不继承交互 shell 的 PATH；
# EAS 的 step 之间也不传 env——所以这里自己补 rustup 默认位置，不靠调用方。
export CARGO_HOME="${CARGO_HOME:-$HOME/.cargo}"
export RUSTUP_HOME="${RUSTUP_HOME:-$HOME/.rustup}"
export PATH="$CARGO_HOME/bin:$PATH"
if [ -z "${BKV_SKIP_CARGO_CHECK:-}" ] && ! command -v cargo >/dev/null; then
  echo "✗ 找不到 cargo：先装 Rust toolchain（https://rustup.rs），版本 ≥ Cargo.toml 的 rust-version" >&2
  exit 1
fi
