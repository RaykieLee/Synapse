param(
    [string]$MattermostChannelLicense
)

$ErrorActionPreference = 'Stop'
$webRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$sourcePath = (Resolve-Path -LiteralPath (Join-Path $webRoot '../supervision')).Path
$outputPath = Join-Path $webRoot 'public/supervision'

Push-Location $sourcePath
try {
    if (-not (Test-Path -LiteralPath (Join-Path $sourcePath 'node_modules'))) {
        npm install --no-audit --no-fund
        if ($LASTEXITCODE -ne 0) {
            throw 'Failed to install supervision app dependencies.'
        }
    }
    npm run build
    if ($LASTEXITCODE -ne 0) {
        throw 'The supervision application did not build successfully.'
    }
} finally {
    Pop-Location
}

if ($MattermostChannelLicense) {
    $licensePath = (Resolve-Path -LiteralPath $MattermostChannelLicense).Path
    Copy-Item -LiteralPath $licensePath -Destination (Join-Path $outputPath 'LICENSE.txt') -Force
}
$moduleDocumentation = (Resolve-Path -LiteralPath (Join-Path $webRoot 'docs/supervision-module.md')).Path
Copy-Item -LiteralPath $moduleDocumentation -Destination (Join-Path $outputPath 'README.md') -Force
