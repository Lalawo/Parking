$ErrorActionPreference = "Stop"
$installDir = Join-Path $env:ProgramFiles "ParkOS\AnprConnector"
$taskName = "ParkOS ANPR Connector"
$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())

if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  throw "Mở PowerShell bằng Run as administrator rồi chạy lại."
}
Stop-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
Unregister-ScheduledTask -TaskName $taskName -Confirm:$false -ErrorAction SilentlyContinue
$shortcutDirectory = Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs\ParkOS"
Remove-Item -LiteralPath (Join-Path $shortcutDirectory "ParkOS ANPR Connector.lnk") -Force -ErrorAction SilentlyContinue
Remove-Item -LiteralPath (Join-Path ([Environment]::GetFolderPath("Desktop")) "ParkOS ANPR Connector.lnk") -Force -ErrorAction SilentlyContinue
Remove-Item -LiteralPath $installDir -Recurse -Force -ErrorAction SilentlyContinue
Write-Host "Đã gỡ ANPR Connector và tác vụ khởi động. Dữ liệu, token DPAPI và lịch sử vẫn giữ tại ProgramData."
