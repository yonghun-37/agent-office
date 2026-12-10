$ErrorActionPreference = 'Stop'
if ($env:AGENT_OFFICE_ASK_DEMO -eq '1') {
    & (Join-Path $PSScriptRoot 'run.ps1') @args
    exit $LASTEXITCODE
}
if ($args.Count -gt 0) {
    [Console]::Error.WriteLine('The isolated demo takes its settings from the environment.')
    exit 2
}
$root = Split-Path -Parent $PSScriptRoot
$env:PATH += [IO.Path]::PathSeparator + (Join-Path $root 'node_modules/.bin')
& node (Join-Path $PSScriptRoot 'viewer-demo.mjs')
exit $LASTEXITCODE
