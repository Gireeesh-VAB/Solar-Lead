# Points every build tool at drive E for THIS PowerShell window only.
# Nothing is changed in Windows settings. Run it with:  . .\tools-env.ps1
$tools = "E:\Android-tools"
$env:JAVA_HOME            = "$tools\jdk-21"
$env:ANDROID_HOME         = "$tools\sdk"
$env:ANDROID_SDK_ROOT     = "$tools\sdk"
$env:ANDROID_USER_HOME    = "$tools\android-user"   # debug signing key and Android settings
$env:GRADLE_USER_HOME     = "$tools\gradle"         # Gradle program and download cache
$env:npm_config_cache     = "$tools\npm-cache"
$env:TEMP                 = "$tools\tmp"
$env:TMP                  = "$tools\tmp"
foreach ($d in $env:ANDROID_USER_HOME, $env:GRADLE_USER_HOME, $env:TEMP) { New-Item -ItemType Directory -Force $d | Out-Null }
$env:Path = "$env:JAVA_HOME\bin;$tools\sdk\cmdline-tools\latest\bin;$env:Path"
