param(
  [string]$BindHost = "127.0.0.1",
  [int]$Port = 18765,
  [string]$LocalCoreUrl = "http://127.0.0.1:8765"
)

$ErrorActionPreference = "Stop"
$appRoot = Split-Path -Parent $PSScriptRoot
$executable = Join-Path $appRoot "ParkOS-ANPR-Connector.exe"
if (-not (Test-Path -LiteralPath $executable)) {
  throw "Không tìm thấy ParkOS-ANPR-Connector.exe trong thư mục phần mềm."
}
if ($Port -lt 1024 -or $Port -gt 65535) { throw "Port phải từ 1024 đến 65535." }
$parsedCore = [Uri]$LocalCoreUrl
if ($parsedCore.Scheme -cne "http" -or $parsedCore.Host -notin @("127.0.0.1", "localhost", "::1")) {
  throw "Local Core chỉ được gọi qua HTTP loopback."
}

$programData = if ($env:ProgramData) { $env:ProgramData } else { "C:\ProgramData" }
$credentialPath = Join-Path $programData "ParkOS\AnprConnector\credentials\camera-token.dpapi"
$secureToken = $null
$tokenPointer = [IntPtr]::Zero
$env:PARKOS_ANPR_CAMERA_TOKEN = ""
$env:PARKOS_ANPR_BIND_HOST = $BindHost
$env:PARKOS_ANPR_PORT = [string]$Port
$env:PARKOS_LOCAL_CORE_URL = $LocalCoreUrl
try {
  if (Test-Path -LiteralPath $credentialPath) {
    $protectedValue = Get-Content -LiteralPath $credentialPath -Raw
    $secureToken = ConvertTo-SecureString -String $protectedValue
    $tokenPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureToken)
    $env:PARKOS_ANPR_CAMERA_TOKEN = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($tokenPointer)
  }
  if ($BindHost -notin @("127.0.0.1", "localhost", "::1") -and -not $env:PARKOS_ANPR_CAMERA_TOKEN) {
    throw "Chỉ được bind LAN khi đã lưu token camera bằng set-camera-token.ps1."
  }
  & $executable
} finally {
  $env:PARKOS_ANPR_CAMERA_TOKEN = ""
  $env:PARKOS_ANPR_BIND_HOST = ""
  $env:PARKOS_ANPR_PORT = ""
  $env:PARKOS_LOCAL_CORE_URL = ""
  if ($tokenPointer -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($tokenPointer) }
  if ($secureToken) { $secureToken.Dispose() }
}
