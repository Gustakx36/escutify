# Build de release versionado: gera escutify{versão}.exe e arquiva em versions/desktop/
# (a atualização automática acha a versão pelo nome do arquivo). Versão vem do Cargo.toml.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot

$cargoToml = Get-Content (Join-Path $root 'Cargo.toml') -Raw
if ($cargoToml -notmatch '(?m)^version\s*=\s*"([^"]+)"') { throw 'versão não encontrada no Cargo.toml' }
$version = $Matches[1]
Write-Host "==> Build release ESCUTIFY desktop v$version" -ForegroundColor Yellow

$cargo = Get-Command cargo -ErrorAction SilentlyContinue
$cargo = if ($cargo) { $cargo.Source } else { Join-Path $env:USERPROFILE '.cargo\bin\cargo.exe' }

Push-Location $root
try {
    # 'Continue': o cargo escreve o progresso no stderr (mesmo motivo do script do APK)
    $ErrorActionPreference = 'Continue'
    & $cargo build --release
    $cargoExit = $LASTEXITCODE
    $ErrorActionPreference = 'Stop'
    if ($cargoExit -ne 0) { throw "cargo build --release falhou (exit $cargoExit)" }
} finally {
    Pop-Location
}

$exe = Join-Path $root 'target\release\escutify.exe'
if (-not (Test-Path $exe)) { throw "EXE não encontrado: $exe" }

# .exe ficam na raiz do projeto: escutify\versions\desktop (mesma pasta do SFTPGo: Appliance-Escutify\desktop)
$versionsDir = Join-Path (Split-Path -Parent $root) 'versions\desktop'
if (-not (Test-Path $versionsDir)) { New-Item -ItemType Directory $versionsDir -Force | Out-Null }
Copy-Item $exe (Join-Path $versionsDir "escutify$version.exe") -Force

Write-Host "==> OK: $versionsDir\escutify$version.exe" -ForegroundColor Green
