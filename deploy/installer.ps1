<#
.SYNOPSIS
  Installation de TirScore sur un PC Windows.

.DESCRIPTION
  Transpose sur Windows ce que fait deploy/installer.sh sous Linux : dépôt des artefacts,
  dépendances de production, configuration, migrations, service au démarrage, pare-feu.
  Le service est une tâche planifiée déclenchée au démarrage de la machine — c'est l'équivalent
  Windows le plus proche d'une unité systemd sans rien installer de plus.

  Le script est idempotent : relancé, il met à jour les artefacts sans toucher ni à la base ni à
  la configuration déjà écrite. Chaque étape a son équivalent manuel dans deploy/README.md.

.EXAMPLE
  # Depuis une invite PowerShell ouverte en administrateur, à la racine du dépôt :
  .\deploy\installer.ps1

.EXAMPLE
  .\deploy\installer.ps1 -Port 8443 -JeuDemo
#>

# Placé après l'aide : un #Requires en tête de fichier empêche PowerShell d'associer le bloc
# d'aide au script, et « Get-Help .\installer.ps1 » ne montrerait plus que la syntaxe.
#Requires -Version 5.1

[CmdletBinding()]
param(
  [string] $Racine = "$env:ProgramFiles\TirScore",
  [string] $Donnees = "$env:ProgramData\TirScore\data",
  [string] $Config = "$env:ProgramData\TirScore",
  [int]    $Port = 443,
  [string] $Nom = 'tirscore.local',

  [switch] $Construire,
  [switch] $SansConstruire,
  [switch] $SansTls,
  [switch] $SansService,
  [switch] $JeuDemo,
  [switch] $DefinirNomMachine,
  [switch] $ForcerConfig,

  [switch] $Desinstaller,
  [switch] $Purger
)

$ErrorActionPreference = 'Stop'

# --- Sorties -------------------------------------------------------------------------------------

function Journal { param([string] $Message) Write-Host "> $Message" -ForegroundColor Cyan }
function Avertir { param([string] $Message) Write-Host "! $Message" -ForegroundColor Yellow }
function Echouer { param([string] $Message) Write-Host "x $Message" -ForegroundColor Red; exit 1 }

function Invoquer {
  param([string] $Fichier, [string[]] $Arguments, [string] $DansLeDossier)
  Push-Location $DansLeDossier
  try {
    & $Fichier @Arguments
    if ($LASTEXITCODE -ne 0) { Echouer "Échec de « $Fichier $($Arguments -join ' ') » (code $LASTEXITCODE)." }
  }
  finally { Pop-Location }
}

<#
.SYNOPSIS
  Arrête les processus node qui exécutent l'application installée sous $Racine.

.DESCRIPTION
  Le critère est la ligne de commande, pas le chemin de l'exécutable : celui-ci est le node.exe
  de l'installation de Node.js, jamais un fichier sous $Racine — c'est le script `dist\index.js`,
  passé en argument, qui y vit. On passe par CIM plutôt que par Get-Process : la propriété Path
  d'un processus d'un autre compte (la tâche planifiée tourne en SYSTEM) lève une erreur sous
  Windows PowerShell, que $ErrorActionPreference = 'Stop' rend fatale.
#>
function ArreterNodeInstalle {
  param([string] $Racine)
  $processus = Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" -ErrorAction SilentlyContinue
  foreach ($p in @($processus)) {
    if ($p -and $p.CommandLine -and
      $p.CommandLine.IndexOf($Racine, [StringComparison]::OrdinalIgnoreCase) -ge 0) {
      Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue
    }
  }
}

# --- Contexte ------------------------------------------------------------------------------------

$Source = Split-Path -Parent $PSScriptRoot
$Base = Join-Path $Donnees 'tirscore.sqlite'
$Certs = Join-Path $Config 'certs'
$CaRoot = Join-Path $Config 'mkcert'
$Journaux = Join-Path $Config 'logs'
$Lanceur = Join-Path $Racine 'demarrer-tirscore.cmd'
$NomTache = 'TirScore'
$NomCourt = $Nom.Split('.')[0]

$estAdmin = ([Security.Principal.WindowsPrincipal] [Security.Principal.WindowsIdentity]::GetCurrent()).
  IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $estAdmin) {
  Echouer 'À lancer depuis une invite PowerShell ouverte en administrateur (clic droit > Exécuter en tant qu''administrateur).'
}

# --- Désinstallation -----------------------------------------------------------------------------

if ($Desinstaller) {
  Journal 'Arrêt de la tâche planifiée'
  if (Get-ScheduledTask -TaskName $NomTache -ErrorAction SilentlyContinue) {
    Stop-ScheduledTask -TaskName $NomTache -ErrorAction SilentlyContinue
    Unregister-ScheduledTask -TaskName $NomTache -Confirm:$false
  }
  ArreterNodeInstalle $Racine

  if (Get-NetFirewallRule -DisplayName 'TirScore' -ErrorAction SilentlyContinue) {
    Remove-NetFirewallRule -DisplayName 'TirScore'
  }

  Journal "Suppression des artefacts ($Racine)"
  if (Test-Path $Racine) { Remove-Item $Racine -Recurse -Force }

  if ($Purger) {
    Avertir "Purge demandée : $Donnees (la base et tous les résultats) et $Certs vont être supprimés. Cette suppression est définitive."
    $reponse = Read-Host 'Confirmer en tapant « purger »'
    if ($reponse -ne 'purger') { Echouer 'Purge annulée.' }
    if (Test-Path $Config) { Remove-Item $Config -Recurse -Force }
  }
  else {
    Journal "Base conservée dans $Donnees, configuration et certificats dans $Config."
  }
  Journal 'Désinstallation terminée.'
  exit 0
}

# --- Vérifications préalables --------------------------------------------------------------------

if (-not (Test-Path (Join-Path $Source 'package.json'))) {
  Echouer "Sources introuvables : $Source ne ressemble pas au dépôt TirScore."
}
if (-not (Select-String -Path (Join-Path $Source 'package.json') -Pattern '"name": "tirscore"' -Quiet)) {
  Echouer "$Source\package.json n'est pas celui de TirScore."
}

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Echouer 'Node.js absent. Installer la version 22 ou plus depuis https://nodejs.org, ou « winget install OpenJS.NodeJS.LTS ».'
}
$majeureNode = [int] (& node -p "process.versions.node.split('.')[0]")
if ($majeureNode -lt 22) {
  Echouer "Node.js $majeureNode trop ancien : la version 22 est le minimum (package.json, champ engines)."
}
$cheminNode = (Get-Command node).Source

if ($env:PROCESSOR_ARCHITECTURE -notin @('AMD64', 'ARM64')) {
  Avertir "Architecture $env:PROCESSOR_ARCHITECTURE non testée : better-sqlite3 ne livre de binaire pré-construit que pour win32-x64 et win32-arm64, il faudrait le compiler."
}

$occupant = Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue
if ($occupant) {
  $processus = (Get-Process -Id $occupant[0].OwningProcess -ErrorAction SilentlyContinue).ProcessName
  Avertir "Le port $Port est déjà écouté par « $processus ». Arrêter ce service, ou relancer avec -Port 8443."
}

# Une mise à jour sur une installation déjà en service doit d'abord la libérer : Windows verrouille
# les .node chargés en mémoire (better-sqlite3), et « npm ci » échoue en EPERM sur unlink sinon.
if (Get-ScheduledTask -TaskName $NomTache -ErrorAction SilentlyContinue) {
  Journal 'Arrêt de la tâche planifiée existante (mise à jour)'
  Stop-ScheduledTask -TaskName $NomTache -ErrorAction SilentlyContinue
}
ArreterNodeInstalle $Racine

# --- Construction des artefacts -------------------------------------------------------------------

$artefactClient = Join-Path $Source 'packages\client\dist\index.html'
$artefactServeur = Join-Path $Source 'packages\server\dist\index.js'

<#
.SYNOPSIS
  Les artefacts sont-ils plus vieux que les sources dont ils sortent ?

.DESCRIPTION
  Se contenter de leur présence ne suffit pas : à la mise à jour, « git pull » rafraîchit les
  sources mais pas « dist », ignoré par git. Le build serait sauté et l'ancienne application
  redéployée sans un mot. On compare donc les dates, ce qui préserve l'autre usage prévu — déposer
  sur la machine des « dist » construits ailleurs, plus récents que les sources recopiées.

  La date du build d'un paquet est celle du fichier le plus récent de son « dist », pas celle d'un
  fichier d'entrée choisi d'avance : « tsc -b » est incrémental et ne réécrit pas un point d'entrée
  qui n'a pas changé, ce qui ferait passer pour périmé un build qui vient de tourner.

  On juge paquet par paquet et l'on retient le build le plus ancien : un « dist » serveur récent ne
  doit pas couvrir un « dist » client resté d'une autre époque. C'est arrivé — « tsc -b » (lancé par
  npm run check) rafraîchit server\dist sans toucher au client, que seul vite construit, et
  l'interface d'août a été redéployée sur des sources de décembre. La comparaison se fait contre
  toutes les sources, et non celles du seul paquet : le client embarque le code de shared.
#>
function ArtefactsPerimes {
  param([string] $Source)

  # Chemins littéraux, jamais de joker : avec un joker dans -Path, -File filtre ce que le joker
  # résout — ici des dossiers — et l'énumération ne descend jamais, silencieusement.
  $paquets = Get-ChildItem -Path (Join-Path $Source 'packages') -Directory -ErrorAction SilentlyContinue
  $sources = @()
  $buildLePlusAncien = $null
  foreach ($paquet in $paquets) {
    $dossierSrc = Join-Path $paquet.FullName 'src'
    if (-not (Test-Path $dossierSrc)) { continue }

    # Le code lui-même, et la configuration qui change ce qu'il produit (package.json, tsconfig,
    # vite.config.ts). Ni node_modules ni dist : dist est le produit, pas la source.
    $sources += Get-ChildItem -Path $dossierSrc -Recurse -File -ErrorAction SilentlyContinue
    $sources += Get-ChildItem -Path $paquet.FullName -File -ErrorAction SilentlyContinue

    $produits = @(Get-ChildItem -Path (Join-Path $paquet.FullName 'dist') -Recurse -File -ErrorAction SilentlyContinue)
    # Un paquet sans build alors que d'autres en ont : le build est incomplet, donc périmé.
    if ($produits.Count -eq 0) { return $true }
    $build = ($produits | Measure-Object -Property LastWriteTimeUtc -Maximum).Maximum
    if ($null -eq $buildLePlusAncien -or $build -lt $buildLePlusAncien) { $buildLePlusAncien = $build }
  }
  $sources += Get-ChildItem -Path $Source -File -Filter '*.json' -ErrorAction SilentlyContinue
  if ($sources.Count -eq 0 -or $null -eq $buildLePlusAncien) { return $false }

  $derniereSource = ($sources | Measure-Object -Property LastWriteTimeUtc -Maximum).Maximum
  return $derniereSource -gt $buildLePlusAncien
}

$artefactsPresents = (Test-Path $artefactClient) -and (Test-Path $artefactServeur)
$perimes = $artefactsPresents -and (ArtefactsPerimes $Source)

if ($Construire -or -not $artefactsPresents -or $perimes) {
  if ($SansConstruire) {
    if ($artefactsPresents) {
      # L'opérateur a explicitement refusé de construire : l'avertir, pas lui barrer la route.
      Avertir 'Artefacts plus anciens que les sources, mais -SansConstruire demandé : ce sont les artefacts déjà présents qui seront déployés.'
    }
    else {
      Echouer 'Artefacts absents et -SansConstruire demandé. Construire sur le poste de développement (npm run build) puis recopier packages\*\dist ici.'
    }
  }
  else {
    if ($perimes) { Journal 'Artefacts plus anciens que les sources : reconstruction' }
    Journal 'Construction depuis les sources (npm ci puis npm run build)'
    Invoquer 'npm.cmd' @('ci', '--ignore-scripts', '--no-audit', '--no-fund') $Source
    Invoquer 'npm.cmd' @('run', 'build') $Source
  }
}

if (-not (Test-Path $artefactClient)) { Echouer "Client non construit : $artefactClient absent." }
if (-not (Test-Path $artefactServeur)) { Echouer "Serveur non construit : $artefactServeur absent." }

# --- Dossiers ---------------------------------------------------------------------------------------

Journal 'Préparation des dossiers'
foreach ($dossier in @($Racine, $Donnees, $Certs, $Journaux)) {
  if (-not (Test-Path $dossier)) { New-Item -ItemType Directory -Path $dossier -Force | Out-Null }
}

# --- Copie des artefacts ----------------------------------------------------------------------------

# Ce que la machine doit recevoir, et rien de plus : pas de sources, pas de node_modules, pas de
# tests. package-lock.json et les quatre package.json sont indispensables — « npm ci » refuse de
# tourner sans le verrou, et l'espace de travail « client » doit exister même si seul son dist sert.
$artefacts = @(
  'package.json',
  'package-lock.json',
  'packages\shared\package.json',
  'packages\shared\dist',
  'packages\noyau\package.json',
  'packages\noyau\dist',
  'packages\noyau\drizzle',
  'packages\server\package.json',
  'packages\server\dist',
  'packages\client\package.json',
  'packages\client\dist',
  'deploy',
  'README.md'
)

Journal "Copie des artefacts vers $Racine"
foreach ($artefact in $artefacts) {
  $origine = Join-Path $Source $artefact
  if (-not (Test-Path $origine)) { Echouer "Artefact manquant : $artefact" }
  $destination = Join-Path $Racine $artefact
  $parent = Split-Path -Parent $destination
  if (-not (Test-Path $parent)) { New-Item -ItemType Directory -Path $parent -Force | Out-Null }
  # Remplacement complet : un fichier retiré d'un build ne doit pas survivre au déploiement.
  if (Test-Path $destination) { Remove-Item $destination -Recurse -Force }
  Copy-Item $origine $destination -Recurse -Force
}

Journal 'Installation des dépendances de production'
# --ignore-scripts : better-sqlite3 porte un binding.gyp sans script d'installation, ce qui pousse
# npm à synthétiser un « node-gyp rebuild » — donc à exiger Visual Studio Build Tools. Le paquet
# livre pourtant ses binaires pré-construits (win32-x64, win32-arm64…), chargés au require. Aucune
# autre dépendance d'exécution du projet n'a de script d'installation.
Invoquer 'npm.cmd' @('ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund') $Racine

# --- Certificat local ---------------------------------------------------------------------------

$fichierCert = Join-Path $Certs "$Nom.pem"
$fichierCle = Join-Path $Certs "$Nom-key.pem"

if (-not $SansTls) {
  if (-not (Get-Command mkcert -ErrorAction SilentlyContinue)) {
    Avertir @"
mkcert absent : aucun certificat émis, le serveur démarrera en HTTP et les fonctions PWA
hors-ligne resteront inactives (§8). Installer mkcert (« choco install mkcert », « scoop install
mkcert », ou le binaire publié par le projet ajouté au PATH), puis relancer ce script.
"@
  }
  elseif ((Test-Path $fichierCert) -and (Test-Path $fichierCle)) {
    Journal "Certificat déjà présent pour $Nom — conservé."
  }
  else {
    Journal "Émission du certificat pour $Nom"
    # CAROOT fixé : l'autorité locale reste au même endroit d'une réinstallation à l'autre, sinon
    # tous les téléphones devraient réinstaller un nouveau certificat racine.
    $env:CAROOT = $CaRoot
    if (-not (Test-Path $CaRoot)) { New-Item -ItemType Directory -Path $CaRoot -Force | Out-Null }
    & mkcert -install
    & mkcert -cert-file $fichierCert -key-file $fichierCle $Nom localhost
    if ($LASTEXITCODE -ne 0) { Avertir "mkcert a échoué : le serveur démarrera en HTTP." }
  }

  $racineCa = Join-Path $CaRoot 'rootCA.pem'
  if (Test-Path $racineCa) {
    # Publié avec le client : chaque téléphone le récupère sur https://<nom>/rootCA.pem une fois
    # l'avertissement du navigateur accepté. Seul le certificat public part ; la clé reste ici.
    Copy-Item $racineCa (Join-Path $Racine 'packages\client\dist\rootCA.pem') -Force
  }
}

$avecTls = (Test-Path $fichierCert) -and (Test-Path $fichierCle)
$schema = if ($avecTls) { 'https' } else { 'http' }
$suffixePort = if ($Port -eq 443 -or $Port -eq 80) { '' } else { ":$Port" }
$adresse = "${schema}://${Nom}${suffixePort}"

# --- Configuration : le lanceur porte l'environnement ---------------------------------------------

if ((Test-Path $Lanceur) -and -not $ForcerConfig) {
  Journal "Configuration existante conservée ($Lanceur) — -ForcerConfig pour la réécrire."
}
else {
  Journal "Écriture du lanceur ($Lanceur)"
  # Ecrit en ASCII : cmd.exe ne lit pas l'UTF-8 avec BOM, d'ou des commentaires sans accents.
  $contenuLanceur = @"
@echo off
rem Lanceur du service TirScore, ecrit par deploy\installer.ps1.
rem Ce fichier tient lieu de configuration : editer les variables ci-dessous, puis
rem   Stop-ScheduledTask -TaskName $NomTache ; Start-ScheduledTask -TaskName $NomTache
rem Toutes les variables sont validees au demarrage (packages\server\src\env.ts).

set NODE_ENV=production
set HOST=0.0.0.0
set PORT=$Port
set DATABASE_FILE=$Base
set STATIC_DIR=$Racine\packages\client\dist
$(if ($avecTls) { "set TLS_KEY_FILE=$fichierCle`r`nset TLS_CERT_FILE=$fichierCert" } else { "rem Pas de certificat : demarrage en HTTP, PWA hors-ligne inactive.`r`nrem set TLS_KEY_FILE=`r`nrem set TLS_CERT_FILE=" })
set LOG_LEVEL=info

rem Rotation minimale : le journal de la session precedente est conserve sous .1
if exist "$Journaux\tirscore.log" move /Y "$Journaux\tirscore.log" "$Journaux\tirscore.log.1" >nul

cd /d "$Racine\packages\server"
"$cheminNode" "$Racine\packages\server\dist\index.js" >> "$Journaux\tirscore.log" 2>&1
"@
  Set-Content -Path $Lanceur -Value $contenuLanceur -Encoding ASCII
}

# --- Base -----------------------------------------------------------------------------------------

Journal "Application des migrations sur $Base"
$env:DATABASE_FILE = $Base
Invoquer $cheminNode @((Join-Path $Racine 'packages\server\dist\db\migrate.js')) $Racine

if ($JeuDemo) {
  Journal 'Insertion du jeu de démonstration'
  Invoquer $cheminNode @((Join-Path $Racine 'packages\server\dist\db\seed.js')) $Racine
}

# --- Nom de la machine (mDNS) -----------------------------------------------------------------------

if ($env:COMPUTERNAME -ne $NomCourt.ToUpper()) {
  if ($DefinirNomMachine) {
    Journal "Renommage de la machine en $NomCourt (effectif au prochain redémarrage)"
    Rename-Computer -NewName $NomCourt -Force
  }
  else {
    Avertir "La machine s'appelle « $env:COMPUTERNAME » : les téléphones la joindront sur $schema`://$env:COMPUTERNAME.local, pas sur $adresse. Relancer avec -DefinirNomMachine, ou passer -Nom $env:COMPUTERNAME.local."
  }
}

# --- Tâche planifiée --------------------------------------------------------------------------------

if (-not $SansService) {
  Journal 'Installation de la tâche planifiée (démarrage automatique)'
  $action = New-ScheduledTaskAction -Execute $Lanceur
  $declencheur = New-ScheduledTaskTrigger -AtStartup
  $principal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
  # ExecutionTimeLimit 0 : sans cela Windows tue la tâche au bout de trois jours. Redémarrage
  # automatique : la machine vit au club, sans personne pour la surveiller (§7).
  $reglages = New-ScheduledTaskSettingsSet `
    -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
    -ExecutionTimeLimit ([TimeSpan]::Zero) `
    -RestartCount 999 -RestartInterval ([TimeSpan]::FromMinutes(1))

  if (Get-ScheduledTask -TaskName $NomTache -ErrorAction SilentlyContinue) {
    Stop-ScheduledTask -TaskName $NomTache -ErrorAction SilentlyContinue
    Unregister-ScheduledTask -TaskName $NomTache -Confirm:$false
  }
  Register-ScheduledTask -TaskName $NomTache -Action $action -Trigger $declencheur `
    -Principal $principal -Settings $reglages `
    -Description 'TirScore — serveur de gestion des résultats de tir' | Out-Null

  Start-ScheduledTask -TaskName $NomTache

  # --- Pare-feu ---
  Journal "Ouverture du port $Port (profils privé et domaine seulement)"
  if (Get-NetFirewallRule -DisplayName 'TirScore' -ErrorAction SilentlyContinue) {
    Remove-NetFirewallRule -DisplayName 'TirScore'
  }
  New-NetFirewallRule -DisplayName 'TirScore' -Direction Inbound -Action Allow `
    -Protocol TCP -LocalPort $Port -Profile Private, Domain | Out-Null

  # --- Vérification ---
  Journal 'Vérification de la sonde de santé'
  $sante = $null
  foreach ($essai in 1..8) {
    Start-Sleep -Seconds 1
    $parametres = @{ Uri = "${schema}://127.0.0.1:$Port/api/sante"; TimeoutSec = 3; UseBasicParsing = $true }
    if ($PSVersionTable.PSVersion.Major -ge 6) {
      $parametres.SkipCertificateCheck = $true
    }
    else {
      # Windows PowerShell 5.1 : le certificat local n'est pas dans le magasin de la session, et
      # TLS 1.2 n'est pas toujours actif par défaut.
      [Net.ServicePointManager]::ServerCertificateValidationCallback = { $true }
      [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    }
    try { $sante = (Invoke-WebRequest @parametres).Content } catch { $sante = $null }
    if ($sante) { break }
  }
  if ($sante -and $sante.Contains('"ok"')) {
    Journal "Service en marche : $sante"
  }
  else {
    Avertir "Sonde de santé sans réponse. Diagnostic : Get-Content '$Journaux\tirscore.log' -Tail 50"
  }
}

# --- Résumé ------------------------------------------------------------------------------------------

Write-Host ""
Write-Host "  TirScore installé."
Write-Host ""
Write-Host "  Adresse          $adresse"
Write-Host "  Artefacts        $Racine"
Write-Host "  Base             $Base"
Write-Host "  Configuration    $Lanceur"
Write-Host "  Journaux         Get-Content '$Journaux\tirscore.log' -Wait -Tail 20"
Write-Host "  Sauvegarde       voir deploy\README.md, § « Sauvegarde »"

if (Test-Path (Join-Path $CaRoot 'rootCA.pem')) {
  Write-Host ""
  Write-Host "  Reste à faire, une fois par téléphone : installer le certificat racine. Il se"
  Write-Host "  télécharge sur $adresse/rootCA.pem (accepter l'avertissement du navigateur), ou se"
  Write-Host "  copie depuis $CaRoot\rootCA.pem. Sans lui, la PWA ne s'installe pas et la saisie"
  Write-Host "  hors-ligne reste inactive (§8)."
}
if (-not $avecTls) {
  Write-Host ""
  Avertir "Aucun certificat : le serveur écoute en HTTP. L'application fonctionne, mais la PWA ne s'installe pas et la saisie ne survit pas à une coupure réseau (§8)."
}
Write-Host ""
