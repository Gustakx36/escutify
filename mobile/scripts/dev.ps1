# ── Ambiente de desenvolvimento ESCUTIFY (adaptado do VaultTV) ───────────────────
# Uso (via npm):
#   npm run dev:phone      → só sobe o emulador de celular
#   npm run dev:phonefull  → sobe o emulador E compila/instala/abre o app (+ Metro)
#   npm run dev:device     → compila/instala em celular real via adb (USB/Wi-Fi)
#
# Também faz "adb reverse" da porta da API (8710): com a API rodando no PC/WSL,
# o app no emulador acessa http://localhost:8710 como se fosse o servidor.

param(
  [ValidateSet('phone', 'device')]
  [string]$Target = 'phone',

  # 'start' = só deixa o emulador pronto; 'full' = também instala e abre o app
  [ValidateSet('start', 'full')]
  [string]$Mode = 'start'
)

# 'Continue' (não 'Stop'): adb escreve no stderr enquanto o emulador ainda está
# subindo ("error: closed") e no PS 5.1 isso viraria exceção fatal com 'Stop'.
$ErrorActionPreference = 'Continue'

$sdk = if ($env:ANDROID_HOME) { $env:ANDROID_HOME } else { "$env:LOCALAPPDATA\Android\Sdk" }
$adb = Join-Path $sdk 'platform-tools\adb.exe'
$emulator = Join-Path $sdk 'emulator\emulator.exe'
$avdmanager = Join-Path $sdk 'cmdline-tools\latest\bin\avdmanager.bat'

if (-not (Test-Path $adb)) { Write-Error "Android SDK não encontrado em '$sdk' (defina ANDROID_HOME)."; exit 1 }

$env:ANDROID_HOME = $sdk
$env:Path = "$sdk\platform-tools;$sdk\emulator;$env:Path"

$jbr = 'C:\Program Files\Android\Android Studio\jbr'
if (Test-Path $jbr) { $env:JAVA_HOME = $jbr }

$projectRoot = Split-Path -Parent $PSScriptRoot
$apiPort = 8710

function Get-EmulatorSerialForAvd([string]$avdName) {
  $lines = & $adb devices | Select-String -Pattern '^emulator-\d+\s+device'
  foreach ($line in $lines) {
    $serial = ($line -split '\s+')[0]
    $name = (& $adb -s $serial emu avd name 2>$null | Select-Object -First 1)
    if ($name -and $name.Trim() -eq $avdName) { return $serial }
  }
  return $null
}

function Wait-ForBoot([string]$serial) {
  Write-Host "Aguardando o emulador iniciar ($serial)..." -ForegroundColor Cyan
  & $adb -s $serial wait-for-device
  $deadline = (Get-Date).AddMinutes(4)
  while ((Get-Date) -lt $deadline) {
    $booted = (& $adb -s $serial shell getprop sys.boot_completed 2>$null | Select-Object -First 1)
    if ($booted -and $booted.Trim() -eq '1') { return }
    Start-Sleep -Seconds 2
  }
  Write-Error 'Timeout esperando o boot do emulador.'
  exit 1
}

function Ensure-Avd([string]$avdName, [string]$deviceProfile, [hashtable]$configPatch) {
  $existing = & $emulator -list-avds 2>$null
  if ($existing -contains $avdName) { return }
  if (-not (Test-Path $avdmanager)) {
    Write-Error "AVD '$avdName' não existe e o avdmanager não foi encontrado. Crie o AVD pelo Android Studio."
    exit 1
  }
  Write-Host "Criando AVD '$avdName' ($deviceProfile)..." -ForegroundColor Cyan
  echo no | & $avdmanager create avd -n $avdName -k 'system-images;android-34;google_apis;x86_64' -d $deviceProfile --force
  $cfg = "$env:USERPROFILE\.android\avd\$avdName.avd\config.ini"
  if ((Test-Path $cfg) -and $configPatch) {
    $content = Get-Content $cfg
    foreach ($key in $configPatch.Keys) {
      $pattern = '^' + [regex]::Escape($key) + '=.*$'
      if ($content -match $pattern) { $content = $content -replace $pattern, "$key=$($configPatch[$key])" }
      else { $content += "$key=$($configPatch[$key])" }
    }
    Set-Content -Path $cfg -Value $content -Encoding ascii
  }
}

# Compila (debug), instala no serial escolhido, liga o Metro e abre o app.
function Install-AndLaunch([string]$serial) {
  $metroUp = $false
  try {
    $probe = New-Object Net.Sockets.TcpClient
    $probe.Connect('127.0.0.1', 8081)
    $metroUp = $probe.Connected
    $probe.Close()
  } catch {}
  if (-not $metroUp) {
    Write-Host 'Iniciando o Metro em outra janela...' -ForegroundColor Cyan
    Start-Process powershell -ArgumentList '-NoExit', '-Command', "Set-Location '$projectRoot'; npm start"
  }

  Write-Host "Compilando e instalando (debug) em $serial..." -ForegroundColor Green
  $env:ANDROID_SERIAL = $serial
  Set-Location (Join-Path $projectRoot 'android')
  .\gradlew.bat app:installDebug -PreactNativeDevServerPort=8081
  if ($LASTEXITCODE -ne 0) { Write-Error 'Falha no build/instalação.'; exit $LASTEXITCODE }

  & $adb -s $serial reverse tcp:8081 tcp:8081 | Out-Null
  & $adb -s $serial reverse tcp:$apiPort tcp:$apiPort | Out-Null
  & $adb -s $serial shell am start -n com.escutify/.MainActivity | Out-Null
  Write-Host 'App instalado e iniciado. (R R recarrega o JS; Ctrl+M abre o menu de dev)' -ForegroundColor Green
  Write-Host "API local: no app use http://localhost:$apiPort como servidor." -ForegroundColor Cyan
}

if ($Target -eq 'device') {
  $physical = & $adb devices | Select-String -Pattern '^(?!emulator-)\S+\s+device$'
  if (-not $physical) {
    Write-Error 'Nenhum celular conectado (USB/Wi-Fi). Ative a depuração USB ou use "adb connect <ip>:5555".'
    exit 1
  }
  $serial = (($physical | Select-Object -First 1) -split '\s+')[0]
  Install-AndLaunch $serial
  exit 0
}

# GPU host + cold boot: com 'auto'/snapshot o emulador abria em tela preta e o
# adb ficava instável (installDebug pendurado)
$stableEmulatorConfig = @{
  'hw.keyboard' = 'yes'
  'hw.gpu.enabled' = 'yes'
  'hw.gpu.mode' = 'host'
  'fastboot.forceColdBoot' = 'yes'
  'fastboot.forceFastBoot' = 'no'
  'firstboot.bootFromDownloadableSnapshot' = 'no'
  'firstboot.bootFromLocalSnapshot' = 'no'
  'firstboot.saveToLocalSnapshot' = 'no'
}

# reaproveita o celular de teste do VaultTV; senão cria um Pixel 5 próprio
$avds = & $emulator -list-avds 2>$null
$avdName = if ($avds -contains 'vault_test') { 'vault_test' } elseif ($avds -contains 'vault_phone') { 'vault_phone' } else { 'escutify_phone' }
Ensure-Avd $avdName 'pixel_5' $stableEmulatorConfig

$serial = Get-EmulatorSerialForAvd $avdName
if (-not $serial) {
  Write-Host "Iniciando emulador '$avdName'..." -ForegroundColor Cyan
  Start-Process -FilePath $emulator -ArgumentList @('-avd', $avdName, '-no-boot-anim') | Out-Null
  $deadline = (Get-Date).AddMinutes(2)
  while (-not $serial -and (Get-Date) -lt $deadline) {
    Start-Sleep -Seconds 2
    $serial = Get-EmulatorSerialForAvd $avdName
  }
  if (-not $serial) { Write-Error 'Emulador não apareceu no adb.'; exit 1 }
}

Wait-ForBoot $serial
if ($Mode -eq 'full') {
  Install-AndLaunch $serial
} else {
  & $adb -s $serial reverse tcp:$apiPort tcp:$apiPort | Out-Null
  Write-Host "Emulador '$avdName' pronto ($serial)." -ForegroundColor Green
  Write-Host 'Para compilar/instalar o app: npm run dev:phonefull' -ForegroundColor Cyan
}
exit 0
