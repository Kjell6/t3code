#!/bin/sh
# Builds the sidebar-glass capture helper into ~/.t3/sidebar-glass/capture.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
mkdir -p "$HOME/.t3/sidebar-glass"
swiftc -O "$here/capture.swift" -o "$HOME/.t3/sidebar-glass/capture"
echo "installed $HOME/.t3/sidebar-glass/capture"
