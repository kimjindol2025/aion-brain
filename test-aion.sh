#!/bin/bash

# ═════════════════════════════════════════════════════════════════════════════
# AION Brain - Integration Tests
# ═════════════════════════════════════════════════════════════════════════════

set -e

URL="http://localhost:5050"
PASSED=0
FAILED=0
TOTAL=0

# ─── 테스트 유틸리티 ──────────────────────────────────────────────────────────

test_case() {
  local name=$1
  local expected=$2
  local actual=$3

  TOTAL=$((TOTAL + 1))
  echo ""
  echo "[TEST $TOTAL] $name"

  if echo "$actual" | grep -q "$expected"; then
    echo "✅ PASS"
    PASSED=$((PASSED + 1))
  else
    echo "❌ FAIL"
    echo "Expected: $expected"
    echo "Got: $actual"
    FAILED=$((FAILED + 1))
  fi
}

# ─── 서버 시작 ────────────────────────────────────────────────────────────────

echo ""
echo "═══════════════════════════════════════════════════════════════════════"
echo "AION Brain - Integration Tests"
echo "═══════════════════════════════════════════════════════════════════════"
echo ""

cd ~/aion-brain

# 기존 서버 정리
pkill -f "node orchestrator.js" 2>/dev/null || true
sleep 1

# 서버 시작
echo "Starting Orchestrator..."
node orchestrator.js > /dev/null 2>&1 &
SERVER_PID=$!
sleep 2

if ! ps -p $SERVER_PID > /dev/null; then
  echo "❌ Failed to start Orchestrator"
  exit 1
fi

echo "✓ Orchestrator started (PID: $SERVER_PID)"
echo ""

# ─── 테스트 케이스 ───────────────────────────────────────────────────────────

echo "Running tests..."
echo ""

# 테스트 1: Health Check
RESPONSE=$(curl -s $URL/health)
test_case "1. Health Check" "ok" "$RESPONSE"

# 테스트 2: Get Empty Policies
RESPONSE=$(curl -s $URL/api/policies)
test_case "2. Get Policies (empty)" "policies" "$RESPONSE"

# 테스트 3: Create Policy
RESPONSE=$(curl -s -X POST $URL/api/policies \
  -H "Content-Type: application/json" \
  -d '{"name":"test-push","condition":"push","action":"log"}')
test_case "3. Create Policy" "policy_" "$RESPONSE"

POLICY_ID=$(echo $RESPONSE | grep -o '"id":"[^"]*' | cut -d'"' -f4)
echo "   Policy ID: $POLICY_ID"

# 테스트 4: Get Policies (with data)
RESPONSE=$(curl -s $URL/api/policies)
test_case "4. Get Policies (with data)" "test-push" "$RESPONSE"

# 테스트 5: Create Event
RESPONSE=$(curl -s -X POST $URL/api/events \
  -H "Content-Type: application/json" \
  -d '{"type":"push","source":"gogs"}')
test_case "5. Create Event" "event_" "$RESPONSE"

EVENT_ID=$(echo $RESPONSE | grep -o '"id":"[^"]*' | cut -d'"' -f4)
echo "   Event ID: $EVENT_ID"

# 테스트 6: Get Events
RESPONSE=$(curl -s $URL/api/events)
test_case "6. Get Events" "push" "$RESPONSE"

# 테스트 7: Evaluate Policies
RESPONSE=$(curl -s -X POST $URL/api/evaluate \
  -H "Content-Type: application/json" \
  -d '{"event_type":"push"}')
test_case "7. Evaluate Policies" "matched" "$RESPONSE"

# 테스트 8: Get Event Causes
RESPONSE=$(curl -s $URL/api/events/$EVENT_ID/causes)
test_case "8. Get Event Causes" "causal_chain" "$RESPONSE"

# 테스트 9: Webhook (Gogs Push)
RESPONSE=$(curl -s -X POST $URL/webhook/gogs \
  -H "Content-Type: application/json" \
  -H "X-Gogs-Event: push" \
  -d '{"repository":{"name":"test-repo"},"ref":"refs/heads/main","commits":[{"id":"abc123"}]}')
test_case "9. Webhook Push Event" "received" "$RESPONSE"

# 테스트 10: Event Count After Webhook
RESPONSE=$(curl -s $URL/api/events)
test_case "10. Event Count After Webhook" "count" "$RESPONSE"

# ─── 결과 요약 ────────────────────────────────────────────────────────────────

echo ""
echo "═══════════════════════════════════════════════════════════════════════"
echo "Test Results: $PASSED/$TOTAL passed"
echo "═══════════════════════════════════════════════════════════════════════"
echo ""

# 서버 정리
kill $SERVER_PID 2>/dev/null || true
sleep 1

if [ $FAILED -eq 0 ]; then
  echo "✅ All tests passed!"
  exit 0
else
  echo "❌ $FAILED test(s) failed"
  exit 1
fi
