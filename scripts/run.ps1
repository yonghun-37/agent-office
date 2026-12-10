$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
& node (Join-Path $root 'apps/bridge/bin/agent-office.mjs') serve @args
exit $LASTEXITCODE
