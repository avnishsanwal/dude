; Dude's installer, made with Inno Setup: iscc /DDudeVer=1.2.3 /DSrc=<folder with Dude.exe> setup.iss
; Installs for the person who runs it, so it never asks for an administrator password.
#ifndef Id
  #define Id "Dude"
#endif
#ifndef Name
  #define Name "Dude"
#endif
[Setup]
AppId={#Id}-DudeHub
AppName={#Name}
AppVersion={#DudeVer}
AppVerName={#Name} {#DudeVer}
AppPublisher=DudeHub Digital
AppPublisherURL=https://project.dudehub.in
VersionInfoVersion={#DudeVer}
DefaultDirName={localappdata}\Programs\{#Name}
PrivilegesRequired=lowest
DisableProgramGroupPage=yes
DisableDirPage=yes
DisableReadyPage=yes
DisableWelcomePage=yes
OutputDir=out
OutputBaseFilename={#Id}-Setup
SetupIconFile=dude.ico
UninstallDisplayIcon={app}\Dude.exe
UninstallDisplayName={#Name}
WizardStyle=modern
Compression=lzma2
SolidCompression=yes
MinVersion=10.0.17763
CloseApplications=force
RestartApplications=no
[Tasks]
Name: startup; Description: "Start Dude when I sign in to Windows"; Flags: checkedonce
Name: desktop; Description: "Put an icon on the desktop"; Flags: unchecked
[InstallDelete]
Type: filesandordirs; Name: "{app}\runtimes"
[Files]
Source: "{#Src}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs; Excludes: "*.pdb,*.xml"
[Icons]
Name: "{autoprograms}\{#Name}"; Filename: "{app}\Dude.exe"
Name: "{autodesktop}\{#Name}"; Filename: "{app}\Dude.exe"; Tasks: desktop
[Registry]
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: string; ValueName: "{#Id}"; ValueData: """{app}\Dude.exe"" --background"; Tasks: startup; Check: not Updating
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: none; ValueName: "{#Id}"; Flags: uninsdeletevalue dontcreatekey
Root: HKCU; Subkey: "Software\Classes\dude-mac"; ValueType: none; Flags: uninsdeletekey dontcreatekey
[Run]
Filename: "{app}\Dude.exe"; Description: "Open Dude"; Flags: nowait postinstall skipifsilent
Filename: "{app}\Dude.exe"; Flags: nowait; Check: Updating
[UninstallDelete]
Type: filesandordirs; Name: "{localappdata}\{#Id}"
[Code]
function Updating: Boolean;
begin
  Result := ExpandConstant('{param:UPDATE|0}') = '1';
end;
// an update starts while Dude is still closing: wait for it
function InitializeSetup: Boolean;
var I: Integer;
begin
  for I := 1 to 60 do
    if CheckForMutexes('Local\{#Id}-Running') then Sleep(250);
  Result := True;
end;
function InitializeUninstall: Boolean;
begin
  Result := True;
  while Result and CheckForMutexes('Local\{#Id}-Running') do
    Result := SuppressibleMsgBox('Quit Dude first: right-click its icon beside the clock and choose Quit Dude.', mbInformation, MB_OKCANCEL, IDCANCEL) = IDOK;
end;
