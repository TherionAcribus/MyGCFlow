; Installeur Windows de MyGCFlow (Inno Setup 6).
;
;   iscc /DAppVersion=1.0.0 installer\mygcflow.iss
;
; Prérequis : dist\MyGCFlow\ construit par PyInstaller (installer\build.ps1 fait
; les deux). Produit dist\MyGCFlow-Setup-<version>.exe.
;
; Installation par utilisateur (%LOCALAPPDATA%\Programs\MyGCFlow), sans droits
; administrateur ; l'assistant propose l'installation pour tous si on le
; souhaite. Les données (base, vidéos, préférences) ne sont pas dans le
; dossier d'installation : mise à jour et désinstallation les conservent.

#ifndef AppVersion
  #define AppVersion "0.0.0"
#endif

#define AppName "MyGCFlow"
#define AppExe "MyGCFlow.exe"

[Setup]
; Identifiant permanent : ne jamais le changer, c'est lui qui fait reconnaître
; une installation existante lors d'une mise à jour.
AppId={{B86CA1D8-794D-4C01-AF22-6586C84257C5}
AppName={#AppName}
AppVersion={#AppVersion}
AppVerName={#AppName} {#AppVersion}
AppPublisher={#AppName}
AppPublisherURL=https://github.com/TherionAcribus/MyGCFlow
AppSupportURL=https://github.com/TherionAcribus/MyGCFlow/issues
AppCopyright=Copyright (c) 2024-2026 TherionAcribus - MIT License
VersionInfoVersion={#AppVersion}
DefaultDirName={autopf}\{#AppName}
DefaultGroupName={#AppName}
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
PrivilegesRequiredOverridesAllowed=dialog
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputDir=..\dist
OutputBaseFilename={#AppName}-Setup-{#AppVersion}
SetupIconFile=mygcflow.ico
UninstallDisplayIcon={app}\{#AppExe}
UninstallDisplayName={#AppName}
WizardStyle=modern
Compression=lzma2/max
SolidCompression=yes
; Ferme MyGCFlow s'il tourne pendant une mise à jour (fichiers verrouillés).
CloseApplications=force
RestartApplications=no

[Languages]
Name: "fr"; MessagesFile: "compiler:Languages\French.isl"
Name: "en"; MessagesFile: "compiler:Default.isl"
Name: "de"; MessagesFile: "compiler:Languages\German.isl"

[Registry]
; Langue choisie dans l'assistant, consommée par MyGCFlow à son premier
; démarrage pour régler l'interface. Elle est réécrite à chaque installation :
; tant que l'application n'a pas créé ses préférences, c'est le dernier choix
; qui compte ; ensuite, launcher.py l'ignore et l'efface.
Root: HKCU; Subkey: "Software\MyGCFlow"; ValueType: string; ValueName: "InstallLanguage"; ValueData: "{language}"; Flags: uninsdeletevalue

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"; Flags: unchecked

[InstallDelete]
; Mise à jour : on repart d'un dossier de bibliothèques propre. Un module
; retiré dans la nouvelle version ne doit pas rester chargé depuis l'ancienne.
Type: filesandordirs; Name: "{app}\_internal"

[Files]
Source: "..\dist\MyGCFlow\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autoprograms}\{#AppName}"; Filename: "{app}\{#AppExe}"
Name: "{autodesktop}\{#AppName}"; Filename: "{app}\{#AppExe}"; Tasks: desktopicon

[Run]
Filename: "{app}\{#AppExe}"; Description: "{cm:LaunchProgram,{#AppName}}"; Flags: nowait postinstall skipifsilent

[UninstallRun]
; MyGCFlow tourne en arrière-plan (icône de notification) : on l'arrête avant de
; supprimer ses fichiers.
Filename: "{sys}\taskkill.exe"; Parameters: "/IM {#AppExe} /F"; Flags: runhidden; RunOnceId: "StopMyGCFlow"
