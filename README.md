# MiPDF — Suite personal de PDF para Windows

Aplicación de escritorio para Windows (x64), 100% local y sin conexión, pensada como tu versión personal y privada de iLovePDF.

## Instalador listo para Windows

El instalador empaquetado con asistente en español (NSIS) está listo en:

- `release/MiPDF-Setup-1.0.0-x64.exe`

Incluye:
- Asistente de instalación en español con elección de carpeta (`%LOCALAPPDATA%\Programs\MiPDF`, sin requerir permisos de administrador).
- Accesos directos en el Escritorio y el Menú Inicio con icono propio.
- Desinstalador limpio registrado en *Aplicaciones instaladas* de Windows.

> **Nota sobre Windows SmartScreen:** Al ser una aplicación personal compilada localmente sin certificado comercial de firma de código, la primera vez Windows Defender SmartScreen puede mostrar *"Windows protegió su PC"*. Haz clic en **Más información → Ejecutar de todas formas**.

## Funciones incluidas

1. **Unir PDF (Merge):** Combina varios PDF, previsualiza portadas, reordena arrastrando tarjetas o por orden A–Z / Z–A.
2. **Dividir PDF (Split):** Divide por rangos personalizados (con opción de unir rangos), por intervalos fijos cada `N` páginas, o separa todas las páginas. Permite guardar en una carpeta de Windows o empaquetado en `.zip`.
3. **Extraer hojas específicas:** Haz clic (o `Shift + clic`) sobre miniaturas reales de cada página o escribe expresiones como `1, 3, 5-8, 12` sincronizadas en tiempo real. Exporta en un solo PDF o en archivos independientes.
4. **Comprimir PDF:** 3 niveles (*Extrema*, *Recomendada*, *Baja*) que optimizan estructura e imágenes incrustadas conservando el texto seleccionable, más un modo opcional de *Optimización profunda* para PDFs escaneados o muy pesados. Soporta lotes y muestra el porcentaje exacto ahorrado.
5. **Rotar hoja y hojas específicas:** Botones rápidos `−90°` y `+90°` directamente sobre cada hoja individual, además de selección múltiple por clic, rango numérico o filtros (*Impares*, *Pares*, *Horizontales*, *Verticales*) con rotación animada en vivo.

## Recompilar desde el código fuente

```bash
npm install
npm run test:engine
npm run build:win
```
