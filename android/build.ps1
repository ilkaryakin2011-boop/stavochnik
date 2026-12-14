param(
  [Parameter(Mandatory)][string]$Sdk,
  [Parameter(Mandatory)][string]$Jdk,
  [Parameter(Mandatory)][string]$SigningDirectory
)

$ErrorActionPreference = 'Stop'
$env:JAVA_HOME = (Resolve-Path -LiteralPath $Jdk).Path
$env:Path = (Join-Path $env:JAVA_HOME 'bin') + ';' + $env:Path
$tools = Join-Path $Sdk 'build-tools/35.0.0'
$platform = Join-Path $Sdk 'platforms/android-35/android.jar'
$project = $PSScriptRoot
$output = Join-Path $project 'build'
$generated = Join-Path $output 'generated'
$classes = Join-Path $output 'classes'
$stagedResources = Join-Path $output 'staged-res'
New-Item -ItemType Directory -Force $output, $generated, $classes, $SigningDirectory, $stagedResources | Out-Null
Copy-Item -Path (Join-Path $project 'res/*') -Destination $stagedResources -Recurse -Force
$desktop = Split-Path -Parent $project
$desktopCss = Get-Content -LiteralPath (Join-Path $desktop 'src/style.css') -Raw
$arenaColors = [ordered]@{
    bg='bg'; sidebar='sidebar'; panel='panel'; panel_top='panel-top'; panel_bottom='panel-bottom'; fg='fg'
    muted='secondary'; border='border'; border_active='border-active'; negative='negative'; positive='positive'
    control_fill='control-fill'; control_edge='control-edge'; field_fill='field-fill'; field_edge='field-edge'
    primary_top='primary-top'; primary_bottom='primary-bottom'; primary_text='primary-text'; primary_edge='primary-edge'
    selected_fill='selected-fill'; selected_text='selected-text'; team_fill='team-fill'; team_edge='team-edge'
}
$arenaXml = @('<resources>')
foreach ($arenaColor in $arenaColors.GetEnumerator()) {
    $match = [regex]::Match($desktopCss, '--' + [regex]::Escape($arenaColor.Value) + ':\s*(#[0-9a-f]{6})\b', 'IgnoreCase')
    if (!$match.Success) { throw "Цвет темы отсутствует: $($arenaColor.Value)" }
    $arenaXml += '  <color name="arena_' + $arenaColor.Key + '">' + $match.Groups[1].Value + '</color>'
}
foreach ($arenaGame in @('cs2', 'dota')) {
    $gameRule = [regex]::Match($desktopCss, '\.game-' + $arenaGame + '\s*\{([^}]+)\}').Groups[1].Value
    foreach ($part in @('color', 'fill', 'edge')) {
        $match = [regex]::Match($gameRule, '--game-' + $part + ':\s*(#[0-9a-f]{6})\b', 'IgnoreCase')
        if (!$match.Success) { throw "Цвет дисциплины отсутствует: $arenaGame $part" }
        $arenaXml += '  <color name="arena_' + $arenaGame + '_' + $part + '">' + $match.Groups[1].Value + '</color>'
    }
}
$entrance = [regex]::Match($desktopCss, '--entrance-ms:\s*([0-9]+)ms').Groups[1].Value
if (!$entrance) { throw 'Длительность анимации отсутствует в теме' }
$arenaXml += '  <integer name="arena_entrance_ms">' + $entrance + '</integer>'
$arenaXml += '</resources>'
$arenaXml | Set-Content -Encoding utf8 -LiteralPath (Join-Path $stagedResources 'values/arena_palette.xml')
$arenaIcons = Join-Path $stagedResources 'drawable-nodpi'
New-Item -ItemType Directory -Force $arenaIcons | Out-Null
Copy-Item -LiteralPath (Join-Path $desktop 'src/assets/cs2.png'),(Join-Path $desktop 'src/assets/dota2.jpg') -Destination $arenaIcons -Force
Push-Location $desktop
try {
  & node node_modules/vite/bin/vite.js build --config vite.phone.config.ts
  if ($LASTEXITCODE -ne 0) { throw 'Phone build failed' }
} finally { Pop-Location }
Copy-Item -LiteralPath (Join-Path $project 'dashboard.html') -Destination (Join-Path $output 'web/index.html') -Force
$keystore = Join-Path $SigningDirectory 'arena-signing.p12'
$passwordFile = Join-Path $SigningDirectory 'arena-signing-password.dpapi'

function Assert-Exit {
  param([string]$Task)
  if ($LASTEXITCODE -ne 0) { throw "$Task (код $LASTEXITCODE)" }
}

if (!(Test-Path -LiteralPath $keystore)) {
  if (!(Test-Path -LiteralPath $passwordFile)) {
    $password = [Convert]::ToHexString([System.Security.Cryptography.RandomNumberGenerator]::GetBytes(24))
    ConvertTo-SecureString $password -AsPlainText -Force | ConvertFrom-SecureString | Set-Content -LiteralPath $passwordFile
    $password = $null
  }
}
$keyPassword = Get-Content -LiteralPath $passwordFile | ConvertTo-SecureString
$env:ARENA_APK_KEY_PASSWORD = [System.Net.NetworkCredential]::new('', $keyPassword).Password
try {
  if (!(Test-Path -LiteralPath $keystore)) {
    & (Join-Path $env:JAVA_HOME 'bin/keytool.exe') -genkeypair -alias arena -keyalg RSA -keysize 3072 -validity 3650 -storetype PKCS12 -keystore $keystore -storepass:env ARENA_APK_KEY_PASSWORD -dname 'CN=Esports Arena' -noprompt
    Assert-Exit 'Создание ключа'
  }
  $resources = Join-Path $output 'resources.zip'
  $unsigned = Join-Path $output 'unsigned.apk'
  $aligned = Join-Path $output 'aligned.apk'
  $apk = Join-Path $output 'Esports-Arena-Android.apk'
  & (Join-Path $tools 'aapt2.exe') compile --dir $stagedResources -o $resources
  Assert-Exit 'Компиляция ресурсов'
  & (Join-Path $tools 'aapt2.exe') link -o $unsigned -I $platform --manifest (Join-Path $project 'AndroidManifest.xml') --java $generated -A (Join-Path $output "web") $resources
  Assert-Exit 'Компоновка ресурсов'
  $sources = @(Get-ChildItem (Join-Path $project 'src'), $generated -Recurse -Filter '*.java' | Select-Object -ExpandProperty FullName)
  & (Join-Path $env:JAVA_HOME 'bin/javac.exe') --release 8 -encoding UTF-8 -classpath $platform -d $classes @sources
  Assert-Exit 'Компиляция Java'
  $jar = Join-Path $output 'classes.jar'
  & (Join-Path $env:JAVA_HOME 'bin/jar.exe') cf $jar -C $classes .
  Assert-Exit 'Упаковка байткода'
  & (Join-Path $tools 'd8.bat') --min-api 26 --lib $platform --output $output $jar
  Assert-Exit 'Компиляция DEX'
  & (Join-Path $env:JAVA_HOME 'bin/jar.exe') uf $unsigned -C $output classes.dex
  Assert-Exit 'Упаковка APK'
  & (Join-Path $tools 'zipalign.exe') -f -p 4 $unsigned $aligned
  Assert-Exit 'Выравнивание APK'
  & (Join-Path $tools 'apksigner.bat') sign --ks $keystore --ks-key-alias arena --ks-pass env:ARENA_APK_KEY_PASSWORD --out $apk $aligned
  Assert-Exit 'Подпись APK'
  & (Join-Path $tools 'apksigner.bat') verify --verbose $apk
  Assert-Exit 'Проверка APK'
  Get-Item -LiteralPath $apk | Select-Object FullName, Length
} finally {
  Remove-Item Env:ARENA_APK_KEY_PASSWORD -ErrorAction SilentlyContinue
}
