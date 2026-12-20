#!/bin/sh
# The iOS Xcode project's "Build Rust Code" phase: the app's library for
# the arches Xcode builds, put where the project links it from
# (gen/apple/Externals/<arch>/<configuration>/libapp.a).
#
# Under `cargo tauri ios build`, `run` or `dev` this is that command's
# `cargo tauri ios xcode-script`, which asks it for its options. A build
# started in Xcode has no such command to ask (it says "the `tauri ios dev`
# or `tauri ios build` command must be running"), so the library is built
# here as `cargo tauri ios build` builds it: the pages embedded
# (tauri/custom-protocol), the profile of Xcode's configuration.
set -eu

export PATH="$HOME/.cargo/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"

tauri=$(cd "$(dirname "$0")/../src-tauri" && pwd)
apple="$tauri/gen/apple"

# The command removes the file when it exits.
if [ -e "$apple/.tauri/cli-options-server.json" ]; then
  exec cargo tauri ios xcode-script "$@"
fi

case "${CONFIGURATION:?}" in
  release) profile=release; release=--release ;;
  *) profile=debug; release= ;;
esac

case "${PLATFORM_DISPLAY_NAME:?}" in
  "iOS Simulator")
    # As xcode-script does: the simulator runs this Mac's arch.
    case $(uname -m) in arm64) arches=arm64 ;; *) arches=x86_64 ;; esac ;;
  iOS) arches=${ARCHS:?} ;;
  *) echo "error: no Rust target for $PLATFORM_DISPLAY_NAME" >&2; exit 1 ;;
esac

for arch in $arches; do
  case "$PLATFORM_DISPLAY_NAME:$arch" in
    "iOS Simulator:arm64") triple=aarch64-apple-ios-sim ;;
    "iOS Simulator:x86_64") triple=x86_64-apple-ios ;;
    iOS:arm64) triple=aarch64-apple-ios ;;
    *) echo "error: no Rust target for $PLATFORM_DISPLAY_NAME $arch" >&2; exit 1 ;;
  esac
  rustup target list --installed | grep -qx "$triple" || rustup target add "$triple"
  # Xcode's SDKROOT is the phone's SDK; the build scripts are built for
  # this Mac, and cc finds the phone's SDK through xcrun by itself.
  # shellcheck disable=SC2086
  env -u SDKROOT cargo build --manifest-path "$tauri/Cargo.toml" --lib \
    --target "$triple" --no-default-features --features tauri/custom-protocol $release
  mkdir -p "$apple/Externals/$arch/$profile"
  cp "$tauri/target/$triple/$profile/libshellder.a" "$apple/Externals/$arch/$profile/libapp.a"
done
