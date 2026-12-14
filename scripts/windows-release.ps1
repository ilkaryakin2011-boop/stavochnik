$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')
$env:CARGO_ENCODED_RUSTFLAGS = @(
  "--remap-path-prefix=$env:USERPROFILE=/build/home"
  if ($env:CARGO_HOME) { "--remap-path-prefix=$env:CARGO_HOME=/build/cargo" }
  "--remap-path-prefix=$PWD=/build/arena"
  '-C'
  'link-arg=/PDBALTPATH:%_PDB%'
) -join [char]31
npm.cmd run tauri build -- --target x86_64-pc-windows-msvc --bundles nsis
if ($LASTEXITCODE) { exit $LASTEXITCODE }
$binary = [IO.File]::ReadAllBytes((Join-Path $PWD 'src-tauri/target/x86_64-pc-windows-msvc/release/esports-arena.exe'))
foreach ($encoding in @([Text.Encoding]::ASCII,[Text.Encoding]::Unicode)) {
  $text = $encoding.GetString($binary)
  if ($text -match '[a-z]:[\\/]+Users[\\/]') { throw 'Local Windows profile path found. Do not publish.' }
}
