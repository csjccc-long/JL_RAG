#!/usr/bin/env bash
# ==============================================================================
# 智流 RAG (JL_RAG) · Linux / macOS 一键部署脚本
# 功能：
#   1. 硬件配置预检（CPU / 内存 / 磁盘），对照项目最低配置要求给出提示
#   2. 外部依赖自动检测与安装（curl / git / Docker / Docker Compose / Node.js）
#   3. 支持两种模式：
#        --mode full  完整后端 + 前端 + 数据库 + 检索引擎（默认，需 >= 4C 8G）
#        --mode demo  纯前端离线演示模式（仅需 Nginx 容器，2C 2G 即可流畅运行）
# 用法：
#   bash deploy.sh
#   bash deploy.sh --mode full --port 18081
#   bash deploy.sh --mode demo --port 80
#   bash deploy.sh --force   # 忽略硬件配置告警强制继续
# ==============================================================================

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MODE="full"
WEB_PORT=""
PROJECT_NAME="ragflowv26"
FORCE=0
USE_CN_MIRROR=1

# 颜色输出
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
CYAN='\033[0;36m'
NC='\033[0m'

info()  { echo -e "${CYAN}[INFO]${NC} $*"; }
ok()    { echo -e "${GREEN}[ OK ]${NC} $*"; }
warn()  { echo -e "${YELLOW}[WARN]${NC} $*"; }
err()   { echo -e "${RED}[ERR ]${NC} $*" >&2; }

usage() {
  cat <<EOF
智流 RAG (JL_RAG) 一键部署脚本

用法: bash deploy.sh [选项]
  --mode <full|demo>   部署模式：full=完整服务（默认），demo=纯前端离线演示版
  --port <PORT>        对外 Web 端口（full 默认 18081，demo 默认 80）
  --project <NAME>     Docker Compose 项目名（默认 ragflowv26）
  --no-cn-mirror       安装 Docker 时不使用国内镜像源
  --force              硬件配置低于最低要求时仍强制继续
  -h, --help           显示本帮助信息
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --mode)         MODE="${2:-full}"; shift 2 ;;
    --port)         WEB_PORT="${2:-}"; shift 2 ;;
    --project)      PROJECT_NAME="${2:-ragflowv26}"; shift 2 ;;
    --no-cn-mirror) USE_CN_MIRROR=0; shift ;;
    --force)        FORCE=1; shift ;;
    -h|--help)      usage; exit 0 ;;
    *) err "未知参数: $1"; usage; exit 1 ;;
  esac
done

if [[ "$MODE" != "full" && "$MODE" != "demo" ]]; then
  err "无效模式: $MODE（仅支持 full 或 demo）"
  exit 1
fi

if [[ -z "$WEB_PORT" ]]; then
  [[ "$MODE" == "demo" ]] && WEB_PORT=80 || WEB_PORT=18081
fi

OS_TYPE="$(uname -s)"
SUDO=""
if [[ "$(id -u)" -ne 0 ]] && command -v sudo >/dev/null 2>&1; then
  SUDO="sudo"
fi

# ------------------------------------------------------------------------------
# 1. 硬件配置预检
# ------------------------------------------------------------------------------
check_hardware() {
  info "正在检测宿主机硬件配置..."
  local cpu_cores=0 mem_gb=0 disk_gb=0

  if [[ "$OS_TYPE" == "Linux" ]]; then
    cpu_cores="$(nproc 2>/dev/null || echo 1)"
    local mem_kb
    mem_kb="$(awk '/MemTotal/ {print $2}' /proc/meminfo 2>/dev/null || echo 0)"
    mem_gb="$(( (mem_kb + 524288) / 1048576 ))"
    disk_gb="$(df -BG "$SCRIPT_DIR" | awk 'NR==2 {gsub(/G/,"",$4); print $4}')"
  elif [[ "$OS_TYPE" == "Darwin" ]]; then
    cpu_cores="$(sysctl -n hw.ncpu 2>/dev/null || echo 1)"
    local mem_bytes
    mem_bytes="$(sysctl -n hw.memsize 2>/dev/null || echo 0)"
    mem_gb="$(( mem_bytes / 1073741824 ))"
    disk_gb="$(df -g "$SCRIPT_DIR" | awk 'NR==2 {print $4}')"
  fi

  echo "  CPU 核数   : ${cpu_cores} 核"
  echo "  物理内存   : ${mem_gb} GiB"
  echo "  可用磁盘   : ${disk_gb} GiB"

  local min_cpu=4 min_mem=8 min_disk=80
  if [[ "$MODE" == "demo" ]]; then
    min_cpu=1; min_mem=1; min_disk=2
  fi

  local failed=0
  if (( cpu_cores < min_cpu )); then
    warn "CPU 低于 ${MODE} 模式最低要求（需要 >= ${min_cpu} 核，当前 ${cpu_cores} 核）"
    failed=1
  fi
  if (( mem_gb < min_mem )); then
    warn "内存低于 ${MODE} 模式最低要求（需要 >= ${min_mem} GiB，当前 ${mem_gb} GiB；完整版推荐 16 GiB）"
    failed=1
  fi
  if (( disk_gb < min_disk )); then
    warn "可用磁盘低于 ${MODE} 模式最低要求（需要 >= ${min_disk} GiB，当前 ${disk_gb} GiB）"
    failed=1
  fi

  if (( failed == 1 )); then
    if (( FORCE == 1 )); then
      warn "已指定 --force，忽略硬件不足警告继续部署。"
    else
      err "当前机器未达到 ${MODE} 模式最低配置要求！"
      if [[ "$MODE" == "full" ]]; then
        echo "  提示：若仅需展示前端界面与假数据，可改用纯前端演示模式："
        echo "        bash deploy.sh --mode demo --port 80"
        echo "  或确认配置 Swap 后加 --force 强制执行。"
      fi
      exit 1
    fi
  else
    ok "硬件配置满足 ${MODE} 模式最低要求。"
  fi
}

# ------------------------------------------------------------------------------
# 2. 包管理器辅助安装基础命令
# ------------------------------------------------------------------------------
install_pkg() {
  local pkg="$1"
  if command -v apt-get >/dev/null 2>&1; then
    $SUDO apt-get update -y >/dev/null
    $SUDO apt-get install -y "$pkg"
  elif command -v dnf >/dev/null 2>&1; then
    $SUDO dnf install -y "$pkg"
  elif command -v yum >/dev/null 2>&1; then
    $SUDO yum install -y "$pkg"
  elif command -v brew >/dev/null 2>&1; then
    brew install "$pkg"
  else
    err "未检测到受支持的包管理器，请手动安装: $pkg"
    exit 1
  fi
}

ensure_basic_tools() {
  for cmd in curl git; do
    if ! command -v "$cmd" >/dev/null 2>&1; then
      warn "未检测到 ${cmd}，正在自动安装..."
      install_pkg "$cmd"
    fi
  done
  ok "基础工具 (curl, git) 就绪。"
}

# ------------------------------------------------------------------------------
# 3. 检测并自动下载安装 Docker & Docker Compose
# ------------------------------------------------------------------------------
ensure_docker() {
  if ! command -v docker >/dev/null 2>&1; then
    warn "未检测到 Docker，正在自动下载并安装..."
    if [[ "$OS_TYPE" == "Linux" ]]; then
      if (( USE_CN_MIRROR == 1 )); then
        curl -fsSL https://get.docker.com | $SUDO sh -s -- --mirror Aliyun
      else
        curl -fsSL https://get.docker.com | $SUDO sh
      fi
      $SUDO systemctl enable --now docker >/dev/null 2>&1 || true
    elif [[ "$OS_TYPE" == "Darwin" ]]; then
      if command -v brew >/dev/null 2>&1; then
        brew install --cask docker
        open -a Docker
      else
        err "macOS 请先安装 Docker Desktop: https://www.docker.com/products/docker-desktop/"
        exit 1
      fi
    fi
    ok "Docker 安装完成。"
  else
    ok "已检测到 Docker: $(docker --version)"
  fi

  # 确保 Docker Daemon 正在运行
  if ! docker info >/dev/null 2>&1; then
    warn "Docker 服务未运行，正在尝试启动..."
    if [[ "$OS_TYPE" == "Linux" ]]; then
      $SUDO systemctl start docker
    elif [[ "$OS_TYPE" == "Darwin" ]]; then
      open -a Docker
    fi
    local waited=0
    until docker info >/dev/null 2>&1; do
      sleep 2
      waited=$((waited + 2))
      if (( waited >= 120 )); then
        err "等待 Docker Daemon 启动超时（120s），请检查 Docker 服务状态。"
        exit 1
      fi
    done
  fi
  ok "Docker Daemon 运行正常。"

  # 检测 Docker Compose v2 插件
  if ! docker compose version >/dev/null 2>&1; then
    warn "未检测到 docker compose v2 插件，正在安装 docker-compose-plugin..."
    install_pkg docker-compose-plugin
  fi
  ok "Docker Compose 就绪: $(docker compose version --short 2>/dev/null || docker compose version)"
}

ensure_node() {
  if command -v node >/dev/null 2>&1 && command -v npm >/dev/null 2>&1; then
    ok "已检测到 Node.js: $(node -v)"
    return
  fi
  warn "未检测到 Node.js，正在自动安装 Node.js 20 LTS..."
  if [[ "$OS_TYPE" == "Linux" ]]; then
    if command -v apt-get >/dev/null 2>&1; then
      curl -fsSL https://deb.nodesource.com/setup_20.x | $SUDO -E bash -
      $SUDO apt-get install -y nodejs
    elif command -v dnf >/dev/null 2>&1 || command -v yum >/dev/null 2>&1; then
      curl -fsSL https://rpm.nodesource.com/setup_20.x | $SUDO -E bash -
      install_pkg nodejs
    else
      err "请手动安装 Node.js 18+ 后重试。"
      exit 1
    fi
  elif [[ "$OS_TYPE" == "Darwin" ]]; then
    install_pkg node
  fi
  ok "Node.js 安装完成: $(node -v)"
}

# ------------------------------------------------------------------------------
# 4A. 完整版部署（Docker Compose）
# ------------------------------------------------------------------------------
deploy_full() {
  if [[ "$OS_TYPE" == "Linux" ]]; then
    local cur_map
    cur_map="$(sysctl -n vm.max_map_count 2>/dev/null || echo 0)"
    if (( cur_map < 262144 )); then
      info "调整内核参数 vm.max_map_count=262144（Elasticsearch 必需）..."
      $SUDO sysctl -w vm.max_map_count=262144 >/dev/null
      if ! grep -q "vm.max_map_count" /etc/sysctl.conf 2>/dev/null; then
        echo "vm.max_map_count=262144" | $SUDO tee -a /etc/sysctl.conf >/dev/null
      fi
    fi
  fi

  cd "$SCRIPT_DIR/docker"
  info "正在通过 Docker Compose 启动完整服务（项目名: ${PROJECT_NAME}，Web 端口: ${WEB_PORT}）..."
  SVR_HTTP_PORT="$WEB_PORT" docker compose -p "$PROJECT_NAME" -f docker-compose.yml up -d

  info "等待 RAG 后端 API 就绪（最多 180 秒）..."
  local waited=0
  until curl -fsS "http://127.0.0.1:9380/api/v1/system/version" >/dev/null 2>&1; do
    sleep 3
    waited=$((waited + 3))
    if (( waited >= 180 )); then
      warn "后端初始化较慢（已等待 180s），请用以下命令查看启动日志："
      echo "  docker compose -p ${PROJECT_NAME} -f docker/docker-compose.yml logs -f"
      break
    fi
  done

  echo ""
  echo "============================================================"
  ok "智流 RAG (JL_RAG) 完整版部署完成！"
  echo "  工作台地址 : http://127.0.0.1:${WEB_PORT}/"
  echo "  API 健康检查: http://127.0.0.1:9380/api/v1/system/version"
  echo "  查看容器状态: docker compose -p ${PROJECT_NAME} -f docker/docker-compose.yml ps"
  echo "  停止服务   : docker compose -p ${PROJECT_NAME} -f docker/docker-compose.yml down"
  echo "============================================================"
}

# ------------------------------------------------------------------------------
# 4B. 纯前端离线演示模式部署（2C 2G 可流畅运行）
# ------------------------------------------------------------------------------
deploy_demo() {
  ensure_node
  cd "$SCRIPT_DIR/web"
  if [[ ! -d node_modules ]]; then
    info "正在安装前端依赖（npm ci / install）..."
    npm install --no-audit --no-fund
  fi

  info "正在构建离线演示模式静态包（vite build --mode demo）..."
  npx vite build --mode demo --outDir dist-demo

  local nginx_conf="$SCRIPT_DIR/web/.nginx-demo.conf"
  cat > "$nginx_conf" <<'EOF'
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
EOF

  docker rm -f jl-rag-demo-web >/dev/null 2>&1 || true
  docker run -d \
    --name jl-rag-demo-web \
    --restart unless-stopped \
    -p "${WEB_PORT}:80" \
    -v "$SCRIPT_DIR/web/dist-demo:/usr/share/nginx/html:ro" \
    -v "$nginx_conf:/etc/nginx/conf.d/default.conf:ro" \
    nginx:1.27-alpine >/dev/null

  echo ""
  echo "============================================================"
  ok "智流 RAG (JL_RAG) 纯前端演示版部署完成！"
  echo "  演示地址 : http://127.0.0.1:${WEB_PORT}/"
  echo "  停止容器 : docker rm -f jl-rag-demo-web"
  echo "============================================================"
}

main() {
  echo "============================================================"
  echo "  智流 RAG (JL_RAG) 一键部署脚本  [mode=${MODE}, port=${WEB_PORT}]"
  echo "============================================================"
  check_hardware
  ensure_basic_tools
  ensure_docker
  if [[ "$MODE" == "demo" ]]; then
    deploy_demo
  else
    deploy_full
  fi
}

main
