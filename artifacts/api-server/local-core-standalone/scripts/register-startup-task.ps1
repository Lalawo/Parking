param(
  [string]$TaskName = "ParkOS Local Core"
)
$ErrorActionPreference = "Stop"
$script = Join-Path $PSScriptRoot "start-local-core.ps1"
if (-not (Test-Path $script)) { throw "Không tìm thấy start-local-core.ps1." }
$action = New-ScheduledTaskAction -Execute "powershell.exe" -Argument "-NoProfile -ExecutionPolicy Bypass -File `"$script`""
$trigger = New-ScheduledTaskTrigger -AtLogOn
$settings = New-ScheduledTaskSettingsSet -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero)
Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings -Description "Khởi động ParkOS Local Core sau khi người vận hành đăng nhập." -Force | Out-Null
Write-Host "Đã đăng ký tác vụ khởi động theo phiên đăng nhập Windows: $TaskName"
Write-Host "Để gỡ: Unregister-ScheduledTask -TaskName `"$TaskName`" -Confirm:`$false"
