param(
  [string]$BindHost = "127.0.0.1",
  [int]$Port = 18765,
  [string]$LocalCoreUrl = "http://127.0.0.1:8765"
)

$ErrorActionPreference = "Stop"
$source = Split-Path -Parent $PSScriptRoot
$executable = Join-Path $source "ParkOS-ANPR-Connector.exe"
$installDir = Join-Path $env:ProgramFiles "ParkOS\AnprConnector"
$dataDir = Join-Path $(if ($env:ProgramData) { $env:ProgramData } else { "C:\ProgramData" }) "ParkOS\AnprConnector"
$taskName = "ParkOS ANPR Connector"
$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
$os = Get-CimInstance Win32_OperatingSystem
if ([version]$os.Version -lt [version]"10.0") {
  throw "ParkOS ANPR Connector cần Windows 10 64-bit trở lên."
}
if ($os.OSArchitecture -notmatch "64-bit") {
  throw "ParkOS ANPR Connector chỉ hỗ trợ Windows 64-bit."
}
$processors = @(Get-CimInstance Win32_Processor)
$cpuNames = ($processors | ForEach-Object { $_.Name }) -join ", "
$logicalCores = ($processors | Measure-Object -Property NumberOfLogicalProcessors -Sum).Sum
$memoryGb = [math]::Round($os.TotalVisibleMemorySize / 1MB, 1)
if ($cpuNames -notmatch "Core.*i[5-9]|Xeon|Ryzen [5-9]|Threadripper") {
  Write-Warning "Cấu hình mục tiêu là Intel Core i5 trở lên hoặc CPU x86-64 tương đương. CPU phát hiện: $cpuNames"
}
if ($logicalCores -lt 4) {
  Write-Warning "CPU có ít hơn 4 luồng logic; hiệu năng nhận dạng ANPR chưa được xác nhận."
}
if ($memoryGb -lt 8) {
  Write-Warning "Máy có dưới 8 GB RAM; cấu hình này thấp hơn cấu hình lập kế hoạch cho Local Core và ANPR."
}

if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  throw "Mở PowerShell bằng Run as administrator rồi chạy lại."
}
if (-not (Test-Path -LiteralPath $executable)) {
  throw "Không tìm thấy ParkOS-ANPR-Connector.exe trong gói cài."
}
if ($Port -lt 1024 -or $Port -gt 65535) { throw "Port phải từ 1024 đến 65535." }
$parsedCore = [Uri]$LocalCoreUrl
if ($parsedCore.Scheme -cne "http" -or $parsedCore.Host -notin @("127.0.0.1", "localhost", "::1")) {
  throw "Local Core chỉ được gọi qua HTTP loopback."
}
$isLoopback = $BindHost -in @("127.0.0.1", "localhost", "::1")
$credentialPath = Join-Path $dataDir "credentials\camera-token.dpapi"
if (-not $isLoopback -and -not (Test-Path -LiteralPath $credentialPath)) {
  throw "Hãy lưu token bằng scripts\set-camera-token.ps1 trước khi nhận sự kiện từ mạng LAN."
}

$existingTask = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
if ($existingTask -and $existingTask.State -eq "Running") {
  Stop-ScheduledTask -TaskName $taskName
  $stopDeadline = (Get-Date).AddSeconds(20)
  do {
    Start-Sleep -Milliseconds 500
    $existingTask = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
  } while ($existingTask -and $existingTask.State -eq "Running" -and (Get-Date) -lt $stopDeadline)
  if ($existingTask -and $existingTask.State -eq "Running") {
    throw "Không dừng được ANPR Connector cũ để cập nhật. Dữ liệu hiện tại được giữ nguyên."
  }
}

New-Item -ItemType Directory -Path $installDir -Force | Out-Null
New-Item -ItemType Directory -Path $dataDir -Force | Out-Null
Copy-Item -Path (Join-Path $source "*") -Destination $installDir -Recurse -Force
$registerScript = Join-Path $installDir "scripts\register-startup-task.ps1"
& $registerScript -BindHost $BindHost -Port $Port -LocalCoreUrl $LocalCoreUrl -TaskName $taskName
Start-ScheduledTask -TaskName $taskName

$healthHost = if ($BindHost.Contains(":")) { "[$BindHost]" } else { $BindHost }
$appUrl = "http://${healthHost}:$Port"
$deadline = (Get-Date).AddSeconds(30)
$ready = $false
$recognitionEngine = "unknown"
while ((Get-Date) -lt $deadline) {
  try {
    $health = Invoke-RestMethod -Uri "$appUrl/health" -TimeoutSec 2
    if ($health.ready -eq $true) {
      $ready = $true
      $recognitionEngine = [string]$health.recognitionEngine
      break
    }
  } catch {}
  Start-Sleep -Seconds 1
}
if (-not $ready) {
  throw "ANPR Connector chưa vượt qua health check. Kiểm tra tác vụ ParkOS ANPR Connector và cổng $Port."
}

$shell = New-Object -ComObject WScript.Shell
$shortcutDirectory = Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs\ParkOS"
New-Item -ItemType Directory -Path $shortcutDirectory -Force | Out-Null
foreach ($shortcutPath in @(
  (Join-Path $shortcutDirectory "ParkOS ANPR Connector.lnk"),
  (Join-Path ([Environment]::GetFolderPath("Desktop")) "ParkOS ANPR Connector.lnk")
)) {
  $shortcut = $shell.CreateShortcut($shortcutPath)
  $shortcut.TargetPath = Join-Path $env:WINDIR "explorer.exe"
  $shortcut.Arguments = $appUrl
  $shortcut.Description = "Mở bảng duyệt sự kiện ParkOS ANPR."
  $shortcut.Save()
}
Write-Host "Đã cài ANPR Connector tại: $installDir"
Write-Host "Health check thành công. Mở $appUrl để duyệt sự kiện camera."
Write-Host "Gỡ phần mềm bằng scripts\uninstall-windows.ps1; dữ liệu sự kiện được giữ lại."
if ($recognitionEngine -eq "not_installed") {
  Write-Warning "Connector chỉ nhận sự kiện ANPR native từ camera; engine nhận dạng ảnh/RTSP chưa được cài."
}
