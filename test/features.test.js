'use strict';

/**
 * 新增能力单测：代理订阅解析、失败换代理的优先级/冷却记账、对象存储 SigV4 与上传。
 * 不依赖真实 duck.ai / 真实对象存储：S3 用本地 mock HTTP 服务器承接 PUT。
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

const { parseSubscription } = require('../duck-main/src/proxy/subscriptions');
const { ObjectStorage, signAwsV4 } = require('../duck-main/src/object-storage');
const { UpstreamManager, isRetryableUpstream } = require('../duck-main/src/proxy/manager');
const { collectSse } = require('../duck-main/src/sse');
const {
  legacyKeptIds,
  recordLegacyKeptIds,
  planLegacyImageDedupe,
} = require('../duck-main/src/image-dedupe');
const { weightOf } = require('../duck-main/src/proxy/selection');

/* ------------------------------ 订阅解析 ------------------------------ */

test('订阅解析：明文 / base64 / 杂乱行格式都能拿到 SOCKS 节点', () => {
  const plain = [
    'socks5://user:pass@1.2.3.4:1080#Node A',
    'socks5h://5.6.7.8:1081',
    '9.9.9.9:1082',
    '10.0.0.1:1083:user2:pass2',
    'user3:pass3@11.0.0.1:1084',
    'vmess://eyJhZGQiOiIxLjIuMy40In0=',
  ].join('\n');
  const parsed = parseSubscription(plain);
  const hosts = parsed.proxies.map((p) => `${p.host}:${p.port}`).sort();
  assert.deepEqual(hosts, [
    '1.2.3.4:1080',
    '10.0.0.1:1083',
    '11.0.0.1:1084',
    '5.6.7.8:1081',
    '9.9.9.9:1082',
  ]);
  assert.equal(parsed.proxies.length, 5, 'vmess 等不支持协议应被跳过');
  const first = parsed.proxies.find((p) => p.host === '1.2.3.4');
  assert.equal(first.username, 'user');
  assert.equal(first.password, 'pass');

  const b64 = Buffer.from('socks5://u:p@2.2.2.2:1080#B64\n3.3.3.3:1080').toString('base64');
  const decoded = parseSubscription(b64);
  assert.equal(decoded.proxies.length, 2);
  assert.equal(decoded.proxies[0].host, '2.2.2.2');
});

test('订阅解析：Clash YAML 与 JSON 只取 SOCKS 条目', () => {
  const yaml = [
    'proxies:',
    '  - name: HK-1',
    '    type: socks5',
    '    server: 1.2.3.4',
    '    port: 1080',
    '    username: u',
    '    password: p',
    '  - {name: JP-1, type: socks5, server: 5.6.7.8, port: 1081}',
    '  - name: VM',
    '    type: vmess',
    '    server: 7.8.9.0',
    '    port: 443',
    'proxy-groups: []',
  ].join('\n');
  const clash = parseSubscription(yaml);
  assert.equal(clash.format, 'clash');
  assert.equal(clash.proxies.length, 2);
  assert.equal(clash.proxies[0].label, 'HK-1');
  assert.equal(clash.proxies[1].label, 'JP-1');

  const json = JSON.stringify({
    proxies: [
      { name: 'J1', type: 'socks5', server: '3.3.3.3', port: 1080, username: 'a', password: 'b' },
      { name: 'H', type: 'http', server: '4.4.4.4', port: 8080 },
    ],
  });
  const parsed = parseSubscription(json);
  assert.equal(parsed.format, 'json');
  assert.equal(parsed.proxies.length, 1);
  assert.equal(parsed.proxies[0].host, '3.3.3.3');
});

test('订阅解析：非法项与重复项会被忽略', () => {
  const parsed = parseSubscription(
    ['socks5://1.2.3.4:1080', 'socks5://1.2.3.4:1080', 'socks5://host:99999', 'not a proxy', ''].join('\n'),
  );
  assert.equal(parsed.proxies.length, 1);
  assert.equal(parsed.proxies[0].port, 1080);
});

test('订阅同步：空结果不删除已有节点，并记录错误', async () => {
  const { SubscriptionService } = require('../duck-main/src/proxy/subscriptions');
  const marks = [];
  const repo = {
    subscriptions: {
      get: () => ({ id: 1, name: '空订阅', url: 'http://127.0.0.1/sub', user_agent: null }),
      markSync: (id, patch) => {
        marks.push(patch);
        return { id, ...patch };
      },
    },
    proxies: {
      listBySubscription: () => [{ id: 1 }, { id: 2 }],
      syncSubscriptionProxies: () => {
        throw new Error('空结果不应改写代理池');
      },
    },
  };
  const service = new SubscriptionService({
    repo,
    fetch: async () => new Response('this page is not a proxy list', { status: 200 }),
  });
  const result = await service.sync(1);
  assert.equal(result.ok, false);
  assert.match(result.error, /已保留现有 2 个节点/);
  assert.equal(marks.at(-1).ok, false);
});

test('上游 HTML 挑战页不会被当成 error code 或原样返回', async () => {
  const { DuckAIClient } = require('../duck-main/src/client');
  const client = Object.create(DuckAIClient.prototype);
  const response = {
    status: 400,
    text: async () =>
      '<!DOCTYPE html><html><head><title>Just a moment...</title></head><body><div id="challenge"></div></body></html>',
  };
  await assert.rejects(
    () => client._responseError(response),
    (error) => {
      assert.equal(error.code, 'ERR_HTML_CHALLENGE');
      assert.equal(error.status, 502);
      assert.ok(!String(error.message).includes('<html'), '错误信息不应包含 HTML');
      assert.ok(String(error.message).length < 200);
      return true;
    },
  );
});

test('DataDome 挑战脚本（无 html 标签）同样被清洗', async () => {
  const { DuckAIClient } = require('../duck-main/src/client');
  const client = Object.create(DuckAIClient.prototype);
  const response = {
    status: 200,
    text: async () => "window.__Cpn = window.__Cpn ? window.__Cpn : function () { this.permalink = this.URI('https://x/__cpi.php?s=abc'); this.modal = '#__cpsModal'; }",
  };
  await assert.rejects(
    () => client._responseError(response),
    (error) => {
      assert.equal(error.code, 'ERR_HTML_CHALLENGE');
      assert.ok(!String(error.message).includes('__Cpn'));
      return true;
    },
  );
});

test('图片 SSE：只保留最终图并去重（partial 不写入画廊）', async () => {
  const partial = Buffer.from('partial-preview').toString('base64');
  const final = Buffer.from('final-image').toString('base64');
  const events = [
    { action: 'success', role: 'ui-component', state: 'data', name: 'generate-image', data: { type: 'image-partial', status: 'partial', b64Image: partial } },
    { action: 'success', role: 'ui-component', state: 'data', name: 'generate-image', data: { status: 'success', b64Image: final } },
    { action: 'success', role: 'ui-component', state: 'data', name: 'generate-image', data: { status: 'success', b64Image: final } },
  ];
  const body = `${events.map((item) => `data: ${JSON.stringify(item)}\n\n`).join('')}data: [DONE]\n\n`;
  const result = await collectSse(new Response(body));
  assert.equal(result.images.length, 1, 'partial 与重复 final 不应进入结果');
  assert.equal(result.images[0].b64Image, final);
});

test('旧版画廊重复清理：成对图片只删早期预览，奇数簇与跨窗口图片不处理', () => {
  const rows = [
    { id: 1, file: 'pair-1.jpg', prompt: 'corgi', model: 'gpt-image-2', key_id: 1, created_at: 1000 },
    { id: 2, file: 'pair-2.jpg', prompt: 'corgi', model: 'gpt-image-2', key_id: 1, created_at: 1002 },
    { id: 3, file: 'quad-1.jpg', prompt: 'paris', model: 'gpt-image-2', key_id: 1, created_at: 2000 },
    { id: 4, file: 'quad-2.jpg', prompt: 'paris', model: 'gpt-image-2', key_id: 1, created_at: 2001 },
    { id: 5, file: 'quad-3.jpg', prompt: 'paris', model: 'gpt-image-2', key_id: 1, created_at: 2002 },
    { id: 6, file: 'quad-4.jpg', prompt: 'paris', model: 'gpt-image-2', key_id: 1, created_at: 2003 },
    { id: 7, file: 'odd-1.jpg', prompt: 'lake', model: 'gpt-image-2', key_id: 1, created_at: 3000 },
    { id: 8, file: 'odd-2.jpg', prompt: 'lake', model: 'gpt-image-2', key_id: 1, created_at: 3001 },
    { id: 9, file: 'odd-3.jpg', prompt: 'lake', model: 'gpt-image-2', key_id: 1, created_at: 3002 },
    { id: 10, file: 'far-1.jpg', prompt: 'city', model: 'gpt-image-2', key_id: 1, created_at: 4000 },
    { id: 11, file: 'far-2.jpg', prompt: 'city', model: 'gpt-image-2', key_id: 1, created_at: 9000 },
    { id: 12, file: 'new-1.jpg', prompt: 'fresh', model: 'gpt-image-2', key_id: 1, created_at: 11000 },
    { id: 13, file: 'new-2.jpg', prompt: 'fresh', model: 'gpt-image-2', key_id: 1, created_at: 11001 },
  ];
  const plan = planLegacyImageDedupe(rows, { cutoffAt: 10500 });
  assert.deepEqual(plan.removeRows.map((row) => row.id), [1, 3, 5]);
  assert.deepEqual(plan.keepRows.map((row) => row.id), [2, 4, 6]);
  assert.equal(plan.groups, 2, '成对簇与四张簇各算一组');
  assert.equal(plan.skippedGroups, 1, '三张的奇数簇应跳过');
  assert.equal(plan.candidates, 11, 'cutoff 之后的两张新图不参与清理');
  assert.equal(plan.keepRows.some((row) => row.id >= 12), false);

  const remaining = rows.filter((row) => ![1, 3, 5].includes(row.id));
  const again = planLegacyImageDedupe(remaining, {
    cutoffAt: 10500,
    skipIds: new Set(plan.keepRows.map((row) => row.id)),
  });
  assert.equal(again.removeRows.length, 0, '已确认保留的 final 再次清理时不应被删除');

  const store = new Map();
  const fakeRepo = {
    settings: {
      get: (key) => (store.has(key) ? { key, value: store.get(key) } : null),
      set: (key, value) => store.set(key, value),
    },
  };
  recordLegacyKeptIds(fakeRepo, [2, 4]);
  recordLegacyKeptIds(fakeRepo, [4, 6]);
  assert.deepEqual([...legacyKeptIds(fakeRepo)].sort((a, b) => a - b), [2, 4, 6]);
});

/* --------------------------- 失败换代理判定 --------------------------- */

test('可重试错误判定：418/限流/5xx/网络类换代理，400/401 不换', () => {
  assert.equal(isRetryableUpstream({ status: 418, message: 'challenge' }), true);
  assert.equal(isRetryableUpstream({ code: 'ERR_BN_LIMIT', status: 418 }), true);
  assert.equal(isRetryableUpstream({ code: 'ERR_CHALLENGE' }), true);
  assert.equal(isRetryableUpstream({ status: 429 }), true);
  assert.equal(isRetryableUpstream({ status: 503 }), true);
  assert.equal(isRetryableUpstream({ code: 'ECONNRESET', message: 'socket hang up' }), true);
  assert.equal(isRetryableUpstream({ name: 'SocksError', message: 'socks failed' }), true);

  assert.equal(isRetryableUpstream({ status: 400, message: 'bad request' }), false);
  assert.equal(isRetryableUpstream({ status: 401, message: 'unauthorized' }), false);
  assert.equal(isRetryableUpstream({ status: 403, code: 'ERR_CONTENT_BLOCKED' }), false);
  assert.equal(isRetryableUpstream(null), false);
});

/* --------------------- 优先级 / 冷却 / 权重缩放 --------------------- */

function createConfig(overrides = {}) {
  return {
    socksEnabled: true,
    proxy: {
      strategy: 'weighted',
      priorityPenalty: 20,
      priorityRecover: 5,
      cooldownMs: 1000,
      cooldownMaxMs: 8000,
      ...(overrides.proxy || {}),
    },
    retry: { max: 2, baseMs: 10, maxMs: 50 },
  };
}

function scoreRepo() {
  const scores = [];
  return {
    scores,
    proxies: {
      listRaw: () => [],
      get: () => null,
      setHealth: () => true,
      updateScore: (id, patch) => {
        scores.push({ id, ...patch });
        return true;
      },
    },
  };
}

function stubEntry(id) {
  return {
    id,
    key: String(id),
    enabled: true,
    removed: false,
    broken: null,
    weight: 10,
    priority: 100,
    failCount: 0,
    successCount: 0,
    cooldownUntil: 0,
    inFlight: 0,
    health: { ok: null, latency_ms: null, checked_at: null, error: null },
    stats: { requests: 0, successes: 0, failures: 0, totalLatencyMs: 0, todayBytes: 0, dayKey: null },
  };
}

test('请求失败：降低优先级并进入冷却；成功后恢复优先级并清除冷却', () => {
  const repo = scoreRepo();
  const manager = new UpstreamManager({ config: createConfig(), repo });
  const entry = stubEntry(1);

  manager._onRequestFailure(entry, { code: 'ERR_BN_LIMIT', status: 418, message: 'limit' }, 50);
  assert.equal(entry.priority, 80, '失败一次扣 20 分');
  assert.equal(entry.failCount, 1);
  assert.ok(entry.cooldownUntil > Date.now(), '失败应进入冷却');
  assert.equal(repo.scores.at(-1).priority, 80);
  assert.ok(repo.scores.at(-1).cooldown_until > 0);

  manager._onRequestSuccess(entry, { text: 'ok' }, 20);
  assert.equal(entry.priority, 85, '成功后恢复 5 分');
  assert.equal(entry.failCount, 0);
  assert.equal(entry.cooldownUntil, 0);

  // 连续失败会指数延长冷却，且封顶
  for (let i = 0; i < 10; i += 1) {
    manager._onRequestFailure(entry, { code: 'ERR_BN_LIMIT', status: 418 }, 10);
  }
  assert.equal(entry.priority, 0, '优先级不会低于 0');
  assert.ok(entry.cooldownUntil - Date.now() <= 8000 + 50, '冷却不超过 cooldownMaxMs');
});

test('冷却中的节点被跳过，全部冷却时按最早恢复兜底', () => {
  const manager = new UpstreamManager({ config: createConfig(), repo: scoreRepo() });
  const now = Date.now();
  const cooling = { ...stubEntry(1), cooldownUntil: now + 60_000 };
  const earliest = { ...stubEntry(2), cooldownUntil: now + 10_000 };
  const ready = stubEntry(3);
  manager.entries = new Map([
    ['1', cooling],
    ['2', earliest],
    ['3', ready],
  ]);
  assert.deepEqual(manager._selectableEntries({ allowCooling: false }).map((e) => e.key), ['3']);
  assert.deepEqual(manager._selectableEntries({ allowCooling: true }).map((e) => e.key), ['3']);

  ready.cooldownUntil = now + 30_000;
  assert.deepEqual(
    manager._selectableEntries({ allowCooling: true }).map((e) => e.key),
    ['2'],
    '全部冷却时选最早恢复的节点',
  );
  assert.deepEqual(manager._selectableEntries({ allowCooling: false }), []);
});

test('全部出口冷却时，取最早恢复的节点而不是直接失败', async () => {
  const manager = new UpstreamManager({ config: createConfig(), repo: scoreRepo() });
  const now = Date.now();
  manager.entries = new Map([
    ['1', { ...stubEntry(1), cooldownUntil: now + 60_000 }],
    ['2', { ...stubEntry(2), cooldownUntil: now + 10_000 }],
  ]);
  const entry = await manager._acquireSlot({ timeoutMs: 200 });
  assert.equal(entry.id, 2, '最早恢复的冷却节点被选中');
});

test('单代理单连接：_acquireSlot 原子占位，第二个请求自动换节点', async () => {
  const manager = new UpstreamManager({ config: createConfig(), repo: scoreRepo() });
  const nodes = [stubEntry(1), stubEntry(2)].map((entry) => ({
    ...entry,
    node: { weight: 10, priority: 100 },
  }));
  manager.entries = new Map(nodes.map((entry) => [entry.key, entry]));

  const first = await manager._acquireSlot({ timeoutMs: 50 });
  assert.equal(first.inFlight, 1, '槽位应在 _acquireSlot 内原子占位');
  const second = await manager._acquireSlot({ timeoutMs: 50 });
  assert.notEqual(second.key, first.key, '第二个请求必须走另一个空闲代理');
  assert.equal(second.inFlight, 1);

  await assert.rejects(
    () => manager._acquireSlot({ timeoutMs: 40 }),
    (error) => {
      assert.equal(error.code, 'ERR_POOL_BUSY');
      return true;
    },
  );

  first.inFlight = 0;
  second.inFlight = 0;
});

test('优先级按比例缩放分流权重', () => {
  assert.equal(weightOf({ node: { weight: 10 }, priority: 100 }), 10);
  assert.ok(Math.abs(weightOf({ node: { weight: 10 }, priority: 0 }) - 0.5) < 1e-9);
  const mid = weightOf({ node: { weight: 10 }, priority: 50 });
  assert.ok(mid > 0.5 && mid < 10);
});

/* --------------------------- 对象存储 --------------------------- */

test('SigV4 签名与 AWS 官方示例向量一致', () => {
  const signed = signAwsV4({
    method: 'GET',
    host: 'iam.amazonaws.com',
    canonicalUri: '/',
    canonicalQuery: 'Action=ListUsers&Version=2010-05-08',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=utf-8' },
    payloadHash: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    includePayloadHash: false,
    region: 'us-east-1',
    service: 'iam',
    accessKeyId: 'AKIDEXAMPLE',
    secretAccessKey: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY',
    amzDate: '20150830T123600Z',
  });
  assert.equal(signed.signature, '5d672d79c15b13162d9279b0855cfba6789a8edb4c82c400e06b5924a6f2b5d7');
});

function startMockS3({ failStatus = null } = {}) {
  const requests = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      requests.push({
        method: req.method,
        url: req.url,
        headers: req.headers,
        body: Buffer.concat(chunks),
      });
      if (failStatus) {
        res.writeHead(failStatus, { 'content-type': 'text/plain' });
        res.end('mock failure');
        return;
      }
      res.writeHead(200, { etag: '"mock"' });
      res.end();
    });
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve({
        server,
        requests,
        port: server.address().port,
        close: () =>
          new Promise((done) => {
            server.closeAllConnections?.();
            server.close(done);
          }),
      });
    });
  });
}

function storageRepo(port, recorded) {
  return {
    images: {
      setObjectUrl: (file, url) => recorded.push({ file, url }),
    },
    storage: {
      raw: () => ({
        enabled: 1,
        endpoint: `http://127.0.0.1:${port}`,
        region: 'auto',
        bucket: 'test-bucket',
        access_key_id: 'AKIDTEST',
        secret_access_key: 'SECRETTEST',
        public_base_url: '',
        key_prefix: 'duckai/',
        path_style: 1,
        cache_control: 'public, max-age=60',
        fallback_local: 1,
      }),
    },
  };
}

test('对象存储：上传图片返回公网 URL 并记录 object_url', async () => {
  const s3 = await startMockS3();
  const recorded = [];
  const storage = new ObjectStorage({ repo: storageRepo(s3.port, recorded) });
  try {
    assert.equal(storage.enabled(), true);
    const items = [
      { name: 'gen-1.png', mimeType: 'image/png', buffer: Buffer.from('png-bytes'), url: '/files/gen-1.png' },
    ];
    await storage.uploadImages(items, { model: 'gpt-image-2' });
    const item = items[0];
    assert.ok(item.objectUrl, '应生成对象存储 URL');
    assert.match(item.objectUrl, new RegExp(`^http://127\\.0\\.0\\.1:${s3.port}/test-bucket/duckai/\\d{4}/\\d{2}/\\d{2}/gen-1\\.png$`));
    assert.equal(item.objectKey.includes('duckai/'), true);
    assert.equal(recorded.length, 1);
    assert.equal(recorded[0].url, item.objectUrl);

    assert.equal(s3.requests.length, 1);
    const request = s3.requests[0];
    assert.equal(request.method, 'PUT');
    assert.match(request.headers.authorization, /^AWS4-HMAC-SHA256 Credential=AKIDTEST\/\d{8}\/auto\/s3\/aws4_request/);
    assert.equal(request.headers['content-type'], 'image/png');
    assert.equal(request.headers['cache-control'], 'public, max-age=60');
    assert.equal(request.body.toString(), 'png-bytes');
  } finally {
    await storage.close();
    await s3.close();
  }
});

test('对象存储：上传失败时保留本地地址并记录 objectError', async () => {
  const s3 = await startMockS3({ failStatus: 403 });
  const recorded = [];
  const storage = new ObjectStorage({ repo: storageRepo(s3.port, recorded) });
  try {
    const items = [{ name: 'gen-2.png', mimeType: 'image/png', buffer: Buffer.from('x') }];
    await storage.uploadImages(items);
    assert.equal(items[0].objectUrl, undefined);
    assert.match(items[0].objectError, /403/);
    assert.equal(recorded.length, 0);
  } finally {
    await storage.close();
    await s3.close();
  }
});
