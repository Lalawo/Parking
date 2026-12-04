$ErrorActionPreference = "Stop"
$installDir = Join-Path $env:ProgramFiles "ParkOS\LocalCore"
$taskName = "ParkOS Local Core"
if (Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue) {
  Stop-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
  Unregister-ScheduledTask -TaskName $taskName -Confirm:$false
}
if (Test-Path $installDir) { Remove-Item -Path $installDir -Recurse -Force }
$shortcutDirectory = Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs\ParkOS"
$shortcutPaths = @(
  (Join-Path $shortcutDirectory "ParkOS Local Core.lnk"),
  (Join-Path ([Environment]::GetFolderPath("Desktop")) "ParkOS Local Core.lnk")
)
foreach ($shortcutPath in $shortcutPaths) {
  if (Test-Path $shortcutPath) { Remove-Item $shortcutPath -Force }
}
if (Test-Path $shortcutDirectory) {
  $remaining = Get-ChildItem -LiteralPath $shortcutDirectory -Force
  if (-not $remaining) { Remove-Item $shortcutDirectory -Force }
}
Write-Host "Đã gỡ chương trình, tác vụ khởi động và shortcut. Dữ liệu tại %ProgramData%\ParkOS\LocalCore được giữ nguyên."
