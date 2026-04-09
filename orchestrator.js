#!/usr/bin/env node

/**
 * ═════════════════════════════════════════════════════════════════════════════
 * AION Brain - Orchestrator (Node.js + FreeLang v9)
 * ═════════════════════════════════════════════════════════════════════════════
 *
 * 아키텍처:
 * - HTTP 서버: Node.js/Express (포트 5050)
 * - 비즈니스 로직: FreeLang v9 스크립트
 * - 통신: JSON API
 */

const express = require('express');
const path = require('path');
const fs = require('fs');
const { execSync } = require('child_process');

// ─── 초기화 ───────────────────────────────────────────────────────────────────

const PORT = process.env.PORT || 5050;
const FL_RUNTIME = path.join(process.env.HOME, 'freelang-v9-full/dist/cli.js');
const AION_HOME = __dirname;

// ─── 전역 저장소 (메모리) ─────────────────────────────────────────────────────

const state = {
  policies: [],
  events: [],
  timestamp: () => Date.now(),
  generateId: (prefix) => `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`
};

// ─── FreeLang v9 실행 헬퍼 ────────────────────────────────────────────────────

/**
 * FreeLang v9 스크립트 실행
 * @param {string} flFile - .fl 파일 경로
 * @param {object} context - 컨텍스트 변수 (v9에서 $var로 접근)
 * @returns {any} 실행 결과
 */
function executeFL(flFile, context = {}) {
  try {
    // v9 코드 생성 (context 주입)
    const contextCode = Object.entries(context)
      .map(([key, value]) => {
        const jsonValue = JSON.stringify(value);
        return `(let [[$${key} ${jsonValue}]])`;
      })
      .join('\n');

    const tempFile = path.join(AION_HOME, '.temp-exec.fl');
    const mainCode = fs.readFileSync(flFile, 'utf8');

    fs.writeFileSync(tempFile, contextCode + '\n' + mainCode);

    const output = execSync(`node ${FL_RUNTIME} run ${tempFile} 2>&1`, {
      encoding: 'utf8',
      stdio: 'pipe'
    });

    fs.unlinkSync(tempFile);
    return output;
  } catch (err) {
    console.error(`[FL Error] ${err.message}`);
    return null;
  }
}

// ─── Express 앱 ───────────────────────────────────────────────────────────────

const app = express();

app.use(express.json());
app.use((req, res, next) => {
  console.log(`[${new Date().toISOString()}] ${req.method} ${req.path}`);
  next();
});

// ─── GET /health ──────────────────────────────────────────────────────────────

app.get('/health', (req, res) => {
  res.status(200).json({
    status: 'ok',
    port: PORT,
    service: 'AION Brain Orchestrator',
    timestamp: state.timestamp()
  });
});

// ─── GET /api/policies ────────────────────────────────────────────────────────

app.get('/api/policies', (req, res) => {
  res.json({ policies: state.policies });
});

// ─── POST /api/policies ───────────────────────────────────────────────────────

app.post('/api/policies', (req, res) => {
  const { name, condition, action, enabled } = req.body;

  if (!name || !condition || !action) {
    return res.status(400).json({
      error: 'Missing required fields: name, condition, action'
    });
  }

  const policy = {
    id: state.generateId('policy'),
    name,
    condition,
    action,
    enabled: enabled !== false,
    created_at: state.timestamp()
  };

  state.policies.push(policy);
  res.status(201).json({ policy });
});

// ─── GET /api/events ──────────────────────────────────────────────────────────

app.get('/api/events', (req, res) => {
  res.json({
    events: state.events,
    count: state.events.length
  });
});

// ─── POST /api/events ─────────────────────────────────────────────────────────

app.post('/api/events', (req, res) => {
  const { type, source, payload, parent_id } = req.body;

  if (!type || !source) {
    return res.status(400).json({
      error: 'Missing required fields: type, source'
    });
  }

  const event = {
    id: state.generateId('event'),
    type,
    source,
    timestamp: state.timestamp(),
    payload: payload || {},
    parent_id: parent_id || null
  };

  state.events.push(event);
  res.status(201).json({ event });
});

// ─── GET /api/events/:id/causes ───────────────────────────────────────────────

app.get('/api/events/:id/causes', (req, res) => {
  const { id } = req.params;
  const event = state.events.find(e => e.id === id);

  if (!event) {
    return res.status(404).json({
      error: `Event ${id} not found`
    });
  }

  // 인과관계 체인 구성
  const chain = [id];
  let currentParentId = event.parent_id;

  while (currentParentId) {
    const parentEvent = state.events.find(e => e.id === currentParentId);
    if (!parentEvent) break;
    chain.unshift(currentParentId);
    currentParentId = parentEvent.parent_id;
  }

  res.json({
    event_id: id,
    causal_chain: chain,
    depth: chain.length
  });
});

// ─── POST /api/evaluate ───────────────────────────────────────────────────────

app.post('/api/evaluate', (req, res) => {
  const { event_type } = req.body;

  if (!event_type) {
    return res.status(400).json({
      error: 'Missing event_type'
    });
  }

  // 정책 평가 로직
  const results = state.policies.map(policy => {
    const matched = policy.enabled &&
                   (policy.condition === 'always' || policy.condition === event_type);

    return {
      policy_id: policy.id,
      matched,
      action: matched ? policy.action : 'none',
      reason: matched
        ? `Policy '${policy.name}' matched '${event_type}'`
        : `Policy '${policy.name}' did not match '${event_type}'`
    };
  });

  res.json({
    event_type,
    evaluated_count: state.policies.length,
    results
  });
});

// ─── POST /webhook/gogs ───────────────────────────────────────────────────────

app.post('/webhook/gogs', (req, res) => {
  const eventType = req.get('X-Gogs-Event') || 'unknown';
  const body = req.body;

  console.log(`[Webhook] Received ${eventType} event`);

  let event = null;

  switch (eventType) {
    case 'push':
      event = {
        type: 'push',
        source: 'gogs',
        payload: {
          repository: body.repository?.name || 'unknown',
          ref: body.ref || 'unknown',
          commits: body.commits?.length || 0
        }
      };
      break;

    case 'issues':
      const action = body.action || 'unknown';
      event = {
        type: action === 'opened' ? 'issue.open' : `issue.${action}`,
        source: 'gogs',
        payload: {
          issue_number: body.issue?.number || 'unknown',
          action,
          title: body.issue?.title || 'unknown'
        }
      };
      break;

    case 'create':
      event = {
        type: 'create',
        source: 'gogs',
        payload: {
          ref_type: body.ref_type || 'unknown',
          ref: body.ref || 'unknown',
          repository: body.repository?.name || 'unknown'
        }
      };
      break;

    default:
      console.warn(`[Webhook] Unhandled event type: ${eventType}`);
  }

  if (!event) {
    return res.status(200).json({ status: 'ignored', event: eventType });
  }

  // 이벤트 기록
  const recordedEvent = {
    id: state.generateId('event'),
    ...event,
    timestamp: state.timestamp()
  };

  state.events.push(recordedEvent);

  // 정책 평가
  const evalResults = state.policies.filter(p =>
    p.enabled && (p.condition === 'always' || p.condition === event.type)
  );

  console.log(`[Webhook] Event recorded: ${recordedEvent.id}, ${evalResults.length} policies matched`);

  res.status(200).json({
    status: 'received',
    event: eventType,
    event_id: recordedEvent.id,
    policies_matched: evalResults.length
  });
});

// ─── 404 핸들러 ────────────────────────────────────────────────────────────────

app.use((req, res) => {
  res.status(404).json({
    error: 'Not Found',
    path: req.path,
    method: req.method
  });
});

// ─── 에러 핸들러 ──────────────────────────────────────────────────────────────

app.use((err, req, res, next) => {
  console.error('[Error]', err.message);
  res.status(500).json({
    error: 'Internal Server Error',
    message: err.message
  });
});

// ─── 서버 시작 ─────────────────────────────────────────────────────────────────

const server = app.listen(PORT, () => {
  console.log('');
  console.log('═══════════════════════════════════════════════════════════════════════');
  console.log('[AION Brain Orchestrator] Starting...');
  console.log('═══════════════════════════════════════════════════════════════════════');
  console.log('');
  console.log(`HTTP Server: http://localhost:${PORT}`);
  console.log('');
  console.log('Endpoints:');
  console.log(`  GET  /health                 → Health check`);
  console.log(`  GET  /api/policies           → List all policies`);
  console.log(`  POST /api/policies           → Create policy`);
  console.log(`  GET  /api/events             → List all events`);
  console.log(`  POST /api/events             → Create event`);
  console.log(`  GET  /api/events/:id/causes  → Get causal chain`);
  console.log(`  POST /api/evaluate           → Evaluate policies`);
  console.log(`  POST /webhook/gogs           → Gogs Webhook endpoint`);
  console.log('');
  console.log('═══════════════════════════════════════════════════════════════════════');
  console.log('');
});

// Graceful shutdown
process.on('SIGTERM', () => {
  console.log('[AION] Shutting down gracefully...');
  server.close(() => {
    console.log('[AION] Server closed');
    process.exit(0);
  });
});

module.exports = app;
