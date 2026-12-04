param(
  [string]$DataDirectory = (Join-Path $env:ProgramData "ParkOS\AnprConnector")
)

$ErrorActionPreference = "Stop"
$token = Read-Host "Nhập token camera dùng chung (không hiển thị)" -AsSecureString
if ($token.Length -lt 40) {
  $token.Dispose()
  throw "Token camera cần tối thiểu 40 ký tự."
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

$credentialPath = Join-Path $credentialDirectory "camera-token.dpapi"
$temporaryPath = "$credentialPath.tmp"
try {
  $protectedValue = ConvertFrom-SecureString -SecureString $token
  Set-Content -LiteralPath $temporaryPath -Value $protectedValue -Encoding ASCII -NoNewline
  Move-Item -LiteralPath $temporaryPath -Destination $credentialPath -Force
  Write-Host "Đã lưu token bằng Windows DPAPI cho tài khoản hiện tại."
  Write-Host "Cấu hình cùng token trên camera qua giao diện quản trị của hãng; script không in token ra màn hình."
} finally {
  if (Test-Path -LiteralPath $temporaryPath) { Remove-Item -LiteralPath $temporaryPath -Force }
  $token.Dispose()
}
