# Fotiva 2.1.0

Importa fotos y vídeos de una cámara por USB, tarjeta o Wi-Fi. Fotiva está diseñada especialmente para la **Sony α6000 (ILCE-6000)** y también admite otras cámaras que exponen una unidad montada o un servicio compatible. La biblioteca y el editor funcionan localmente sin cuenta.

| Plataforma | Instalador | Portátil |
| --- | --- | --- |
| Linux x86-64 | [Instalador .run](https://github.com/SebastianDeJesusHdz2/Fotiva/releases/latest/download/Fotiva-Linux-x86_64.run) | [AppImage](https://github.com/SebastianDeJesusHdz2/Fotiva/releases/latest/download/Fotiva.AppImage) |
| Windows x64 | [Instalador .exe](https://github.com/SebastianDeJesusHdz2/Fotiva/releases/latest/download/Fotiva-Windows-x64-Setup.exe) | [ZIP](https://github.com/SebastianDeJesusHdz2/Fotiva/releases/latest/download/Fotiva-Windows-x64.zip) |

![Importar fotos y vídeos mediante Wi-Fi directo](docs/capturas/importar.png)

## Conectar la Sony α6000

| Conexión | Qué puedes importar |
| --- | --- |
| Wi-Fi de fábrica, Enviar a smartphone | JPEG y MP4 que la cámara anuncie. Sony convierte los RAW a JPEG y excluye los vídeos AVCHD en este modo. |
| USB en almacenamiento masivo o tarjeta | JPEG, ARW, MP4 y archivos MTS de AVCHD originales. |
| Recipe Lab, si ya está disponible en la cámara | Los originales compatibles que publique su servicio de transferencia. |

**Wi-Fi.** En la cámara, abre **Inalámbrico → Enviar a smartphone → Selecc. en smartphone**. Conecta la computadora a la red DIRECT de la Sony y pulsa **Conectar cámara**. Si falla la detección, introduce la IPv4 local. Si falta un vídeo, revisa si se grabó en MP4 y si aparece entre los elementos compartidos. Para AVCHD utiliza el cable o la tarjeta. Consulta la [guía oficial de Sony](https://helpguide.sony.net/gbmig/45349334/v1/es/contents/TP0000381867.html).

**Cable.** Conecta la cámara encendida con un cable USB de datos. En **Conexión USB** elige **Almacenam. masivo** y selecciona **Sony · USB** en Fotiva. Si la detección automática falla, monta la unidad desde el sistema y selecciona su raíz en **Otra cámara · USB o tarjeta montada**. Elegir solo DCIM puede dejar fuera MP_ROOT o PRIVATE. La importación copia archivos individuales. Para conservar menús, listas y enlaces entre clips AVCHD, guarda también una copia completa de la tarjeta antes de formatearla.

## Otras cámaras

- **USB o tarjeta montada.** Selecciona la raíz de la unidad para buscar en DCIM, PRIVATE, AVCHD, MP_ROOT, M4ROOT, VIDEO, MOVIE, CLIPS001 y CONTENTS. Para otras estructuras, elige **Tarjeta o carpeta local**.
- **Wi-Fi DLNA.** Conecta ambos equipos a la misma red e introduce la URL HTTP local de control del servicio UPnP ContentDirectory de la cámara. Fotiva consulta el contenedor raíz 0 y admite recursos JPEG y de vídeo del mismo dispositivo. La dirección de la página web de administración no suele ser la URL de control.
- **Carpetas compartidas.** Si el sistema ya ha montado una carpeta de red, puedes abrirla directamente.
- La compatibilidad depende del modo de conexión. Fotiva no implementa cada protocolo propietario ni controla directamente dispositivos que solo exponen PTP o MTP sin una ruta de archivos.

Las extensiones reconocidas incluyen JPEG, ARW, NEF, CR2, CR3, DNG, RAF, RW2, ORF, SRW, PEF, MP4, MOV, M4V, MTS, M2TS, AVI, MXF, MPG, MPEG, MKV y WebM. La lectura de un RAW depende del modelo, la compresión y LibRaw. Poder transferir un vídeo no garantiza que el reproductor integrado decodifique su códec. **Mostrar archivo** permite localizar el original.

## Organizar y editar

![Biblioteca con búsqueda y filtros](docs/capturas/biblioteca.png)

1. Elige el destino fuera de la tarjeta. Filtra JPEG, RAW o vídeo. **Seleccionar visibles** abarca todas las páginas del filtro. Puedes dar nombre a la sesión y añadir subcarpetas por año y mes según la fecha disponible al enumerar los archivos.
2. La transferencia muestra velocidad y tiempo estimados. Se comprueban tamaños conocidos y estructuras básicas del archivo. La detección de duplicados compara SHA-256 con los originales catalogados en ese destino. En Wi-Fi puede hacer falta descargar el contenido para comprobarlo.
3. Si se interrumpe una descarga, vuelve a seleccionar el archivo. Fotiva puede continuar entre sesiones cuando el servidor proporciona tamaño, identificador ETag fuerte estable y rangos compatibles. En otros casos puede necesitar empezar de nuevo.
4. En la biblioteca, busca por nombre, etiquetas, sesión, cámara, ISO, focal u objetivo. Usa las casillas, Ctrl o Mayús para elegir varias tomas. **Ráfagas posibles** aproxima grupos por fecha, modelo y formato. **Papelera** oculta entradas del catálogo y permite restaurarlas. Los originales permanecen en disco.
5. Usa las flechas para navegar, la rueda para ajustar el zoom o **100 %** para ver píxeles reales. Selecciona dos fotos y pulsa **Comparar**. En RAW usa **Revelar RAW** para trabajar con los datos del sensor cuando el formato sea compatible.

![Editor con histograma RGB y controles de exposición](docs/capturas/visor.png)

El editor permite ajustar exposición, sombras, luces, saturación, contraste, temperatura y nitidez, aplicar ajustes preestablecidos, girar y recortar desde el centro. La alerta de exposición solo aparece en la vista previa. Guarda una copia JPG, PNG o WebP con un nombre nuevo. La edición por lotes aplica los ajustes a los JPEG seleccionados y pide el destino de cada copia. Los metadatos originales no se garantizan en las copias editadas.

### Fondo y tema

Fotiva busca archivos numerados como `1.png`, `2.jpg` o `3.webp` en `Personalizacion/Discord` dentro de Documentos. Las imágenes se leen desde tu equipo y se mantienen en su carpeta original.

- Pulsa **Fondo** o **Ctrl+B** para elegir otra imagen al azar sin repetir la actual.
- Usa **•••** para seleccionar una imagen, cambiar la carpeta o volver a la detección automática. Se admiten PNG, JPEG y WebP de hasta 40 MB por archivo.
- Ajusta **Visibilidad** o haz clic derecho en **Fondo** para ocultarlo y volver a mostrarlo. Fotiva recuerda los ajustes al reiniciar.
- Pulsa **Tema** para alternar entre claro y oscuro. La flecha circular consulta las publicaciones de GitHub bajo demanda.

## Instalación

En Linux, ejecuta `sh Fotiva-Linux-x86_64.run` para instalar la aplicación en `~/.local/opt/fotiva` y añadirla al menú. Si prefieres usar el archivo portátil, ejecuta `chmod +x Fotiva.AppImage` y ábrelo. En Windows abre el instalador o extrae el ZIP completo y ejecuta Fotiva.exe. La aplicación incluye Electron y LibRaw WASM. Para detectar y montar una cámara usa las herramientas de red y almacenamiento del sistema.

## Historial de versiones

### [2.1.0](https://github.com/SebastianDeJesusHdz2/Fotiva/releases/tag/v2.1.0)

Se corrigió el bloqueo de las imágenes de fondo, se añadió el cambio aleatorio por carpeta y se guardan las preferencias en el catálogo local. La biblioteca reutiliza búsquedas y consultas, encuentra palabras sin acentos y conserva el orden de importación al editar metadatos. La selección individual calcula el tamaño de forma incremental y los filtros de importación vuelven a la primera página.

### [2.0.0](https://github.com/SebastianDeJesusHdz2/Fotiva/releases/tag/v2.0.0)

Incorpora vídeo por USB y Wi-Fi, carpetas de cámaras de otras marcas, DLNA, catálogo SQLite, caché de miniaturas, galería paginada, visor ampliable, revelado RAW, editor, álbumes, favoritos, etiquetas, puntuaciones, papelera y estadísticas. Añade instaladores de usuario para Linux y Windows. La primera apertura migra el índice de 1.0.0 y conserva el archivo biblioteca.json anterior.

### [1.0.0](https://github.com/SebastianDeJesusHdz2/Fotiva/releases/tag/v1.0.0)

Primera versión para la Sony α6000. Introdujo importación de JPEG y ARW, conexión directa con Sony y Recipe Lab, lectura de tarjetas, sesiones, detección de duplicados, metadatos EXIF y visor con previsualización JPEG.

## Compilar y probar

En Linux, `bash packaging/build.sh` genera los cuatro paquetes y SHA256SUMS.txt en dist. Requiere Bash, curl, GNU coreutils, unzip, zip, mksquashfs y makensis. El script descarga Node, Electron y el runtime AppImage.

Con Node 24, ImageMagick y las dependencias de desktop instaladas, ejecuta `FOTIVA_SYNTHETIC=1 node --test tests/*.test.cjs` para probar transferencias locales y servidores simulados. Para usar una muestra real, ejecuta `bash tests/prepare-fixtures.sh` y después `node --test tests/*.test.cjs`. La validación de 2.1.0 utilizó datos de prueba, sin cámara física. Las capturas muestran imágenes de demostración.

Referencias del proyecto: [ImagingEdge4Linux](https://github.com/schorschii/ImagingEdge4Linux), [Recipe Lab](https://github.com/voxivoid/recipe-lab-sony-pmca/blob/v1.17.3/docs/DEVELOPMENT.md#transfer-to-phone) y [LibRaw WASM](https://github.com/ybouane/LibRaw-Wasm).
