# Source build. Does not require a GPU, signed-in GitHub account or private assets.
[CmdletBinding()]
param([string]$ArchiveCache = '', [string]$Upstream = '')
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
if ($ArchiveCache) { $ArchiveCache = (Resolve-Path -LiteralPath $ArchiveCache).Path }
if ($Upstream) { $Upstream = (Resolve-Path -LiteralPath $Upstream).Path }
Set-Location -LiteralPath $root
if ((node -p "process.platform+'-'+process.arch+'-'+process.versions.node") -ne 'win32-x64-24.16.0') {
    throw 'Use the Windows x64 Node.js 24.16.0 distribution.'
}
New-Item -ItemType Directory -Path .build,.build/node,.build/scene,engine/node_modules -Force | Out-Null
function Get-VerifiedArchive($name, $url, $hash) {
    $file = Join-Path "$root\.build" $name
    if (!(Test-Path -LiteralPath $file)) {
        if ($ArchiveCache -and (Test-Path -LiteralPath "$ArchiveCache\$name")) {
            Copy-Item -LiteralPath "$ArchiveCache\$name" -Destination $file
        } else {
            curl.exe -fsSL --retry 4 --connect-timeout 20 -o "$file.download" $url
            if ($LASTEXITCODE) { throw "Download failed for $name" }
            Move-Item -LiteralPath "$file.download" -Destination $file
        }
    }
    if ((Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -ne $hash) { throw "Bad SHA-256 for $file" }
    return $file
}
$dawn = 'Dawn-2dbf4a96a139011949c7c57d096c4302482131f5-windows-latest-Release'
if (!(Test-Path ".build\DawnSDK\$dawn\lib\webgpu_dawn.lib")) {
    $archive = Get-VerifiedArchive 'dawn-native.tar.gz' "https://github.com/google/dawn/releases/download/v20261225.195847/$dawn.tar.gz" 'a986598d238df113ccbce2101ba32a7106398a98bcecb7457f4e4f05bf127359'
    New-Item -ItemType Directory -Force -Path .build/DawnSDK | Out-Null
    tar.exe -xzf $archive -C .build/DawnSDK
    if ($LASTEXITCODE) { throw 'Dawn extraction failed' }
}
if (!(Test-Path '.build\sdk\include\sl.h')) {
    $archive = Get-VerifiedArchive 'streamline.zip' 'https://github.com/NVIDIA-RTX/Streamline/releases/download/v2.14.16/streamline-sdk-v2.14.16.zip' '32041e51db0cab709a271b72a352281b690c2abbd669a827809401a5dd23956b'
    python -m zipfile -e $archive .build/sdk
    if ($LASTEXITCODE) { throw 'Streamline extraction failed' }
}
& "$PSScriptRoot\runtime.ps1"
npm.cmd ci --prefix runtime --ignore-scripts --no-audit --no-fund
if ($LASTEXITCODE) {throw 'Runtime dependency installation failed'}
npm.cmd install --prefix .build/scene --ignore-scripts --no-audit --no-fund --no-save three@0.188.0 meshoptimizer@1.0.1
if ($LASTEXITCODE) {throw 'Scene dependency installation failed'}
foreach ($package in 'three','meshoptimizer') {
    if (!(Test-Path "engine\node_modules\$package")) {
        New-Item -ItemType Junction -Path "engine\node_modules\$package" -Target "$root\.build\scene\node_modules\$package" | Out-Null
    }
}
$node = (Get-Command node.exe).Source
if ($node -ne "$root\runtime\node.exe") {Copy-Item -LiteralPath $node -Destination runtime/node.exe -Force}
Copy-Item -LiteralPath 'runtime/node_modules/webgpu/dist/win32-x64/dxcompiler.dll' -Destination runtime/dxcompiler.dll -Force
python tools/gen-bindings.py
if ($LASTEXITCODE) { throw 'Dawn binding generation failed' }
& "$PSScriptRoot\direct.cmd"
if ($LASTEXITCODE) { throw 'Native renderer build failed' }
& runtime/node.exe runtime/pack.mjs
if ($LASTEXITCODE) { throw 'Windows host build failed' }
& runtime/node.exe tests/navigation.mjs
if ($LASTEXITCODE) { throw 'Navigation regression failed' }
& runtime/node.exe tests/tianheng-asset.mjs
if ($LASTEXITCODE) { throw 'TH-07 model verification failed' }
& runtime/node.exe tests/nr-runtime.mjs
if ($LASTEXITCODE) { throw 'NR runtime checks failed' }
foreach ($test in @('flight-profile','flight-sample')) {
    & runtime/node.exe "tests/$test.mjs"
    if ($LASTEXITCODE) { throw "Flight regression failed in $test" }
}
if ($Upstream) { & "$PSScriptRoot\attach-assets.ps1" -Upstream $Upstream }
Write-Output 'Built wjm-space.exe and runtime/wjm.node. Play requires the local scene files described in docs/ASSETS.md.'
