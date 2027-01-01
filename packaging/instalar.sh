#!/bin/sh
set -eu
base="$HOME/.local/opt/fotiva"
datos="${XDG_DATA_HOME:-$HOME/.local/share}"
mkdir -p "$base" "$datos/applications" "$datos/icons/hicolor/256x256/apps"
temporal=$(mktemp "$base/.instalacion.XXXXXX")
trap 'rm -f "$temporal"' EXIT
linea=$(awk '/^__APPIMAGE__$/ { print NR + 1; exit }' "$0")
tail -n +"$linea" "$0" > "$temporal"
printf '%s  %s\n' '@SHA256@' "$temporal" | sha256sum -c -
chmod 755 "$temporal"
mv -f "$temporal" "$base/Fotiva.AppImage"
printf '%s' '@ICONO@' | base64 -d > "$datos/icons/hicolor/256x256/apps/org.fotiva.Fotiva.png"
cat > "$datos/applications/org.fotiva.Fotiva.desktop" <<DESKTOP
[Desktop Entry]
Type=Application
Name=Fotiva
Comment=Importa fotos y vídeos desde tu cámara
Exec="$base/Fotiva.AppImage"
Icon=org.fotiva.Fotiva
StartupWMClass=org.fotiva.Fotiva
Terminal=false
Categories=Graphics;Photography;
DESKTOP
echo "Fotiva instalado en $base. Ábrelo desde el menú de aplicaciones."
exit 0
__APPIMAGE__
