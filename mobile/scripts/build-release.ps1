# Build de release versionado: gera escutify{versão}.apk e arquiva em versions/mobile/
# (o assembleRelease limpa outputs/apk/release a cada build). Versão vem do package.json.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot

$jbr = 'C:\Program Files\Android\Android Studio\jbr'
if (Test-Path $jbr) { $env:JAVA_HOME = $jbr }

$packageJson = Get-Content (Join-Path $root 'package.json') -Raw | ConvertFrom-Json
$version = $packageJson.version
Write-Host "==> Build release ESCUTIFY v$version" -ForegroundColor Yellow

Push-Location (Join-Path $root 'android')
try {
    # 'Continue': o Gradle/Hermes escrevem avisos no stderr e, no PS 5.1 com saída
    # redirecionada, isso viraria erro fatal com 'Stop'. Vale o código de saída.
    $ErrorActionPreference = 'Continue'
    & .\gradlew.bat assembleRelease "-PescutifyVersion=$version"
    $gradleExit = $LASTEXITCODE
    $ErrorActionPreference = 'Stop'
    if ($gradleExit -ne 0) { throw "gradlew assembleRelease falhou (exit $gradleExit)" }
} finally {
    Pop-Location
}

$apk = Join-Path $root "android\app\build\outputs\apk\release\escutify$version.apk"
if (-not (Test-Path $apk)) { throw "APK não encontrado: $apk" }

# APKs ficam na raiz do projeto: escutify\versions\mobile (mesma pasta do SFTPGo: Appliance-Escutify\mobile)
$versionsDir = Join-Path (Split-Path -Parent $root) 'versions\mobile'
if (-not (Test-Path $versionsDir)) { New-Item -ItemType Directory $versionsDir -Force | Out-Null }
Copy-Item $apk (Join-Path $versionsDir "escutify$version.apk") -Force

Write-Host "==> OK: $versionsDir\escutify$version.apk" -ForegroundColor Green
