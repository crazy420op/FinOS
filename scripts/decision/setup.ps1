$ErrorActionPreference = 'Stop'
$decisionHome = Join-Path $env:LOCALAPPDATA 'finos-decision'
$decisionPython = Join-Path $decisionHome 'venv\Scripts\python.exe'
if (-not (Test-Path -LiteralPath $decisionPython)) {
    uv venv --python 3.11 (Join-Path $decisionHome 'venv')
    if ($LASTEXITCODE -ne 0) { throw 'Cannot create isolated Python environment' }
}
uv pip install --python $decisionPython torch==2.15.0 --index-url https://download.pytorch.org/whl/cpu
if ($LASTEXITCODE -ne 0) { throw 'Cannot install CPU runtime' }
uv pip install --python $decisionPython -r (Join-Path $PSScriptRoot 'requirements.txt')
if ($LASTEXITCODE -ne 0) { throw 'Cannot install decision dependencies' }
& $decisionPython (Join-Path $PSScriptRoot 'download_models.py') $decisionHome
if ($LASTEXITCODE -ne 0) { throw 'Cannot download pinned models' }
Write-Output "Local advisory router ready: $decisionPython"
