; MiPDF Personal — Instalador nativo para Windows (x64)
; Compilado con NSIS 3 (Unicode + MUI2 en Español)

Unicode True
!include "MUI2.nsh"
!include "FileFunc.nsh"

!define APP_NAME "MiPDF"
!define APP_DISPLAY_NAME "MiPDF — Suite Personal de PDF"
!define APP_VERSION "1.0.0"
!define APP_PUBLISHER "MiPDF Personal"
!define APP_EXE "MiPDF.exe"
!define UNINSTALL_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\MiPDF"

Name "${APP_NAME} ${APP_VERSION}"
OutFile "..\release\MiPDF-Setup-${APP_VERSION}-x64.exe"
InstallDir "$LOCALAPPDATA\Programs\${APP_NAME}"
InstallDirRegKey HKCU "${UNINSTALL_KEY}" "InstallLocation"
RequestExecutionLevel user

; Compresión LZMA sólida para un instalador más compacto
SetCompressor /SOLID lzma

; Iconos del instalador y desinstalador
!define MUI_ICON "..\assets\icon.ico"
!define MUI_UNICON "..\assets\icon.ico"
!define MUI_ABORTWARNING

; Personalización de la página de bienvenida y finalización
!define MUI_WELCOMEPAGE_TITLE "Bienvenido al instalador de ${APP_NAME}"
!define MUI_WELCOMEPAGE_TEXT "Este asistente instalará ${APP_NAME} ${APP_VERSION} en tu equipo.$\r$\n$\r$\nIncluye herramientas locales y privadas para unir, dividir, extraer hojas, comprimir y rotar documentos PDF sin conexión a internet.$\r$\n$\r$\nHaz clic en Siguiente para continuar."

!define MUI_FINISHPAGE_RUN "$INSTDIR\${APP_EXE}"
!define MUI_FINISHPAGE_RUN_TEXT "Ejecutar ${APP_NAME} ahora"

; Páginas del instalador
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH

; Páginas del desinstalador
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES

; Idioma español
!insertmacro MUI_LANGUAGE "Spanish"

; Metadatos de versión del instalador .exe
VIProductVersion "1.0.0.0"
VIAddVersionKey /LANG=${LANG_SPANISH} "ProductName" "${APP_NAME}"
VIAddVersionKey /LANG=${LANG_SPANISH} "CompanyName" "${APP_PUBLISHER}"
VIAddVersionKey /LANG=${LANG_SPANISH} "FileDescription" "Instalador de ${APP_DISPLAY_NAME}"
VIAddVersionKey /LANG=${LANG_SPANISH} "FileVersion" "${APP_VERSION}"
VIAddVersionKey /LANG=${LANG_SPANISH} "ProductVersion" "${APP_VERSION}"
VIAddVersionKey /LANG=${LANG_SPANISH} "LegalCopyright" "Copyright (C) 2026 ${APP_PUBLISHER}"

Section "Instalar ${APP_NAME}" SecMain
  SectionIn RO
  SetOutPath "$INSTDIR"

  ; Copiar todos los archivos empaquetados de la aplicación Electron Windows x64
  File /r "..\release\win-unpacked\*.*"

  ; Copiar icono para accesos directos y Panel de Control
  File "..\assets\icon.ico"

  ; Crear accesos directos en el Menú Inicio y Escritorio
  CreateDirectory "$SMPROGRAMS\${APP_NAME}"
  CreateShortCut "$SMPROGRAMS\${APP_NAME}\${APP_NAME}.lnk" "$INSTDIR\${APP_EXE}" "" "$INSTDIR\icon.ico" 0
  CreateShortCut "$SMPROGRAMS\${APP_NAME}\Desinstalar ${APP_NAME}.lnk" "$INSTDIR\Uninstall.exe" "" "$INSTDIR\icon.ico" 0
  CreateShortCut "$DESKTOP\${APP_NAME}.lnk" "$INSTDIR\${APP_EXE}" "" "$INSTDIR\icon.ico" 0

  ; Crear desinstalador
  WriteUninstaller "$INSTDIR\Uninstall.exe"

  ; Calcular tamaño instalado para "Aplicaciones instaladas" de Windows
  ${GetSize} "$INSTDIR" "/S=0K" $0 $1 $2
  IntFmt $0 "0x%08X" $0

  ; Registrar en Agregar o quitar programas (HKCU)
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayName" "${APP_DISPLAY_NAME}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayVersion" "${APP_VERSION}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "Publisher" "${APP_PUBLISHER}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayIcon" "$INSTDIR\icon.ico"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "${UNINSTALL_KEY}" "QuietUninstallString" '"$INSTDIR\Uninstall.exe" /S'
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoRepair" 1
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "EstimatedSize" "$0"
SectionEnd

Section "Uninstall"
  ; Eliminar accesos directos
  Delete "$DESKTOP\${APP_NAME}.lnk"
  Delete "$SMPROGRAMS\${APP_NAME}\${APP_NAME}.lnk"
  Delete "$SMPROGRAMS\${APP_NAME}\Desinstalar ${APP_NAME}.lnk"
  RMDir "$SMPROGRAMS\${APP_NAME}"

  ; Eliminar archivos de la aplicación
  RMDir /r "$INSTDIR"

  ; Eliminar registro de Windows
  DeleteRegKey HKCU "${UNINSTALL_KEY}"
SectionEnd
