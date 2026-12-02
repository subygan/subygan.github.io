#!/usr/bin/env bash
# hugo_latest.sh
# Find the latest Hugo from GitHub
set -euo pipefail

echo '🐹 Starting Hugo Install / Update 🐹'
echo '      Note: Please be sure to have curl and grep installed'
echo ''

url=$(curl -fsSL "https://api.github.com/repositories/11180687/releases/latest" | grep -oE 'https://[^"]+hugo_extended[^"]+(darwin-universal|macOS-64bit)\.tar\.gz' | head -n 1 || true)
if [ -z "$url" ]; then
  echo '❌ Failed to find latest Hugo macOS extended release URL' >&2
  exit 1
fi
echo "✅ Found latest version: $url"

tmp_archive=$(mktemp /tmp/hugo_latest.XXXXXX.tar.gz)
trap 'rm -f "$tmp_archive"' EXIT

curl -fsSL "$url" -o "$tmp_archive"
echo '✅ Download complete'

tar -zxf "$tmp_archive" -C /usr/local/bin hugo
echo '✅ Extracted hugo to /usr/local/bin'

echo ''
echo '👉 Current Version:' "$(hugo version)"

echo ''
echo '🎉🎉🎉 Happy Hugo-ing! 🎉🎉🎉'