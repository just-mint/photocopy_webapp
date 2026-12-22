param(
  [switch]$InstallStartup,
  [string]$ExpectedSha256 = "",
  [switch]$SkipSignatureCheck
)

$ErrorActionPreference = "Stop"
$AgentDir = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $AgentDir

Write-Host "=== Cai dat Photocopy Print Agent ===" -ForegroundColor Green

# 1. Kiem tra Node.js
$NodeCmd = Get-Command node -ErrorAction SilentlyContinue
if (-not $NodeCmd) {
  Write-Error "Chua cai Node.js! Hay cai Node.js LTS (https://nodejs.org) roi chay lai."
}

# 2. Cai thu vien pdf-lib (ho tro dan 2 trang/mat va in thu 2 mat)
Write-Host "[1/3] Dang cai goi phu tro (pdf-lib)..." -ForegroundColor Cyan
npm install --omit=dev

# 3. Tai SumatraPDF portable vao ./bin/SumatraPDF.exe neu chua co + kiem tra chu ky so
$BinDir = Join-Path $AgentDir "bin"
$SumatraExe = Join-Path $BinDir "SumatraPDF.exe"
if (-not (Test-Path $SumatraExe)) {
  Write-Host "[2/3] Dang tai SumatraPDF 3.5.2 portable..." -ForegroundColor Cyan
  New-Item -ItemType Directory -Force -Path $BinDir | Out-Null
  $ZipUrl = "https://www.sumatrapdfreader.org/dl/rel/3.5.2/SumatraPDF-3.5.2-64.zip"
  $ZipPath = Join-Path $BinDir "sumatra.zip"
  Invoke-WebRequest -Uri $ZipUrl -OutFile $ZipPath

  if ($ExpectedSha256) {
    $ActualHash = (Get-FileHash -Path $ZipPath -Algorithm SHA256).Hash
    if ($ActualHash -ne $ExpectedSha256.Trim().ToUpperInvariant()) {
      Remove-Item $ZipPath -Force
      Write-Error "SHA-256 cua tep tai ve khong khop! Expected=$ExpectedSha256, Actual=$ActualHash"
    }
    Write-Host "Da xac thuc SHA-256 khop: $ActualHash" -ForegroundColor Green
  }

  Expand-Archive -Path $ZipPath -DestinationPath $BinDir -Force
  Remove-Item $ZipPath -Force

  $Found = Get-ChildItem -Path $BinDir -Filter "SumatraPDF*.exe" | Select-Object -First 1
  if (-not $Found) {
    Write-Error "Khong tim thay SumatraPDF.exe sau khi giai nen."
  }
  if ($Found.Name -ne "SumatraPDF.exe") {
    Move-Item -Path $Found.FullName -Destination $SumatraExe -Force
  }

  if (-not $SkipSignatureCheck) {
    $Sig = Get-AuthenticodeSignature -FilePath $SumatraExe
    if ($Sig.Status -ne "Valid") {
      Remove-Item $SumatraExe -Force
      Write-Error "Tu choi cai dat: Chu ky so cua SumatraPDF.exe khong hop le ($($Sig.Status)). Chay lai voi -SkipSignatureCheck chi khi ban tin tuong tep nay."
    }
    Write-Host "Da xac thuc chu ky so hop le: $($Sig.SignerCertificate.Subject)" -ForegroundColor Green
  }
  Write-Host "Da tai xong: $SumatraExe" -ForegroundColor Green
} else {
  Write-Host "[2/3] Da co san SumatraPDF.exe" -ForegroundColor Green
}

# 4. Tao file .env mau neu chua co
$EnvFile = Join-Path $AgentDir ".env"
if (-not (Test-Path $EnvFile)) {
  Copy-Item (Join-Path $AgentDir ".env.example") $EnvFile
  Write-Host "[3/3] Da tao file .env - Hay dan APP_URL va PRINT_AGENT_TOKEN vao file nay!" -ForegroundColor Yellow
} else {
  Write-Host "[3/3] Da co san file .env" -ForegroundColor Green
}

# 5. (Tuy chon) Tu khoi dong cung Windows: uu tien Scheduled Task (tu bat lai khi crash), fallback Startup shortcut
if ($InstallStartup) {
  $TaskName = "Photocopy115PrintAgent"
  $StartBat = Join-Path $AgentDir "start.bat"
  $TaskRegistered = $false

  try {
    $Action = New-ScheduledTaskAction -Execute "cmd.exe" -Argument "/c `"$StartBat`"" -WorkingDirectory $AgentDir
    $Trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
    $Settings = New-ScheduledTaskSettingsSet `
      -AllowStartIfOnBatteries `
      -DontStopIfGoingOnBatteries `
      -ExecutionTimeLimit ([TimeSpan]::Zero) `
      -MultipleInstances IgnoreNew `
      -RestartCount 3 `
      -RestartInterval (New-TimeSpan -Minutes 1)

    Register-ScheduledTask -TaskName $TaskName -Action $Action -Trigger $Trigger -Settings $Settings -Force | Out-Null
    $TaskRegistered = $true
    Write-Host "Da tao Windows Scheduled Task '$TaskName' (tu chay khi mo may + tu khoi dong lai khi loi)." -ForegroundColor Green
  } catch {
    Write-Warning "Khong tao duoc Scheduled Task ($($_.Exception.Message)). Chuyen sang Startup shortcut..."
  }

  if (-not $TaskRegistered) {
    $StartupDir = [Environment]::GetFolderPath("Startup")
    $ShortcutPath = Join-Path $StartupDir "PhotocopyPrintAgent.lnk"
    $Shell = New-Object -ComObject WScript.Shell
    $Shortcut = $Shell.CreateShortcut($ShortcutPath)
    $Shortcut.TargetPath = $StartBat
    $Shortcut.WorkingDirectory = $AgentDir
    $Shortcut.WindowStyle = 7 # Minimized
    $Shortcut.Save()
    Write-Host "Da bat tu dong khoi dong cung Windows qua Startup folder: $ShortcutPath" -ForegroundColor Green
  }
}

Write-Host ""
Write-Host "Hoan tat! Buoc tiep theo:" -ForegroundColor Green
Write-Host "  1. Dan APP_URL va PRINT_AGENT_TOKEN vao file .env" -ForegroundColor White
Write-Host "  2. Chay 'npm run dry-run' de test ket noi (khong ton giay)" -ForegroundColor White
Write-Host "  3. Chay 'start.bat' de bat dau in truc tiep" -ForegroundColor White
