#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "$0")/.."
card=.build/test-card/DCIM/100MSDCF
mkdir -p "$card"
raw="$card/DSC00001.ARW"
checksum=ce8b4957281a817d52a07a691e2468567b6c78223bd0b514ffc1c65b002b8d89
sample='https://raw.pixls.us/getfile.php/1971/nice/Sony%20-%20ILCE-6000%20-%2012bit%2012bit%20compressed%20%283%3A2%29.ARW'
if ! printf '%s  %s\n' "$checksum" "$raw" | sha256sum --status -c; then
  curl -fsSL --retry 2 "$sample" -o "$raw.tmp"
  printf '%s  %s\n' "$checksum" "$raw.tmp" | sha256sum -c -
  mv -- "$raw.tmp" "$raw"
fi
magick -size 640x426 gradient:'#273e30-#a4b572' -quality 91 "$card/DSC00001.JPG"
