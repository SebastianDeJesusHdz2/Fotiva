#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "$0")/.."
base=$PWD
version=45.8.2
node_version=24.24.0
mkdir -p .build/downloads dist
downloads="$base/.build/downloads"
tools="$base/.build"
export TMPDIR="$tools"
export npm_config_cache="$tools/npm-cache"

fetch() {
  if [ ! -s "$2" ]; then
    curl -fsSL --retry 3 "$1" -o "$2.tmp"
    mv -- "$2.tmp" "$2"
  fi
}

if [ ! -x "$tools/node-v$node_version-linux-x64/bin/node" ]; then
  node_url="https://nodejs.org/dist/v$node_version"
  fetch "$node_url/SHASUMS256.txt" "$downloads/node-shasums"
  node_package="node-v$node_version-linux-x64.tar.xz"
  fetch "$node_url/$node_package" "$downloads/$node_package"
  (cd "$downloads"; awk -v file="$node_package" '$2 == file' node-shasums | sha256sum -c -)
  tar -xJf "$downloads/$node_package" -C "$tools"
fi
export PATH="$tools/node-v$node_version-linux-x64/bin:$PATH"
if [ ! -d desktop/node_modules ]; then npm --prefix desktop ci --omit=dev --ignore-scripts --no-audit --no-fund; fi
if [ ! -d node_modules ]; then npm ci --ignore-scripts --no-audit --no-fund; fi

release="https://github.com/electron/electron/releases/download/v$version"
fetch "$release/SHASUMS256.txt" "$downloads/electron-shasums"
fetch "https://github.com/AppImage/type2-runtime/releases/download/continuous/runtime-x86_64" "$downloads/runtime-x86_64"
for platform in linux win32; do
  archive="electron-v$version-$platform-x64.zip"
  fetch "$release/$archive" "$downloads/$archive"
  (cd "$downloads"; awk -v file="*$archive" '$2 == file' electron-shasums | sha256sum -c -)
  mkdir -p "$tools/$platform-stage"
  unzip -qo "$downloads/$archive" -d "$tools/$platform-stage"
  rm -rf -- "$tools/$platform-stage/resources/app"
  mkdir -p "$tools/$platform-stage/resources/app"
  cp -a desktop/. "$tools/$platform-stage/resources/app/"
  rm -f -- "$tools/$platform-stage/resources/default_app.asar"
done

linux="$tools/linux-stage"
mv -f -- "$linux/electron" "$linux/Fotiva"
install -m755 packaging/AppRun "$linux/AppRun"
install -m644 packaging/org.fotiva.Fotiva.desktop "$linux/org.fotiva.Fotiva.desktop"
install -m644 assets/fotiva.png "$linux/org.fotiva.Fotiva.png"
ln -sfn org.fotiva.Fotiva.png "$linux/.DirIcon"
rm -f -- "$tools/linux.squashfs"
mksquashfs "$linux" "$tools/linux.squashfs" -noappend -all-root -comp zstd -Xcompression-level 12 -processors 4 -quiet
cat "$downloads/runtime-x86_64" "$tools/linux.squashfs" > dist/.Fotiva.AppImage.tmp
chmod 755 dist/.Fotiva.AppImage.tmp
mv -f -- dist/.Fotiva.AppImage.tmp dist/Fotiva.AppImage

windows="$tools/win32-stage"
node packaging/windows-resources.mjs "$windows/electron.exe" "$windows/Fotiva.exe.tmp" assets/fotiva.ico
mv -f -- "$windows/Fotiva.exe.tmp" "$windows/Fotiva.exe"
rm -- "$windows/electron.exe"
install -m644 packaging/Windows.txt "$windows/LEEME.txt"
win_root="$tools/windows-zip"
mkdir -p "$win_root"
ln -sfn "$windows" "$win_root/Fotiva"
rm -f -- dist/.Fotiva-Windows-x64.tmp.zip
(cd "$win_root"; zip -q -r "$base/dist/.Fotiva-Windows-x64.tmp.zip" Fotiva)
mv -f -- dist/.Fotiva-Windows-x64.tmp.zip dist/Fotiva-Windows-x64.zip

node --input-type=module <<'JS'
import fs from 'node:fs';
import {createHash} from 'node:crypto';
const image=fs.readFileSync('dist/Fotiva.AppImage');
const template=fs.readFileSync('packaging/instalar.sh','utf8')
  .replace('@ICONO@',fs.readFileSync('assets/fotiva.png').toString('base64'))
  .replace('@SHA256@',createHash('sha256').update(image).digest('hex'));
fs.writeFileSync('dist/Fotiva-Linux-x86_64.run',template,{mode:0o755});
fs.appendFileSync('dist/Fotiva-Linux-x86_64.run',image);
JS
makensis packaging/instalador.nsi
(cd dist; sha256sum Fotiva.AppImage Fotiva-Linux-x86_64.run Fotiva-Windows-x64{.zip,-Setup.exe} > SHA256SUMS.txt)
