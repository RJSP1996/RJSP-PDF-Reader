!macro customInstall
  ; Register per-user PDF ProgId and OpenWith entry (no admin required)
  WriteRegStr HKCU "Software\Classes\RJSP.PDFReader" "" "RJSP PDF Document"
  WriteRegStr HKCU "Software\Classes\RJSP.PDFReader\DefaultIcon" "" "$INSTDIR\RJSP PDF Reader.exe,0"
  WriteRegStr HKCU "Software\Classes\RJSP.PDFReader\shell\open\command" "" '"$INSTDIR\RJSP PDF Reader.exe" "%1"'
  WriteRegStr HKCU "Software\Classes\.pdf\OpenWithProgids" "RJSP.PDFReader" ""

  ; Register Explorer right-click menu ("Open with RJSP PDF Reader")
  WriteRegStr HKCU "Software\Classes\SystemFileAssociations\.pdf\shell\RJSPPDFReader" "" "Open with RJSP PDF Reader"
  WriteRegStr HKCU "Software\Classes\SystemFileAssociations\.pdf\shell\RJSPPDFReader" "Icon" "$INSTDIR\RJSP PDF Reader.exe,0"
  WriteRegStr HKCU "Software\Classes\SystemFileAssociations\.pdf\shell\RJSPPDFReader\command" "" '"$INSTDIR\RJSP PDF Reader.exe" "%1"'
!macroend

!macro customUnInstall
  DeleteRegValue HKCU "Software\Classes\.pdf\OpenWithProgids" "RJSP.PDFReader"
  DeleteRegKey HKCU "Software\Classes\RJSP.PDFReader"
  DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\.pdf\shell\RJSPPDFReader"
!macroend
