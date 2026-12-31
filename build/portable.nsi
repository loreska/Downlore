Section
  ; Downlore: what the portable EXE does. It takes the place of the section of
  ; electron-builder, which unpacks everything at every start (build/splash.js).
  ;
  ; The files stay in %LOCALAPPDATA%\Downlore\app\<version>-<fingerprint>:
  ;   <name>.new  unpacked, but no session has ended well yet;
  ;   <name>.ok   used once from start to end: next time it only has to be opened.
  ; The number and size of the files are compared at every start. If something is
  ; not right the folder is made again; if it cannot be, everything goes to the
  ; temporary folder, as before.
  Var /GLOBAL dlBase
  Var /GLOBAL dlName
  Var /GLOBAL dlMutex
  Var /GLOBAL dlHold
  Var /GLOBAL dlKept
  Var /GLOBAL dlFresh
  Var /GLOBAL dlUsed

  InitPluginsDir
  SetOutPath $PLUGINSDIR
  File "/oname=@SPLASH_NAME@" "@SPLASH@"
  System::Call 'kernel32::GetCurrentProcessId() i .r9'
  Exec '"$PLUGINSDIR\@SPLASH_NAME@" $9'

  !system 'node "@MEASURE@" "@UNPACKED@" "@MEASURED@"' = 0
  !include "@MEASURED@"
  StrCpy $dlBase "$LOCALAPPDATA\Downlore\app"
  StrCpy $dlName "${VERSION}-${DL_ID}"
  StrCpy $INSTDIR "$dlBase\$dlName"
  StrCpy $dlHold ""
  StrCpy $dlKept 1
  StrCpy $dlFresh 0
  StrCpy $dlUsed 0

  ; One at a time while the folder is examined and written.
  System::Call 'kernel32::CreateMutex(p 0, i 0, t "Local\DownloreUnpack") p .s'
  Pop $dlMutex
  System::Call 'kernel32::WaitForSingleObject(p $dlMutex, i 180000) i .r1'
  ${if} $1 = 258
    Goto dl_temporary
  ${endif}

  ${GetSize} "$INSTDIR" "/S=0B" $1 $2 $3
  ${if} $1 == ${DL_BYTES}
  ${andif} $2 == ${DL_FILES}
    IfFileExists "$dlBase\$dlName.ok" dl_run 0
  ${endif}
  ; A program that is running cannot be opened for writing.
  ${if} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
    ClearErrors
    FileOpen $4 "$INSTDIR\${APP_EXECUTABLE_FILENAME}" a
    ${if} ${Errors}
      StrCpy $dlUsed 1
    ${else}
      FileClose $4
    ${endif}
  ${endif}
  ${if} $dlUsed = 1
    ${if} $1 == ${DL_BYTES}
    ${andif} $2 == ${DL_FILES}
      Goto dl_run
    ${endif}
    Goto dl_temporary
  ${endif}

  Delete "$dlBase\$dlName.ok"
  Delete "$dlBase\$dlName.new"
  RMDir /r "$INSTDIR"
  IfFileExists "$INSTDIR\*.*" dl_temporary 0
  StrCpy $dlFresh 1
  Call dlUnpack
  ${GetSize} "$INSTDIR" "/S=0B" $1 $2 $3
  ${if} $1 == ${DL_BYTES}
  ${andif} $2 == ${DL_FILES}
    ClearErrors
    FileOpen $4 "$dlBase\$dlName.new" w
    FileClose $4
    Goto dl_run
  ${endif}
  ; Full disk, folder not writable, a file taken away: try the usual place.
  RMDir /r "$INSTDIR"

  dl_temporary:
  StrCpy $dlKept 0
  StrCpy $INSTDIR "$PLUGINSDIR\app"
  Call dlUnpack

  dl_run:
  ; While this is open nobody else can remove the program.
  ClearErrors
  FileOpen $dlHold "$INSTDIR\${APP_EXECUTABLE_FILENAME}" r
  ${if} ${Errors}
    StrCpy $dlHold ""
  ${endif}
  System::Call 'kernel32::ReleaseMutex(p $dlMutex)'

  SetOutPath $INSTDIR
  System::Call 'Kernel32::SetEnvironmentVariable(t, t)i ("PORTABLE_EXECUTABLE_DIR", "$EXEDIR").r0'
  System::Call 'Kernel32::SetEnvironmentVariable(t, t)i ("PORTABLE_EXECUTABLE_FILE", "$EXEPATH").r0'
  System::Call 'Kernel32::SetEnvironmentVariable(t, t)i ("PORTABLE_EXECUTABLE_APP_FILENAME", "${APP_FILENAME}").r0'
  ${StdUtils.GetAllParameters} $R0 0
  StrCpy $0 1
  ClearErrors
  ExecWait '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" $R0' $0
  ${if} ${Errors}
    StrCpy $0 1
    MessageBox MB_OK|MB_ICONEXCLAMATION "Downlore non riesce ad aprirsi. Controlla che ci sia almeno 1 GB libero sul disco e che l'antivirus non lo blocchi, poi riprova.$\r$\n$\r$\nDownlore cannot start. Check that the disk has at least 1 GB free and that the antivirus is not blocking it, then try again."
  ${endif}
  SetErrorLevel $0

  SetOutPath $EXEDIR
  ${if} $dlHold != ""
    FileClose $dlHold
  ${endif}
  ${if} $dlKept = 0
    RMDir /r $INSTDIR
  ${elseif} $0 != 0
    ; It ended badly: perhaps a damaged file. Next time it is unpacked again.
    Delete "$dlBase\$dlName.ok"
    Delete "$dlBase\$dlName.new"
  ${else}
    ${if} $dlFresh = 1
      Rename "$dlBase\$dlName.new" "$dlBase\$dlName.ok"
    ${endif}
    System::Call 'kernel32::WaitForSingleObject(p $dlMutex, i 0) i .r1'
    ${if} $1 != 258
      Call dlSweep
      System::Call 'kernel32::ReleaseMutex(p $dlMutex)'
    ${endif}
  ${endif}
SectionEnd

; Into $INSTDIR, directly: the original writes everything twice.
Function dlUnpack
  !ifndef APP_64
    !error "Only the 64-bit package is expected"
  !endif
  SetOutPath $PLUGINSDIR
  !ifdef COMPRESS
    SetCompress off
  !endif
  File "/oname=$PLUGINSDIR\app-64.7z" "${APP_64}"
  !ifdef COMPRESS
    SetCompress "${COMPRESS}"
  !endif
  SetOutPath $INSTDIR
  Nsis7z::Extract "$PLUGINSDIR\app-64.7z"
  ; Used only by installers.
  Delete "$INSTDIR\resources\elevate.exe"
  SetOutPath $PLUGINSDIR
  Delete "$PLUGINSDIR\app-64.7z"
FunctionEnd

; The folders of other versions, except those in use.
Function dlSweep
  FindFirst $5 $6 "$dlBase\*.*"
  ${dowhile} $6 != ""
    ${if} $6 != "."
    ${andif} $6 != ".."
    ${andif} $6 != $dlName
    ${andif} ${FileExists} "$dlBase\$6\*.*"
      Delete "$dlBase\$6\${APP_EXECUTABLE_FILENAME}"
      ${ifnot} ${FileExists} "$dlBase\$6\${APP_EXECUTABLE_FILENAME}"
        Delete "$dlBase\$6.ok"
        Delete "$dlBase\$6.new"
        RMDir /r "$dlBase\$6"
      ${endif}
    ${endif}
    FindNext $5 $6
  ${loop}
  FindClose $5
FunctionEnd
