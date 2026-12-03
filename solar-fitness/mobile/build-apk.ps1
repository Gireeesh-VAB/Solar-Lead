# Builds the Android debug APK on drive E and copies it to release\solar-lead-debug.apk
# Run from this folder:  powershell -NoProfile -File .\build-apk.ps1
# Close other heavy programs first: Gradle needs about 1.5 GB of free memory.
$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot
. .\tools-env.ps1

npm run build
if ($LASTEXITCODE -ne 0) { throw "Web build failed" }
npx cap sync android
if ($LASTEXITCODE -ne 0) { throw "Capacitor sync failed" }

Push-Location android
.\gradlew.bat assembleDebug --no-daemon --console=plain
$code = $LASTEXITCODE
Pop-Location
if ($code -ne 0) { throw "Gradle build failed (exit $code)" }

New-Item -ItemType Directory -Force release | Out-Null
Copy-Item android\app\build\outputs\apk\debug\app-debug.apk release\solar-lead-debug.apk -Force
$apk = Get-Item release\solar-lead-debug.apk
"APK ready: $($apk.FullName) ($([math]::Round($apk.Length/1MB, 2)) MB)"
