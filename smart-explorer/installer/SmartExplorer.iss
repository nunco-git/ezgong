#define AppName "스마트탐색기"
#define ExeName "SmartExplorer.exe"
#ifndef AppVer
  #define AppVer "1.0.0"
#endif

[Setup]
AppId={{3F8B2D64-9A1C-4C5E-8D7F-6B0E4A92C1D3}}
AppName={#AppName}
AppVersion={#AppVer}
AppPublisher=스마트공 (smartgong.kr)
AppPublisherURL=https://smartgong.kr
DefaultDirName={localappdata}\Programs\SmartExplorer
DefaultGroupName={#AppName}
DisableProgramGroupPage=yes
DisableDirPage=auto
PrivilegesRequired=lowest
OutputDir=..\dist
OutputBaseFilename=SmartExplorer_setup
SetupIconFile=..\smart_explorer.ico
UninstallDisplayIcon={app}\{#ExeName}
UninstallDisplayName={#AppName}
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
CloseApplications=yes
RestartApplications=no
ArchitecturesInstallIn64BitMode=x64compatible

#if FileExists(SourcePath + "Korean.isl")
[Languages]
Name: "ko"; MessagesFile: "Korean.isl"
#endif

[Tasks]
Name: "desktopicon"; Description: "바탕화면에 바로가기 만들기"; GroupDescription: "바로가기:"
Name: "startup"; Description: "Windows 시작할 때 자동으로 실행 (시작프로그램 등록)"; GroupDescription: "바로가기:"; 

[Files]
Source: "..\dist\{#ExeName}"; DestDir: "{app}"; Flags: ignoreversion

[Icons]
Name: "{autoprograms}\스마트탐색기.lnk"; Filename: "{app}\{#ExeName}"
Name: "{autodesktop}\스마트탐색기.lnk"; Filename: "{app}\{#ExeName}"; Tasks: desktopicon

[Registry]
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: string; ValueName: "SmartExplorer"; ValueData: """{app}\{#ExeName}"" --tray"; Flags: uninsdeletevalue; Tasks: startup

[Run]
Filename: "{app}\{#ExeName}"; Description: "{#AppName} 지금 실행"; Flags: nowait postinstall skipifsilent

[Code]
procedure CurPageChanged(CurPageID: Integer);
begin
  if CurPageID = wpFinished then
    WizardForm.FinishedLabel.Caption := WizardForm.FinishedLabel.Caption + #13#10#13#10 +
      '작업표시줄에 고정하려면: 실행한 뒤 작업표시줄의 아이콘을 마우스 오른쪽 클릭 → [작업 표시줄에 고정] 을 눌러 주세요. (Windows 보안 정책상 설치 프로그램이 대신 할 수 없습니다)';
end;
