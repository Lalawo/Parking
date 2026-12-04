$ErrorActionPreference = "Stop"
$source = Split-Path -Parent $PSScriptRoot
$installDir = Join-Path $env:ProgramFiles "ParkOS\LocalCore"
$os = Get-CimInstance Win32_OperatingSystem
if ([version]$os.Version -lt [version]"10.0") {
  throw "ParkOS Local Core cần Windows 10 64-bit trở lên."
}
if ($os.OSArchitecture -notmatch "64-bit") {
  throw "ParkOS Local Core chỉ hỗ trợ Windows 64-bit."
}
$processors = @(Get-CimInstance Win32_Processor)
$cpuNames = ($processors | ForEach-Object { $_.Name }) -join ", "
$logicalCores = ($processors | Measure-Object -Property NumberOfLogicalProcessors -Sum).Sum
$memoryGb = [math]::Round($os.TotalVisibleMemorySize / 1MB, 1)
if ($cpuNames -notmatch "Core.*i[5-9]|Xeon|Ryzen [5-9]|Threadripper") {
  Write-Warning "Cấu hình mục tiêu là Intel Core i5 trở lên hoặc CPU x86-64 tương đương. CPU phát hiện: $cpuNames"
}
if ($logicalCores -lt 4) {
  Write-Warning "CPU có ít hơn 4 luồng logic; hiệu năng vận hành chưa được xác nhận."
}
if ($memoryGb -lt 8) {
  Write-Warning "Máy có dưới 8 GB RAM; cấu hình này thấp hơn cấu hình lập kế hoạch cho Local Core và ANPR."
}
$node = Get-Command node -ErrorAction SilentlyContinue
$bundledExe = Test-Path -LiteralPath (Join-Path $source "ParkOS-Local-Core.exe")
if (-not $bundledExe) {
  if (-not $node) { throw "Cần có ParkOS-Local-Core.exe hoặc cài Node.js 24 LTS." }
  $major = [int]((& $node.Source --version).TrimStart("v").Split(".")[0])
  if ($major -lt 24) { throw "Cần Node.js 24 trở lên; hiện tại là $major." }
}
$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  throw "Mở PowerShell bằng Run as administrator rồi chạy lại."
}
$taskName = "ParkOS Local Core"
$existingTask = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
if ($existingTask -and $existingTask.State -eq "Running") {
  Stop-ScheduledTask -TaskName $taskName
  $stopDeadline = (Get-Date).AddSeconds(20)
  do {
    Start-Sleep -Milliseconds 500
    $existingTask = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
  } while ($existingTask -and $existingTask.State -eq "Running" -and (Get-Date) -lt $stopDeadline)
  if ($existingTask -and $existingTask.State -eq "Running") {
    throw "Không dừng được Local Core cũ để cập nhật. Dữ liệu hiện tại được giữ nguyên."
  }
}
New-Item -ItemType Directory -Path $installDir -Force | Out-Null
Copy-Item -Path (Join-Path $source "*") -Destination $installDir -Recurse -Force
$startScript = Join-Path $installDir "scripts\start-local-core.ps1"
$action = New-ScheduledTaskAction -Execute "powershell.exe" -Argument "-NoProfile -ExecutionPolicy Bypass -File `"$startScript`""
$trigger = New-ScheduledTaskTrigger -AtLogOn -User ([Security.Principal.WindowsIdentity]::GetCurrent().Name)
$settings = New-ScheduledTaskSettingsSet -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero)
Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Settings $settings -Description "Khởi động ParkOS Local Core khi người vận hành đăng nhập." -Force | Out-Null
Start-ScheduledTask -TaskName $taskName
$appUrl = "http://127.0.0.1:8765"
$deadline = (Get-Date).AddSeconds(30)
$ready = $false
while ((Get-Date) -lt $deadline) {
  try {
    $health = Invoke-RestMethod -Uri "$appUrl/api/health" -TimeoutSec 2
    if ($health.ok -eq $true) { $ready = $true; break }
  } catch {}
  Start-Sleep -Seconds 1
}
if (-not $ready) { throw "Local Core chưa vượt qua health check sau khi cài. Kiểm tra tác vụ ParkOS Local Core và log khởi động." }
$shell = New-Object -ComObject WScript.Shell
$shortcutDirectory = Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs\ParkOS"
New-Item -ItemType Directory -Path $shortcutDirectory -Force | Out-Null
$shortcutPaths = @(
  (Join-Path $shortcutDirectory "ParkOS Local Core.lnk"),
  (Join-Path ([Environment]::GetFolderPath("Desktop")) "ParkOS Local Core.lnk")
)
foreach ($shortcutPath in $shortcutPaths) {
  $shortcut = $shell.CreateShortcut($shortcutPath)
  $shortcut.TargetPath = Join-Path $env:WINDIR "explorer.exe"
  $shortcut.Arguments = $appUrl
  $shortcut.Description = "Mở bảng điều khiển ParkOS Local Core tại bãi xe."
  $shortcut.Save()
}
Write-Host "Đã cài tại: $installDir"
Write-Host "Health check thành công. Dùng shortcut ParkOS Local Core hoặc mở $appUrl để thiết lập trạm."
Write-Host "Sau khi cấp token trong Super Admin, dùng scripts\set-sync-credential.ps1 để lưu an toàn bằng Windows DPAPI."
Write-Host "Hoàn tất cấu hình bãi và biểu phí trước khi vận hành thật."
