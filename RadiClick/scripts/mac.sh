#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
if ! command -v cargo >/dev/null && [ -f "$HOME/.cargo/env" ]; then
    . "$HOME/.cargo/env"
fi
# Command Line Tools may ship a newer SDK that the toolchain cannot use yet.
if [ -z "${SDKROOT:-}" ] && [ "$(xcode-select -p)" = "/Library/Developer/CommandLineTools" ]; then
    export SDKROOT=/Library/Developer/CommandLineTools/SDKs/MacOSX.sdk
fi
if [ ! -d node_modules ]; then npm ci; fi
case "${1:-dev}" in
    dev) npm run tauri dev ;;
    check)
        npm run check
        cargo fmt --manifest-path src-tauri/Cargo.toml -- --check
        cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
        ;;
    package)
        # Keep the local home directory out of the released binary.
        CI=true RUSTFLAGS="--remap-path-prefix=$HOME=/home ${RUSTFLAGS:-}" \
            npm run tauri build -- --bundles app,dmg
        ;;
    receiver)
        mkdir -p artifacts/QA
        root=artifacts/QA/Receiver.app/Contents
        mkdir -p "$root/MacOS"
        clang -fobjc-arc -mmacosx-version-min=14.0 -framework AppKit -framework CoreGraphics qa/receiver-mac.m -o "$root/MacOS/Receiver"
        cp qa/receiver.plist "$root/Info.plist"
        codesign --force -s - "$root/.."
        ;;
    *) echo "Usage: scripts/mac.sh [dev|check|package|receiver]" >&2; exit 2 ;;
esac
