param(
  [string]$BindHost = "127.0.0.1",
  [int]$Port = 18765,
  [string]$LocalCoreUrl = "http://127.0.0.1:8765",
  [string]$TaskName = "ParkOS ANPR Connector"
)

$ErrorActionPreference = "Stop"
$script = Join-Path $PSScriptRoot "start-anpr-connector.ps1"
if (-not (Test-Path -LiteralPath $script)) { throw "Không tìm thấy start-anpr-connector.ps1." }
$arguments = "-NoProfile -ExecutionPolicy Bypass -File `"$script`" -BindHost `"$BindHost`" -Port $Port -LocalCoreUrl `"$LocalCoreUrl`""
$action = New-ScheduledTaskAction -Execute "powershell.exe" -Argument $arguments
$trigger = New-ScheduledTaskTrigger -AtLogOn -User ([Security.Principal.WindowsIdentity]::GetCurrent().Name)
$settings = New-ScheduledTaskSettingsSet -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero)
Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings `
  -Description "Nhận và duyệt sự kiện ANPR camera ParkOS." -Force | Out-Null
Write-Host "Đã đăng ký ParkOS ANPR Connector chạy khi đăng nhập Windows."
