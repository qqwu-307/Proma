# GLPOLY工作台 - 安装环境检测与依赖安装
#
# 两种模式：
#   检测模式（无参数）：输出 KEY=VALUE 结果供 NSIS 解析，退出码：
#       0  = 硬性要求通过
#       10 = 硬性要求不满足（系统/架构/磁盘），必须中止
#   安装模式：
#       -InstallGit    静默下载安装 Git
#       -InstallNode   静默下载安装 Node.js
#
# 为什么询问放在 NSIS 而不是这里：MessageBox 由安装器进程弹出更可靠，
# 且脚本保持只做「检测 + 安装」两件纯粹的事，便于单独测试。
#
# 依赖说明：Electron 自带 Chromium；node-pty 的 .node 与 conpty.dll 静态链接或
# 只依赖系统自带 UCRT，因此**不需要** WebView2 或 VC++ 运行库。
# Git / Node.js 只影响「Agent 的 git 功能」与「npx 型 MCP 服务器」两项可选能力。

param(
  [switch]$InstallGit,
  [switch]$InstallNode,
  [switch]$CheckGit,
  [switch]$CheckNode,
  [string]$OutFile
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$MIN_BUILD = 17763        # Windows 10 1809
$MIN_MEMORY_GB = 4        # 低于此值仅警告
$MIN_DISK_FREE_GB = 3     # 低于此值阻止

# 结果同时写到标准输出和（可选的）结果文件。
# NSIS 用 FileOpen 读结果文件做判断，比解析 nsExec 的 stdout 可靠。
$script:Lines = New-Object System.Collections.Generic.List[string]

# NSIS 安装器是 32 位进程，$env:ProgramFiles 会被 WOW64 重定向到
# 「C:\Program Files (x86)」，导致检测不到装在 64 位目录下的 Git / Node。
# ProgramW6432 始终指向真正的 64 位 Program Files，优先使用。
function Get-ProgramFiles64 {
  if ($env:ProgramW6432 -and (Test-Path $env:ProgramW6432)) { return $env:ProgramW6432 }
  if ($env:ProgramFiles) { return $env:ProgramFiles }
  return 'C:\Program Files'
}

function Say([string]$text) {
  Write-Host $text
  $script:Lines.Add($text) | Out-Null
}

function Flush-Result([int]$code) {
  if ($OutFile) {
    try {
      $script:Lines | Set-Content -Path $OutFile -Encoding UTF8
    } catch {
      Write-Host "无法写入结果文件: $($_.Exception.Message)"
    }
  }
  exit $code
}

# ============================================================
# 单个依赖检测（供 NSIS 用退出码判断，避免字符串解析）
#   退出码 0 = 已安装，1 = 未安装
# ============================================================

function Test-GitPresent {
  $cmd = Get-Command git.exe -ErrorAction SilentlyContinue
  if (-not $cmd) { $cmd = Get-Command git -ErrorAction SilentlyContinue }
  if ($cmd -and $cmd.Source -and (Test-Path $cmd.Source)) { return $true }
  $pf64 = Get-ProgramFiles64
  foreach ($c in @(
    (Join-Path $pf64 'Git\cmd\git.exe'),
    (Join-Path $pf64 'Git\bin\git.exe'),
    "$env:LOCALAPPDATA\Programs\Git\cmd\git.exe",
    "$env:LOCALAPPDATA\Programs\Git\bin\git.exe"
  )) {
    if (Test-Path $c) { return $true }
  }
  return $false
}

function Test-NodePresent {
  $cmd = Get-Command node.exe -ErrorAction SilentlyContinue
  if (-not $cmd) { $cmd = Get-Command node -ErrorAction SilentlyContinue }
  if ($cmd -and $cmd.Source -and (Test-Path $cmd.Source)) { return $true }
  $pf64 = Get-ProgramFiles64
  foreach ($c in @(
    (Join-Path $pf64 'nodejs\node.exe'),
    "$env:LOCALAPPDATA\Programs\nodejs\node.exe"
  )) {
    if (Test-Path $c) { return $true }
  }
  return $false
}

if ($CheckGit)  { if (Test-GitPresent)  { exit 0 } else { exit 1 } }
if ($CheckNode) { if (Test-NodePresent) { exit 0 } else { exit 1 } }

# ============================================================
# 安装模式
# ============================================================

function Install-Git {
  Say '正在下载 Git（约 66 MB）...'
  $url = 'https://github.com/git-for-windows/git/releases/download/v2.47.1.windows.1/Git-2.47.1-64-bit.exe'
  $installer = Join-Path $env:TEMP 'glpoly-git-setup.exe'
  try {
    Invoke-WebRequest -Uri $url -OutFile $installer -UseBasicParsing -TimeoutSec 900
    Say '正在静默安装 Git...'
    $p = Start-Process -FilePath $installer `
      -ArgumentList '/VERYSILENT', '/NORESTART', '/NOCANCEL', '/SP-' `
      -Wait -PassThru
    if ($p.ExitCode -eq 0) { Say 'GIT_INSTALL=ok' } else { Say "GIT_INSTALL=fail:$($p.ExitCode)" }
  } catch {
    Say "GIT_INSTALL=fail:$($_.Exception.Message)"
  } finally {
    if (Test-Path $installer) { Remove-Item $installer -Force -ErrorAction SilentlyContinue }
  }
  return
}

function Install-Node {
  $ver = '22.13.1'
  # 国内镜像优先，失败再走官方源
  $urls = @(
    "https://npmmirror.com/mirrors/node/v$ver/node-v$ver-x64.msi",
    "https://nodejs.org/dist/v$ver/node-v$ver-x64.msi"
  )
  $installer = Join-Path $env:TEMP 'glpoly-node-setup.msi'
  $ok = $false
  foreach ($u in $urls) {
    try {
      Say "正在下载 Node.js（约 28 MB）..."
      Invoke-WebRequest -Uri $u -OutFile $installer -UseBasicParsing -TimeoutSec 900
      $ok = $true
      break
    } catch {
      Say "镜像不可用，尝试下一个源..."
    }
  }
  if (-not $ok) {
    Say 'NODE_INSTALL=fail:所有下载源都失败'
    return
  }
  try {
    Say '正在静默安装 Node.js...'
    $p = Start-Process -FilePath 'msiexec.exe' `
      -ArgumentList '/i', "`"$installer`"", '/qn', '/norestart' `
      -Wait -PassThru
    # 3010 = 成功但需重启，同样视为已装
    if ($p.ExitCode -eq 0 -or $p.ExitCode -eq 3010) {
      Say 'NODE_INSTALL=ok'
    } else {
      Say "NODE_INSTALL=fail:$($p.ExitCode)"
    }
  } catch {
    Say "NODE_INSTALL=fail:$($_.Exception.Message)"
  } finally {
    if (Test-Path $installer) { Remove-Item $installer -Force -ErrorAction SilentlyContinue }
  }
  return
}

if ($InstallGit) { Install-Git; Flush-Result 0 }
if ($InstallNode) { Install-Node; Flush-Result 0 }

# ============================================================
# 检测模式
# ============================================================

# 系统
if (-not [Environment]::Is64BitOperatingSystem) {
  Say 'ARCH=32bit'
  Say 'FATAL=需要 64 位 Windows'
  Flush-Result 10
}
Say 'ARCH=64bit'

$ver = Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion' -ErrorAction SilentlyContinue
$build = 0
if ($ver -and $ver.CurrentBuildNumber) { $build = [int]$ver.CurrentBuildNumber }
$productName = if ($ver) { $ver.ProductName } else { 'Windows' }
$displayVersion = if ($ver -and $ver.DisplayVersion) { $ver.DisplayVersion } else { '' }

if ($build -eq 0) {
  Say 'WINBUILD=unknown'
  Say 'FATAL=无法识别 Windows 版本'
  Flush-Result 10
}

Say "WINBUILD=$build"
Say "WINDESC=$productName $displayVersion"

if ($build -lt $MIN_BUILD) {
  Say "FATAL=需要 Windows 10 1809 (build $MIN_BUILD) 或更高；当前 build build$build"
  Flush-Result 10
}

# 内存
$memGB = 0
try {
  $memBytes = (Get-CimInstance Win32_ComputerSystem -ErrorAction Stop).TotalPhysicalMemory
  $memGB = [math]::Round($memBytes / 1GB, 1)
} catch {
  try {
    $memBytes = (Get-WmiObject Win32_ComputerSystem -ErrorAction Stop).TotalPhysicalMemory
    $memGB = [math]::Round($memBytes / 1GB, 1)
  } catch { $memGB = 0 }
}
Say "MEMGB=$memGB"

# 磁盘
$drive = (Get-Item (Get-ProgramFiles64)).PSDrive.Name
$freeGB = 0
try {
  $disk = New-Object System.IO.DriveInfo("$drive`:")
  $freeGB = [math]::Round($disk.AvailableFreeSpace / 1GB, 1)
} catch { $freeGB = 0 }
Say "DISKDRIVE=$drive"
Say "DISKGB=$freeGB"

if ($freeGB -gt 0 -and $freeGB -lt $MIN_DISK_FREE_GB) {
  Say "FATAL=$drive 盘可用 $freeGB GB，低于所需 $MIN_DISK_FREE_GB GB"
  Flush-Result 10
}

Say "GIT=$(if (Test-GitPresent) { 'present' } else { 'missing' })"
Say "NODE=$(if (Test-NodePresent) { 'present' } else { 'missing' })"

Say 'CHECK=done'
Flush-Result 0
