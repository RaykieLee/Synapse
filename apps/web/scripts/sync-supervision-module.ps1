param(
    [Parameter(Mandatory = $true)]
    [string]$SourceProject,
    [Parameter(Mandatory = $true)]
    [string]$MattermostChannelLicense
)

$ErrorActionPreference = 'Stop'
$sourcePath = (Resolve-Path -LiteralPath $SourceProject).Path
$licensePath = (Resolve-Path -LiteralPath $MattermostChannelLicense).Path
$webRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$outputPath = Join-Path $webRoot 'public/supervision'

Push-Location $sourcePath
try {
    npm run build -- "--base=/supervision/" "--outDir=$outputPath" --emptyOutDir
    if ($LASTEXITCODE -ne 0) {
        throw 'The standalone supervision application did not build successfully.'
    }
} finally {
    Pop-Location
}

Copy-Item -LiteralPath $licensePath -Destination (Join-Path $outputPath 'LICENSE.txt') -Force
$moduleDocumentation = (Resolve-Path -LiteralPath (Join-Path $webRoot 'docs/supervision-module.md')).Path
Copy-Item -LiteralPath $moduleDocumentation -Destination (Join-Path $outputPath 'README.md') -Force
