#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
mkdir -p tmp
clang -fobjc-arc -mmacosx-version-min=14.0 -framework AppKit -framework ApplicationServices -framework CoreGraphics qa/picker-smoke.m src-tauri/native/mac.m -o tmp/picker-smoke
./tmp/picker-smoke
