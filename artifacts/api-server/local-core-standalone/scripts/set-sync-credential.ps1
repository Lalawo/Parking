param(
  [string]$DataDirectory = (Join-Path $env:ProgramData "ParkOS\LocalCore")
)

$ErrorActionPreference = "Stop"
$configPath = Join-Path $DataDirectory "config.json"
if (-not (Test-Path -LiteralPath $configPath)) {
  throw "Không tìm thấy config.json. Cài và cấu hình Local Core trước."
}

$config = Get-Content -LiteralPath $configPath -Raw | ConvertFrom-Json
$installationId = [string]$config.cloudInstallationId
if ($installationId -notmatch '^[1-9]\d*$') {
  throw "cloudInstallationId chưa hợp lệ. Hãy đối chiếu ID Local Installation trong Super Admin trước."
}

$confirmedId = Read-Host "Nhập lại ID Local Installation cần gán credential ($installationId)"
if ($confirmedId.Trim() -cne $installationId) {
  throw "ID không khớp; credential chưa được lưu."
}

$token = Read-Host "Dán token vừa cấp trong Super Admin (nội dung sẽ không hiển thị)" -AsSecureString
if ($token.Length -lt 40) {
  $token.Dispose()
  throw "Token quá ngắn; credential chưa được lưu."
}

$credentialDirectory = Join-Path $DataDirectory "credentials"
New-Item -ItemType Directory -Path $credentialDirectory -Force | Out-Null
$currentUser = [Security.Principal.WindowsIdentity]::GetCurrent().Name
& icacls.exe $credentialDirectory /inheritance:r /grant:r `
  "$($currentUser):(OI)(CI)F" "SYSTEM:(OI)(CI)F" | Out-Null
if ($LASTEXITCODE -ne 0) {
  $token.Dispose()
  throw "Không khóa được quyền truy cập thư mục credential."
}

$credentialPath = Join-Path $credentialDirectory "installation-token.dpapi"
$temporaryPath = "$credentialPath.tmp"
try {
  $protectedValue = ConvertFrom-SecureString -SecureString $token
  Set-Content -LiteralPath $temporaryPath -Value $protectedValue -Encoding ASCII -NoNewline
  Move-Item -LiteralPath $temporaryPath -Destination $credentialPath -Force
  Write-Host "Đã lưu credential được bảo vệ bằng Windows DPAPI cho Local Installation $installationId."
  Write-Host "Khởi động lại tác vụ ParkOS Local Core để nhận token mới."
} finally {
  if (Test-Path -LiteralPath $temporaryPath) {
    Remove-Item -LiteralPath $temporaryPath -Force
  }
  $token.Dispose()
}
