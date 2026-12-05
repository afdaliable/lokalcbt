#ifndef AppVersion
  #error AppVersion is required
#endif
#ifndef BinaryPath
  #error BinaryPath is required
#endif

[Setup]
AppId={{D1725807-7F6C-42AC-8758-5A318CD7AB83}
AppName=LokalCBT
AppVersion={#AppVersion}
DefaultDirName={autopf}\LokalCBT
DefaultGroupName=LokalCBT
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
DisableProgramGroupPage=yes
OutputBaseFilename=LokalCBT-Setup-{#AppVersion}
Compression=lzma2
SolidCompression=yes
PrivilegesRequired=admin

[Files]
Source: "{#BinaryPath}"; DestDir: "{app}"; DestName: "lokalcbt.exe"; Flags: ignoreversion

[Dirs]
Name: "{commonappdata}\LokalCBT"; Permissions: users-modify; Flags: uninsneveruninstall

[Icons]
Name: "{group}\LokalCBT"; Filename: "{app}\lokalcbt.exe"; Parameters: "--data-dir ""{commonappdata}\LokalCBT"""; WorkingDir: "{app}"
Name: "{commondesktop}\LokalCBT"; Filename: "{app}\lokalcbt.exe"; Parameters: "--data-dir ""{commonappdata}\LokalCBT"""; WorkingDir: "{app}"

[Run]
Filename: "{app}\lokalcbt.exe"; Parameters: "--data-dir ""{commonappdata}\LokalCBT"""; Description: "Buka LokalCBT"; Flags: nowait postinstall skipifsilent runasoriginaluser
