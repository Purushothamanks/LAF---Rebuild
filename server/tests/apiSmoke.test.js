const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const http = require('http');

const { generateUserToken } = require('../security/encryption');
const sandboxRoutes = require('../routes/sandbox');
const memoryGraphRoutes = require('../routes/memoryGraph');
const proactiveRoutes = require('../routes/proactive');
const visionRoutes = require('../routes/vision');
const agencyRoutes = require('../routes/agency');

function requestJson(baseUrl, path, { method = 'GET', token = '', body = null } = {}) {
  return new Promise((resolve, reject) => {
    const url = new URL(path, baseUrl);
    const payload = body ? JSON.stringify(body) : null;
    const req = http.request(
      url,
      {
        method,
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {})
        }
      },
      (res) => {
        let data = '';
        res.on('data', (chunk) => { data += chunk; });
        res.on('end', () => {
          try {
            resolve({ status: res.statusCode, json: JSON.parse(data || '{}') });
          } catch {
            resolve({ status: res.statusCode, raw: data });
          }
        });
      }
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

test('HTTP API Smoke Test: auth guards + sandbox + graph + proactive + vision + agency routes', async () => {
  const app = express();
  app.use(express.json({ limit: '5mb' }));
  app.use('/api/sandbox', sandboxRoutes);
  app.use('/api/memory/graph', memoryGraphRoutes);
  app.use('/api/proactive', proactiveRoutes);
  app.use('/api/vision', visionRoutes);
  app.use('/api/agency', agencyRoutes);

  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  try {
    const { port } = server.address();
    const baseUrl = `http://127.0.0.1:${port}`;
    const testUser = `smoketest_${Date.now()}`;
    const token = generateUserToken(testUser);

    // 1. Unauthenticated must return 401
    const unauth = await requestJson(baseUrl, '/api/sandbox/capabilities');
    assert.equal(unauth.status, 401);

    // 2. Sandbox capabilities + run
    const caps = await requestJson(baseUrl, '/api/sandbox/capabilities', { token });
    assert.equal(caps.status, 200);
    assert.equal(caps.json.success, true);

    const runRes = await requestJson(baseUrl, '/api/sandbox/run', {
      method: 'POST',
      token,
      body: { language: 'javascript', code: 'console.log("HTTP_SBX_OK");' }
    });
    assert.equal(runRes.status, 200);
    assert.equal(runRes.json.result.exitCode, 0);
    assert.match(runRes.json.result.stdout, /HTTP_SBX_OK/);

    // 3. Knowledge Graph CRUD
    const addNode = await requestJson(baseUrl, '/api/memory/graph/node', {
      method: 'POST',
      token,
      body: { kind: 'decision', label: 'API Smoke Check', summary: 'Verified graph endpoint' }
    });
    assert.equal(addNode.status, 200);
    assert.ok(addNode.json.nodes.some((n) => n.label === 'API Smoke Check'));

    const wipeGraph = await requestJson(baseUrl, '/api/memory/graph', { method: 'DELETE', token });
    assert.equal(wipeGraph.status, 200);

    // 4. Proactive insights
    const insights = await requestJson(baseUrl, '/api/proactive/insights', { token });
    assert.equal(insights.status, 200);
    assert.ok(Array.isArray(insights.json.insights));

    // 5. Vision frame validation
    const visionBad = await requestJson(baseUrl, '/api/vision/analyze-frame', {
      method: 'POST',
      token,
      body: {}
    });
    assert.equal(visionBad.status, 200);
    assert.equal(visionBad.json.status, 'error');

    // 6. Agency catalog + non-admin 403 guard + admin Tier 1/Tier 3 queue
    const denied = await requestJson(baseUrl, '/api/agency/catalog', { token });
    assert.equal(denied.status, 403, 'Non-admin user must be blocked from Workspace Agency');

    const adminToken = generateUserToken('purushothaman');
    const catalog = await requestJson(baseUrl, '/api/agency/catalog', { token: adminToken });
    assert.equal(catalog.status, 200);
    assert.ok(catalog.json.catalog.health_check);

    const t3 = await requestJson(baseUrl, '/api/agency/propose', {
      method: 'POST',
      token: adminToken,
      body: { actionType: 'git_commit', params: { message: 'Smoke test pending action' } }
    });
    assert.equal(t3.status, 200);
    assert.equal(t3.json.action.status, 'pending');

    await requestJson(baseUrl, `/api/agency/reject/${t3.json.action.id}`, { method: 'POST', token: adminToken });
  } finally {
    server.close();
  }
});
