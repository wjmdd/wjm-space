@echo off
setlocal
cd /d "%~dp0.."
if not exist .build\node mkdir .build\node
for /f "tokens=*" %%i in ('"%ProgramFiles(x86)%\Microsoft Visual Studio\Installer\vswhere.exe" -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath') do set "vsdir=%%i"
if not defined vsdir set "vsdir=C:\Program Files\Microsoft Visual Studio\2022\Community"
call "%vsdir%\VC\Auxiliary\Build\vcvars64.bat" >nul
if errorlevel 1 exit /b 1
set sdk=.build\DawnSDK\Dawn-2dbf4a96a139011949c7c57d096c4302482131f5-windows-latest-Release
set flags=/nologo /W3 /utf-8 /EHsc /std:c++20 /Zc:__cplusplus /fp:precise /O2 /MD /DNOMINMAX /DUNICODE /D_UNICODE /DWIN32_LEAN_AND_MEAN /D_WIN32_WINNT=0x0A00 /I.build\sdk\include /I%sdk%\include /Iplatform /Inative /Iruntime\node_modules\node-api-headers\include /Iruntime\node_modules\node-addon-api /Fo.build\
set libs=%sdk%\lib\webgpu_dawn.lib ole32.lib shell32.lib user32.lib gdi32.lib d2d1.lib dwrite.lib windowscodecs.lib dxguid.lib d3dcompiler.lib winmm.lib d3d11.lib onecore_apiset.lib advapi32.lib delayimp.lib 
set flags=%flags% /I.build\sdk\external\ngx-sdk\include platform\stl-compat.cpp
if "%1"=="probe" goto probe
if "%1"=="encore" goto encore
if not exist data\dx12 mkdir data\dx12
fxc /nologo /O3 /T vs_5_1 /E screenVS /Fo data\dx12\screenVS.cso platform\display.hlsl
if errorlevel 1 exit /b 1
for %%a in (scenePS combinePS motionPS) do (
   fxc /nologo /O3 /T ps_5_1 /E %%a /Fo data\dx12\%%a.cso platform\display.hlsl
   if errorlevel 1 exit /b 1
)
if not exist .build\node\node.lib lib /nologo /def:runtime\node_modules\node-api-headers\def\node_api.def /machine:x64 /out:.build\node\node.lib
if errorlevel 1 exit /b 1
cl /LD %flags% platform\host-imports.cpp platform\direct.cpp /Fe:.build\wjm.node /link /OPT:REF /OPT:ICF /DYNAMICBASE /NXCOMPAT /DELAYLOAD:NODE.EXE /IMPLIB:.build\wjm.lib .build\node\node.lib .build\sdk\lib\x64\sl.interposer.lib %libs%
if errorlevel 1 exit /b 1
copy /y .build\wjm.node runtime\wjm.node >nul
exit /b
:encore
if not exist .build\node\node.lib exit /b 1
cl /LD /nologo /EHsc /MD /O2 /std:c++20 /Iruntime\node_modules\node-api-headers\include platform\encore-host.cpp platform\host-imports.cpp /Fo.build\ /Fe:.build\encore.node /link /IMPLIB:.build\encore.lib /DYNAMICBASE /NXCOMPAT /DELAYLOAD:NODE.EXE .build\node\node.lib delayimp.lib
exit /b %errorlevel%
:probe
cl %flags% tests\direct-probe.cpp /Fe:.build\direct-probe.exe /link /OPT:REF /OPT:ICF %libs% d3d12.lib dxgi.lib
if errorlevel 1 exit /b 1
.build\direct-probe.exe
