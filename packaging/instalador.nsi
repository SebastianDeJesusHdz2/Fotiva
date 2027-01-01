Unicode true
!include "MUI2.nsh"
Name "Fotiva"
OutFile "..\dist\Fotiva-Windows-x64-Setup.exe"
InstallDir "$LOCALAPPDATA\Programs\Fotiva"
RequestExecutionLevel user
SetCompressor zlib
!define MUI_ICON "..\assets\fotiva.ico"
!define MUI_FINISHPAGE_RUN "$INSTDIR\App\Fotiva.exe"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "Spanish"
!define KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\Fotiva"
Section
  SetOutPath "$INSTDIR\App"
  File /r "..\.build\win32-stage\*"
  WriteUninstaller "$INSTDIR\Desinstalar.exe"
  CreateShortcut "$SMPROGRAMS\Fotiva.lnk" "$INSTDIR\App\Fotiva.exe"
  WriteRegStr HKCU "${KEY}" "DisplayName" "Fotiva"
  WriteRegStr HKCU "${KEY}" "DisplayVersion" "2.0.0"
  WriteRegStr HKCU "${KEY}" "DisplayIcon" "$INSTDIR\App\Fotiva.exe"
  WriteRegStr HKCU "${KEY}" "UninstallString" '"$INSTDIR\Desinstalar.exe"'
SectionEnd
Section "Uninstall"
  Delete "$SMPROGRAMS\Fotiva.lnk"
  RMDir /r "$INSTDIR\App"
  Delete "$INSTDIR\Desinstalar.exe"
  RMDir "$INSTDIR"
  DeleteRegKey HKCU "${KEY}"
SectionEnd
