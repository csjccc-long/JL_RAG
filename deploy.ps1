<#
.SYNOPSIS
    智流 RAG (JL_RAG) · Windows 一键部署脚本
.DESCRIPTION
    1. 自动检测本机硬件配置（CPU / 内存 / 磁盘）并对照最低配置要求给出提示；
    2. 自动检测 Docker Desktop / Git / Node.js 是否安装，未安装则通过 winget 或官方安装包自动下载安装；
    3. 自动拉起 Docker Desktop 引擎并等待就绪；
    4. 支持 full（完整服务）与 demo（纯前端离线演示模式）两种一键部署。
.EXAMPLE
    powershell -NoProfile -ExecutionPolicy Bypass -File .\deploy.ps1
    powershell -NoProfile -ExecutionPolicy Bypass -File .\deploy.ps1 -Mode demo -WebPort 8088
    powershell -NoProfile -ExecutionPolicy Bypass -File .\deploy.ps1 -Force
#>
[CmdletBinding()]
param(
    [ValidateSet('full', 'demo')]
    [string]$Mode = 'full',
    [int]$WebPort = 0,
    [string]$ProjectName = 'ragflowv26',
    [switch]$Force
)

$ErrorActionPreference = 'Stop'
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
if ($WebPort -le 0) {
    $WebPort = if ($Mode -eq 'demo') { 80 } else { 18081 }
}

function Write-Info([string]$Msg) { Write-Host "[INFO] $Msg" -ForegroundColor Cyan }
function Write-Ok([string]$Msg)   { Write-Host "[ OK ] $Msg" -ForegroundColor Green }
function Write-Warn([string]$Msg) { Write-Host "[WARN] $Msg" -ForegroundColor Yellow }
function Write-Err([string]$Msg)  { Write-Host "[ERR ] $Msg" -ForegroundColor Red }

function Test-Hardware {
    Write-Info "正在检测本机硬件配置..."
    $cs = Get-CimInstance Win32_ComputerSystem
    $cpu = Get-CimInstance Win32_Processor | Measure-Object -Property NumberOfLogicalProcessors -Sum
    $driveLetter = (Split-Path -Qualifier $ScriptDir)
    $disk = Get-CimInstance Win32_LogicalDisk -Filter "DeviceID='$driveLetter'"

    $cpuCores = [int]$cpu.Sum
    $memGb = [math]::Round($cs.TotalPhysicalMemory / 1GB, 1)
    $diskGb = [math]::Round($disk.FreeSpace / 1GB, 1)

    Write-Host "  CPU 逻辑核 : $cpuCores 核"
    Write-Host "  物理内存   : $memGb GiB"
    Write-Host "  磁盘可用   : $diskGb GiB ($driveLetter)"

    $minCpu = if ($Mode -eq 'demo') { 1 } else { 4 }
    $minMem = if ($Mode -eq 'demo') { 1 } else { 8 }
    $minDisk = if ($Mode -eq 'demo') { 2 } else { 80 }

    $failed = $false
    if ($cpuCores -lt $minCpu) { Write-Warn "CPU 低于 $Mode 模式最低要求（需 >= $minCpu 核）"; $failed = $true }
    if ($memGb -lt $minMem)    { Write-Warn "内存低于 $Mode 模式最低要求（需 >= $minMem GiB，完整版推荐 16 GiB）"; $failed = $true }
    if ($diskGb -lt $minDisk)  { Write-Warn "磁盘可用空间低于 $Mode 模式最低要求（需 >= $minDisk GiB）"; $failed = $true }

    if ($failed) {
        if ($Force) {
            Write-Warn "已指定 -Force，忽略硬件配置告警继续部署。"
        } else {
            Write-Err "当前机器未达到 $Mode 模式最低配置要求！如需强制继续请加 -Force，或改用 -Mode demo 体验纯前端演示版。"
            exit 1
        }
    } else {
        Write-Ok "硬件配置满足 $Mode 模式最低要求。"
    }
}

function Install-WithWinget([string]$PackageId, [string]$DisplayName) {
    if (Get-Command winget -ErrorAction SilentlyContinue) {
        Write-Info "通过 winget 自动下载安装 $DisplayName ($PackageId)..."
        winget install -e --id $PackageId --accept-package-agreements --accept-source-agreements
        if ($LASTEXITCODE -ne 0) {
            throw "winget 安装 $DisplayName 失败（退出码 $LASTEXITCODE）。"
        }
        return $true
    }
    return $false
}

function Ensure-Git {
    if (Get-Command git -ErrorAction SilentlyContinue) {
        Write-Ok "已检测到 Git: $(git --version)"
        return
    }
    Write-Warn "未检测到 Git，尝试自动下载安装..."
    if (-not (Install-WithWinget -PackageId 'Git.Git' -DisplayName 'Git')) {
        Write-Err "未检测到 winget，请手动安装 Git: https://git-scm.com/download/win"
        exit 1
    }
    $env:Path = [System.Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [System.Environment]::GetEnvironmentVariable('Path', 'User')
    Write-Ok "Git 安装完成。"
}

function Ensure-Node {
    if ((Get-Command node -ErrorAction SilentlyContinue) -and (Get-Command npm -ErrorAction SilentlyContinue)) {
        Write-Ok "已检测到 Node.js: $(node -v)"
        return
    }
    Write-Warn "未检测到 Node.js，尝试自动下载安装 Node.js LTS..."
    if (-not (Install-WithWinget -PackageId 'OpenJS.NodeJS.LTS' -DisplayName 'Node.js LTS')) {
        Write-Err "未检测到 winget，请手动安装 Node.js 18+: https://nodejs.org/"
        exit 1
    }
    $env:Path = [System.Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [System.Environment]::GetEnvironmentVariable('Path', 'User')
    Write-Ok "Node.js 安装完成。"
}

function Ensure-Docker {
    $dockerCmd = Get-Command docker -ErrorAction SilentlyContinue
    if (-not $dockerCmd) {
        Write-Warn "未检测到 Docker Desktop，正在自动下载安装..."
        $installed = Install-WithWinget -PackageId 'Docker.DockerDesktop' -DisplayName 'Docker Desktop'
        if (-not $installed) {
            $installer = Join-Path $env:TEMP 'DockerDesktopInstaller.exe'
            Write-Info "未检测到 winget，正在下载官方 Docker Desktop 安装包至 $installer ..."
            Invoke-WebRequest -Uri 'https://desktop.docker.com/win/main/amd64/Docker%20Desktop%20Installer.exe' -OutFile $installer
            Write-Info "正在启动 Docker Desktop 安装程序，请按提示完成安装..."
            Start-Process -FilePath $installer -ArgumentList 'install', '--quiet' -Wait
        }
        $env:Path = [System.Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [System.Environment]::GetEnvironmentVariable('Path', 'User')
        Write-Warn "Docker Desktop 已安装。如为首次安装 WSL2/Docker，可能需要重启电脑后再重新运行本脚本。"
    } else {
        Write-Ok "已检测到 Docker: $(docker --version)"
    }

    # 检查 Docker Daemon 是否运行
    $prevPref = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    docker info *> $null
    $daemonOk = ($LASTEXITCODE -eq 0)
    $ErrorActionPreference = $prevPref

    if (-not $daemonOk) {
        $desktopExe = 'C:\Program Files\Docker\Docker\Docker Desktop.exe'
        if (Test-Path $desktopExe) {
            Write-Info "Docker 引擎未启动，正在自动拉起 Docker Desktop..."
            Start-Process -FilePath $desktopExe
        } else {
            Write-Warn "请手动启动 Docker Desktop..."
        }
        $waited = 0
        while ($waited -lt 240) {
            Start-Sleep -Seconds 3
            $waited += 3
            $ErrorActionPreference = 'Continue'
            docker info *> $null
            $okNow = ($LASTEXITCODE -eq 0)
            $ErrorActionPreference = $prevPref
            if ($okNow) { break }
            Write-Host "." -NoNewline
        }
        Write-Host ""
        if (-not $okNow) {
            Write-Err "等待 Docker 引擎就绪超时（240s），请确认 Docker Desktop 正常运行后重试。"
            exit 1
        }
    }
    Write-Ok "Docker 引擎运行正常。"
}

function Deploy-Full {
    Set-Location (Join-Path $ScriptDir 'docker')
    Write-Info "正在通过 Docker Compose 启动完整服务（项目名: $ProjectName，Web 端口: $WebPort）..."
    $env:SVR_HTTP_PORT = "$WebPort"
    docker compose -p $ProjectName -f docker-compose.yml up -d
    if ($LASTEXITCODE -ne 0) { throw "docker compose up 失败。" }

    Write-Info "等待 RAG 后端 API 就绪（最多 180 秒）..."
    $waited = 0
    $ready = $false
    while ($waited -lt 180) {
        try {
            $resp = Invoke-WebRequest -UseBasicParsing -Uri 'http://127.0.0.1:9380/api/v1/system/version' -TimeoutSec 3
            if ($resp.StatusCode -eq 200) { $ready = $true; break }
        } catch {}
        Start-Sleep -Seconds 3
        $waited += 3
    }

    Write-Host ""
    Write-Host "============================================================" -ForegroundColor Green
    if ($ready) { Write-Ok "智流 RAG (JL_RAG) 完整版部署完成！" }
    else        { Write-Warn "容器已启动，后端仍在初始化，请稍候查看日志。" }
    Write-Host "  工作台地址  : http://127.0.0.1:$WebPort/"
    Write-Host "  API 健康检查: http://127.0.0.1:9380/api/v1/system/version"
    Write-Host "  查看容器状态: docker compose -p $ProjectName -f docker/docker-compose.yml ps"
    Write-Host "  停止服务    : docker compose -p $ProjectName -f docker/docker-compose.yml down"
    Write-Host "============================================================" -ForegroundColor Green
}

function Deploy-Demo {
    Ensure-Node
    $webDir = Join-Path $ScriptDir 'web'
    Set-Location $webDir
    if (-not (Test-Path (Join-Path $webDir 'node_modules'))) {
        Write-Info "正在安装前端依赖..."
        npm install --no-audit --no-fund
    }
    Write-Info "正在构建离线演示模式静态产物（vite build --mode demo）..."
    npx vite build --mode demo --outDir dist-demo
    if ($LASTEXITCODE -ne 0) { throw "前端演示版构建失败。" }

    $nginxConf = Join-Path $webDir '.nginx-demo.conf'
    $confText = @'
server {
    listen 80;
    server_name _;
    root /usr/share/nginx/html;
    index index.html;
    gzip on;
    gzip_min_length 1024;
    gzip_types text/plain text/css application/json application/javascript image/svg+xml;
    location = /index.html { add_header Cache-Control "no-cache, no-store, must-revalidate"; }
    location ~* \.(js|css|png|jpg|svg|webp|woff2?|ttf|glb|bin)$ { expires 30d; try_files $uri =404; }
    location / { try_files $uri $uri/ /index.html; }
}
'@
    [IO.File]::WriteAllText($nginxConf, $confText, (New-Object Text.UTF8Encoding($false)))

    $ErrorActionPreference = 'Continue'
    docker rm -f jl-rag-demo-web *> $null
    $ErrorActionPreference = 'Stop'

    $distPath = Join-Path $webDir 'dist-demo'
    docker run -d --name jl-rag-demo-web --restart unless-stopped `
        -p "${WebPort}:80" `
        -v "${distPath}:/usr/share/nginx/html:ro" `
        -v "${nginxConf}:/etc/nginx/conf.d/default.conf:ro" `
        nginx:1.27-alpine | Out-Null

    Write-Host ""
    Write-Host "============================================================" -ForegroundColor Green
    Write-Ok "智流 RAG (JL_RAG) 纯前端演示版部署完成！"
    Write-Host "  演示地址 : http://127.0.0.1:$WebPort/"
    Write-Host "  停止容器 : docker rm -f jl-rag-demo-web"
    Write-Host "============================================================" -ForegroundColor Green
}

Write-Host "============================================================" -ForegroundColor Cyan
Write-Host "  智流 RAG (JL_RAG) Windows 一键部署脚本 [Mode=$Mode, Port=$WebPort]" -ForegroundColor Cyan
Write-Host "============================================================" -ForegroundColor Cyan
Test-Hardware
Ensure-Git
Ensure-Docker
if ($Mode -eq 'demo') { Deploy-Demo } else { Deploy-Full }
