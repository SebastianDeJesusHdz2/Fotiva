#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "$0")/.."
project="$PWD"
install_dir="$(dirname -- "$project")"
data_dir="${XDG_DATA_HOME:-$HOME/.local/share}"
entry=org.fotiva.Fotiva
install -m755 dist/Fotiva.AppImage "$install_dir/.Fotiva.AppImage.nueva"
mv -f -- "$install_dir/.Fotiva.AppImage.nueva" "$install_dir/Fotiva.AppImage"
install -Dm644 assets/fotiva.png "$data_dir/icons/fotiva.png"
install -Dm644 assets/fotiva.png "$data_dir/icons/hicolor/256x256/apps/$entry.png"
mkdir -p .build
python3 - "$install_dir" "$data_dir" > ".build/$entry.desktop" <<'PY'
import sys
from pathlib import Path

install_dir, data_dir = map(Path, sys.argv[1:])
desktop = Path('packaging/org.fotiva.Fotiva.desktop').read_text()
executable = str(install_dir / 'Fotiva.AppImage')
for char in ('\\', '"', '`', '$'):
    executable = executable.replace(char, '\\' + char)
desktop = desktop.replace('Exec=Fotiva\n', 'Exec="' + executable + '"\n')
desktop = desktop.replace('Icon=org.fotiva.Fotiva\n', 'Icon=' + str(data_dir / 'icons/fotiva.png') + '\n')
print(desktop, end='')
PY
desktop-file-validate ".build/$entry.desktop"
install -Dm644 ".build/$entry.desktop" "$data_dir/applications/$entry.desktop"
update-desktop-database "$data_dir/applications"
if command -v kbuildsycoca6 >/dev/null; then kbuildsycoca6 --noincremental; fi
