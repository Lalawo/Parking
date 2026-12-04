$ErrorActionPreference = "Stop"
$appRoot = Split-Path -Parent $PSScriptRoot
$executable = Join-Path $appRoot "ParkOS-Local-Core.exe"
$node = Get-Command node -ErrorAction SilentlyContinue
if (-not (Test-Path -LiteralPath $executable)) {
  if (-not $node) { throw "Không tìm thấy ParkOS-Local-Core.exe hoặc Node.js 24 LTS." }
  $major = [int]((& $node.Source --version).TrimStart("v").Split(".")[0])
  if ($major -lt 24) { throw "ParkOS Local Core yêu cầu Node.js 24 trở lên; hiện tại là $major." }
}
Set-Location $appRoot
if ($env:LOCAL_CORE_HOME) {
  $dataDir = $env:LOCAL_CORE_HOME
} else {
  $programData = if ($env:ProgramData) { $env:ProgramData } else { "C:\ProgramData" }
  $dataDir = Join-Path $programData "ParkOS\LocalCore"
}
$credentialPath = Join-Path $dataDir "credentials\installation-token.dpapi"
$secureToken = $null
$tokenPointer = [IntPtr]::Zero

# Never fall back to a persistent Windows environment variable or config.json.
$env:LOCAL_CORE_INSTALLATION_TOKEN = ""
try {
  if (Test-Path -LiteralPath $credentialPath) {
    $protectedValue = Get-Content -LiteralPath $credentialPath -Raw
    $secureToken = ConvertTo-SecureString -String $protectedValue
    $tokenPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureToken)
    $env:LOCAL_CORE_INSTALLATION_TOKEN = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($tokenPointer)
  }
  if (Test-Path -LiteralPath $executable) {
    & $executable
  } else {
    & $node.Source (Join-Path $appRoot "server.mjs")
  }
} finally {
  $env:LOCAL_CORE_INSTALLATION_TOKEN = ""
  if ($tokenPointer -ne [IntPtr]::Zero) {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($tokenPointer)
  }
  if ($secureToken) { $secureToken.Dispose() }
}
