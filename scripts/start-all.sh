#!/bin/bash

# ═════════════════════════════════════════════════════════════════════════════
# AION Brain - Start All Components
# ═════════════════════════════════════════════════════════════════════════════

set -e

AION_HOME="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
LOG_DIR="$AION_HOME/logs"

mkdir -p "$LOG_DIR"

# 로깅
log_info() {
  local msg="[AION $(date '+%Y-%m-%d %H:%M:%S')] $1"
  echo "$msg" | tee -a "$LOG_DIR/startup.log"
}

log_error() {
  local msg="[ERROR $(date '+%Y-%m-%d %H:%M:%S')] $1"
  echo "$msg" | tee -a "$LOG_DIR/startup.log"
}

# 기존 프로세스 정리
cleanup() {
  log_info "Cleaning up existing processes..."
  pkill -f "node orchestrator.js" 2>/dev/null || true
  sleep 1
}

# 포트 확인
check_port() {
  local port=$1
  local name=$2
  if lsof -i:$port > /dev/null 2>&1; then
    log_error "Port $port is already in use (expected by $name)"
    return 1
  fi
  return 0
}

# 메인 함수
main() {
  log_info "========================================"
  log_info "AION Brain - Starting All Components"
  log_info "========================================"

  cleanup

  # 포트 확인
  log_info "Checking ports..."
  check_port 5050 "Orchestrator" || exit 1

  # Node.js 확인
  if ! command -v node &> /dev/null; then
    log_error "Node.js not found"
    exit 1
  fi

  log_info "Starting Orchestrator on port 5050..."
  cd "$AION_HOME"
  node orchestrator.js >> "$LOG_DIR/orchestrator.log" 2>&1 &
  ORCHESTRATOR_PID=$!

  log_info "Orchestrator PID: $ORCHESTRATOR_PID"

  sleep 2

  # health check
  if curl -s http://localhost:5050/health > /dev/null 2>&1; then
    log_info "✓ Orchestrator is running"
  else
    log_error "✗ Orchestrator failed to start"
    exit 1
  fi

  log_info "========================================"
  log_info "AION Brain - All components started"
  log_info "========================================"
  log_info ""
  log_info "Orchestrator: http://localhost:5050"
  log_info "Logs: $LOG_DIR"
  log_info ""

  # Ctrl+C 처리
  trap "log_info 'Shutting down...'; kill $ORCHESTRATOR_PID 2>/dev/null || true; exit 0" INT TERM

  # 서버 모니터링
  while kill -0 $ORCHESTRATOR_PID 2>/dev/null; do
    sleep 1
  done

  log_info "All components stopped"
}

# 실행
main "$@"
