# Fotiva

Importa y revisa tus fotos de la **Sony α6000** en Linux y Windows. Explora
miniaturas, abre una foto en grande y guarda los JPEG y ARW disponibles sin
modificar sus bytes originales.

**[Descargar para Linux · AppImage](https://github.com/SebastianDeJesusHdz2/Fotiva/releases/latest/download/Fotiva.AppImage)**
· **[Descargar para Windows · ZIP portátil](https://github.com/SebastianDeJesusHdz2/Fotiva/releases/latest/download/Fotiva-Windows-x64.zip)**
· [Versiones y sumas de verificación](https://github.com/SebastianDeJesusHdz2/Fotiva/releases)

![Pantalla de importación con las fuentes de la Sony α6000](docs/capturas/importar.png)

| Origen | Archivos |
| --- | --- |
| Sony por Wi-Fi directo con «Enviar a smartphone» | JPEG, incluidas las conversiones que entrega la cámara |
| Sony por USB en almacenamiento masivo, tarjeta o carpeta local | JPEG y ARW originales |
| Wi-Fi directo con Recipe Lab ya disponible en la cámara | JPEG y ARW originales |

Selecciona JPEG, RAW o ambos. Fotiva organiza las fotos en carpetas de sesión,
avisa si una descarga se interrumpe y detecta duplicados por contenido,
incluso cuando los nombres de archivo se repiten. La biblioteca muestra
metadatos EXIF y abre la vista JPEG incrustada de un ARW cuando está
disponible.

![Biblioteca con miniaturas JPEG y RAW](docs/capturas/biblioteca.png)

![Visor de foto con información del archivo](docs/capturas/visor.png)

## Empezar

- **Linux x86_64.** Marca la AppImage como ejecutable y ábrela. Por ejemplo,
  `chmod +x Fotiva.AppImage` y `./Fotiva.AppImage`. Puedes copiarla a la
  carpeta que prefieras.
- **Windows x64.** Extrae el ZIP completo y ejecuta `Fotiva.exe` dentro de la
  carpeta extraída.

### Wi-Fi directo de Sony

1. En la cámara, abre **Inalámbrico → Enviar a smartphone → Selecc. en smartphone**.
2. Conecta la computadora a la red DIRECT que muestra la Sony.
3. En Fotiva, elige **Sony · Wi-Fi directo (JPEG)** y pulsa **Conectar cámara**.
   La dirección se detecta automáticamente y se puede introducir de forma manual.

Sony entrega JPEG en este modo, incluso cuando la toma original era RAW.
[Manual de la Sony α6000](https://helpguide.sony.net/gbmig/45349334/v1/es/contents/TP0000381867.html)

### Originales JPEG y ARW

Conecta la Sony por USB en modo **Almacenam. masivo** y elige **Sony · USB
(JPEG y RAW)**. La opción **Tarjeta o carpeta local** también abre DCIM o una
carpeta que reciba archivos de PlayMemories Home. Si tu cámara ya ejecuta
Recipe Lab, puedes elegir su modo de transferencia por Wi-Fi para recibir
originales sin cable. [Enviar a ordenador con Sony](https://helpguide.sony.net/gbmig/45349334/v1/es/contents/TP0000381865.html)
· [Protocolo de transferencia de Recipe Lab](https://github.com/voxivoid/recipe-lab-sony-pmca/blob/v1.17.3/docs/DEVELOPMENT.md#transfer-to-phone)

## Compilar y probar

En Linux, `./packaging/build.sh` genera los paquetes en `dist/`. Requiere
Bash, curl, GNU coreutils, unzip, zip y mksquashfs. La compilación descarga
Electron, Node y el runtime de AppImage en `.build/`.

Para preparar las muestras de prueba, ejecuta `./tests/prepare-fixtures.sh`
con ImageMagick disponible. Después ejecuta
`node --test tests/transfers.test.cjs` con Node 24 y las dependencias de
`desktop/` instaladas.

El cliente Wi-Fi de Sony usa el formato documentado por [ImagingEdge4Linux](https://github.com/schorschii/ImagingEdge4Linux).
Las capturas usan fotos de muestra CC0 de [raw.pixls.us](https://raw.pixls.us/).
