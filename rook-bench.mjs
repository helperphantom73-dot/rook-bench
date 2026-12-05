#!/usr/bin/env node
/**
 * rook-bench (Tool 2/10 — Rook Open Stack)
 * Single-file, zero-dependency CLI & telemetry probe for public AI APIs and Web3 RPCs.
 * Measures real HTTP/JSON-RPC handshake + response round-trip latency and status.
 * Uses only Node.js built-ins: node:https, node:http (for --selftest), node:perf_hooks, node:fs.
 */

import https from 'node:https';
import http from 'node:http';
import { performance } from 'node:perf_hooks';
import fs from 'node:fs';

const START_MARKER = '<!-- ROOK_BENCH_START -->';
const END_MARKER = '<!-- ROOK_BENCH_END -->';
const DEFAULT_TIMEOUT_MS = 5000;
const SAMPLES_PER_TARGET = 2;
const MAX_BODY_BYTES = 16 * 1024 * 1024; // 16 MiB safety cap
const USER_AGENT = 'rook-bench/1.0 (+https://github.com/helperphantom73-dot/rook-bench)';

/**
 * Built-in unauthenticated public probe targets.
 * Note: Polygon Labs retired polygon-rpc.com on 2026-07-31 (HTTP 401 "tenant disabled"),
 * so Polygon PoS probes Polygon's officially documented keyless public RPC (polygon.drpc.org).
 */
function getPublicTargets() {
  return [
    {
      category: 'AI',
      provider: 'OpenRouter',
      url: 'https://openrouter.ai/api/v1/models',
      method: 'GET',
      sampleDelayMs: 100,
      inspect: inspectOpenRouterModels,
    },
    {
      category: 'AI',
      provider: 'HuggingFace Hub',
      url: 'https://huggingface.co/api/models?limit=1',
      method: 'GET',
      sampleDelayMs: 100,
      inspect: (json) => {
        if (!Array.isArray(json) || json.length === 0 || typeof json[0]?.id !== 'string') {
          return {
            ok: false,
            status: 'BAD_SCHEMA',
            detail: 'unexpected model catalog payload',
            error: 'expected non-empty array with model id',
          };
        }
        return {
          ok: true,
          detail: `Hub API OK (top: ${truncate(json[0].id, 34)})`,
        };
      },
    },
    {
      category: 'AI',
      provider: 'GitHub API',
      url: 'https://api.github.com/rate_limit',
      method: 'GET',
      headers: {
        Accept: 'application/vnd.github+json',
      },
      sampleDelayMs: 100,
      inspect: (json) => {
        const core = json?.resources?.core || json?.rate;
        if (!core || typeof core.remaining !== 'number' || typeof core.limit !== 'number') {
          return {
            ok: false,
            status: 'BAD_SCHEMA',
            detail: 'missing resources.core quota',
            error: 'missing resources.core',
          };
        }
        return {
          ok: true,
          detail: `core ${core.remaining}/${core.limit} rem`,
        };
      },
    },
    {
      category: 'Web3',
      provider: 'Base Mainnet',
      url: 'https://mainnet.base.org',
      method: 'POST',
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_blockNumber', params: [] }),
      sampleDelayMs: 100,
      inspect: inspectEvmBlockNumber,
    },
    {
      category: 'Web3',
      provider: 'Arbitrum One',
      url: 'https://arb1.arbitrum.io/rpc',
      method: 'POST',
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_blockNumber', params: [] }),
      sampleDelayMs: 100,
      inspect: inspectEvmBlockNumber,
    },
    {
      category: 'Web3',
      provider: 'Polygon PoS (dRPC)',
      url: 'https://polygon.drpc.org',
      method: 'POST',
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_blockNumber', params: [] }),
      sampleDelayMs: 100,
      inspect: inspectEvmBlockNumber,
    },
    {
      category: 'Web3',
      provider: 'Solana Mainnet',
      url: 'https://api.mainnet-beta.solana.com',
      method: 'POST',
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getHealth' }),
      sampleDelayMs: 100,
      inspect: (json) => {
        if (json?.error) {
          const msg = json.error.message || `code ${json.error.code ?? 'unknown'}`;
          return { ok: false, status: 'RPC_ERR', detail: truncate(msg, 46), error: msg };
        }
        if (typeof json?.result !== 'string') {
          return {
            ok: false,
            status: 'BAD_SCHEMA',
            detail: 'missing getHealth result',
            error: 'missing getHealth result',
          };
        }
        return { ok: true, detail: `health: ${truncate(json.result, 32)}` };
      },
    },
    {
      category: 'Web3',
      provider: 'TON Center v2',
      url: 'https://toncenter.com/api/v2/getMasterchainInfo',
      method: 'GET',
      // TON Center anonymous requests are limited to 1 RPS; space samples > 1s to avoid self-throttling.
      sampleDelayMs: 1100,
      inspect: (json) => {
        if (json?.ok === false) {
          const msg = String(json.error || 'toncenter error');
          return { ok: false, status: 'RPC_ERR', detail: truncate(msg, 46), error: msg };
        }
        const seqno = json?.result?.last?.seqno;
        if (json?.ok !== true || (typeof seqno !== 'number' && typeof seqno !== 'string')) {
          return {
            ok: false,
            status: 'BAD_SCHEMA',
            detail: 'missing masterchain seqno',
            error: 'missing result.last.seqno',
          };
        }
        return {
          ok: true,
          detail: `masterchain seqno #${Number(seqno).toLocaleString('en-US')}`,
        };
      },
    },
  ];
}

function inspectOpenRouterModels(json) {
  if (!json || !Array.isArray(json.data)) {
    return {
      ok: false,
      status: 'BAD_SCHEMA',
      detail: 'missing models data[]',
      error: 'missing data array',
    };
  }
  const total = json.data.length;
  const freeCount = json.data.filter(
    (model) => typeof model?.id === 'string' && model.id.endsWith(':free')
  ).length;
  return {
    ok: true,
    detail: `${total} models (${freeCount} :free)`,
  };
}

function inspectEvmBlockNumber(json) {
  if (json?.error) {
    const msg = json.error.message || `code ${json.error.code ?? 'unknown'}`;
    return { ok: false, status: 'RPC_ERR', detail: truncate(msg, 46), error: msg };
  }
  if (typeof json?.result !== 'string' || !/^0x[0-9a-fA-F]+$/.test(json.result)) {
    return {
      ok: false,
      status: 'BAD_SCHEMA',
      detail: 'invalid hex block number',
      error: 'invalid eth_blockNumber result',
    };
  }
  const blockNum = Number.parseInt(json.result, 16);
  return {
    ok: true,
    detail: `block #${blockNum.toLocaleString('en-US')}`,
  };
}

function roundMs(ms) {
  return Math.round(ms * 10) / 10;
}

function fmtMs(ms) {
  if (ms === null || ms === undefined) return '—';
  return ms < 10 ? String(roundMs(ms)) : String(Math.round(ms));
}

function truncate(str, maxLen) {
  const clean = String(str ?? '').replace(/[\r\n\t]+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, Math.max(0, maxLen - 3))}...`;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function extractHttpErrorDetail(httpStatus, rawText) {
  try {
    const parsed = JSON.parse(rawText);
    if (typeof parsed?.error === 'string' && parsed.error.trim()) {
      return truncate(parsed.error, 46);
    }
    if (typeof parsed?.error?.message === 'string' && parsed.error.message.trim()) {
      return truncate(parsed.error.message, 46);
    }
    if (typeof parsed?.message === 'string' && parsed.message.trim()) {
      return truncate(parsed.message, 46);
    }
  } catch {
    // Non-JSON error body (e.g., HTML proxy response) — do not dump raw HTML into tables.
  }
  return `HTTP ${httpStatus}`;
}

function probeOnce(target, timeoutMs) {
  return new Promise((resolve) => {
    const parsedUrl = new URL(target.url);
    const transport = parsedUrl.protocol === 'https:' ? https : http;
    const controller = new AbortController();

    let settled = false;
    let timedOut = false;
    const startMs = performance.now();

    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };

    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);

    const headers = {
      'User-Agent': USER_AGENT,
      Accept: 'application/json',
      'Accept-Encoding': 'identity',
      ...(target.body
        ? {
            'Content-Type': 'application/json',
            'Content-Length': String(Buffer.byteLength(target.body)),
          }
        : {}),
      ...(target.headers || {}),
    };

    const req = transport.request(
      parsedUrl,
      {
        method: target.method,
        headers,
        signal: controller.signal,
      },
      (res) => {
        const ttfbMs = roundMs(performance.now() - startMs);
        const chunks = [];
        let totalBytes = 0;
        let responseEnded = false;

        res.on('data', (chunk) => {
          totalBytes += chunk.length;
          if (totalBytes > MAX_BODY_BYTES) {
            controller.abort();
            finish({
              ok: false,
              status: 'PAYLOAD_TOO_LARGE',
              httpStatus: res.statusCode ?? null,
              ttfbMs,
              totalMs: roundMs(performance.now() - startMs),
              detail: `exceeded ${MAX_BODY_BYTES} bytes`,
              error: 'response body exceeded safety cap',
            });
            return;
          }
          chunks.push(chunk);
        });

        res.on('end', () => {
          responseEnded = true;
          const totalMs = roundMs(performance.now() - startMs);
          const httpStatus = res.statusCode ?? 0;
          const rawText = Buffer.concat(chunks).toString('utf8');

          if (httpStatus < 200 || httpStatus >= 300) {
            const errDetail = extractHttpErrorDetail(httpStatus, rawText);
            finish({
              ok: false,
              status: `HTTP ${httpStatus}`,
              httpStatus,
              ttfbMs,
              totalMs,
              detail: errDetail,
              error: errDetail,
            });
            return;
          }

          let json;
          try {
            json = JSON.parse(rawText);
          } catch {
            finish({
              ok: false,
              status: 'BAD_JSON',
              httpStatus,
              ttfbMs,
              totalMs,
              detail: 'invalid JSON payload',
              error: 'JSON.parse failed',
            });
            return;
          }

          const inspected = target.inspect(json);
          finish({
            ok: Boolean(inspected.ok),
            status: inspected.status || (inspected.ok ? `OK (${httpStatus})` : 'RPC_ERR'),
            httpStatus,
            ttfbMs,
            totalMs,
            detail: inspected.detail,
            error: inspected.error || null,
          });
        });

        res.on('error', (err) => {
          const totalMs = roundMs(performance.now() - startMs);
          if (timedOut || err?.name === 'AbortError' || err?.code === 'ABORT_ERR') {
            finish({
              ok: false,
              status: 'TIMEOUT',
              httpStatus: res.statusCode ?? null,
              ttfbMs,
              totalMs,
              detail: `exceeded ${timeoutMs}ms`,
              error: `timeout after ${timeoutMs}ms`,
            });
            return;
          }
          const msg = truncate(err?.code || err?.message || 'stream error', 46);
          finish({
            ok: false,
            status: 'NET_ERR',
            httpStatus: res.statusCode ?? null,
            ttfbMs,
            totalMs,
            detail: msg,
            error: msg,
          });
        });

        res.on('close', () => {
          if (!responseEnded && !settled) {
            const totalMs = roundMs(performance.now() - startMs);
            if (timedOut || controller.signal.aborted) {
              finish({
                ok: false,
                status: 'TIMEOUT',
                httpStatus: res.statusCode ?? null,
                ttfbMs,
                totalMs,
                detail: `exceeded ${timeoutMs}ms`,
                error: `timeout after ${timeoutMs}ms`,
              });
            } else {
              finish({
                ok: false,
                status: 'NET_ERR',
                httpStatus: res.statusCode ?? null,
                ttfbMs,
                totalMs,
                detail: 'connection closed early',
                error: 'connection closed before response end',
              });
            }
          }
        });
      }
    );

    req.on('error', (err) => {
      const totalMs = roundMs(performance.now() - startMs);
      if (timedOut || err?.name === 'AbortError' || err?.code === 'ABORT_ERR') {
        finish({
          ok: false,
          status: 'TIMEOUT',
          httpStatus: null,
          ttfbMs: null,
          totalMs,
          detail: `exceeded ${timeoutMs}ms`,
          error: `timeout after ${timeoutMs}ms`,
        });
        return;
      }
      const msg = truncate(err?.code || err?.message || 'request error', 46);
      finish({
        ok: false,
        status: 'NET_ERR',
        httpStatus: null,
        ttfbMs: null,
        totalMs,
        detail: msg,
        error: msg,
      });
    });

    if (target.body) {
      req.write(target.body);
    }
    req.end();
  });
}

async function probeTarget(target, options) {
  const { timeoutMs, sampleCount = SAMPLES_PER_TARGET } = options;
  const samples = [];

  for (let i = 0; i < sampleCount; i++) {
    if (i > 0) {
      await sleep(target.sampleDelayMs ?? 100);
    }
    const result = await probeOnce(target, timeoutMs);
    samples.push({
      sample: i + 1,
      label: i === 0 ? 'cold' : 'warm',
      ...result,
    });
  }

  return aggregateSamples(target, samples);
}

function aggregateSamples(target, samples) {
  const valid = samples.filter((s) => s.ok);
  const cold = samples[0];
  const warm = samples[1];

  const coldMs = cold?.ok ? cold.totalMs : null;
  const warmMs = warm?.ok ? warm.totalMs : null;

  let ok = false;
  let status = 'UNKNOWN';
  let httpStatus = null;

  if (valid.length === samples.length) {
    ok = true;
    httpStatus = samples[samples.length - 1].httpStatus;
    status = `OK (${httpStatus})`;
  } else if (valid.length > 0) {
    ok = false;
    const firstFail = samples.find((s) => !s.ok);
    httpStatus = firstFail.httpStatus;
    status = `DEGRADED (${valid.length}/${samples.length}; ${firstFail.status})`;
  } else {
    ok = false;
    const uniqueStatuses = [...new Set(samples.map((s) => s.status))];
    httpStatus = samples.find((s) => s.httpStatus !== null)?.httpStatus ?? null;
    status = uniqueStatuses.length === 1 ? uniqueStatuses[0] : uniqueStatuses.join(' / ');
  }

  const validTotals = valid.map((s) => s.totalMs);
  const validTtfbs = valid.map((s) => s.ttfbMs).filter((v) => typeof v === 'number');

  const minMs = validTotals.length > 0 ? Math.min(...validTotals) : null;
  const avgMs =
    validTotals.length > 0
      ? roundMs(validTotals.reduce((sum, v) => sum + v, 0) / validTotals.length)
      : null;
  // For 2 samples (or 1 valid sample), median equals the arithmetic mean.
  const medianMs = avgMs;

  const minTtfbMs = validTtfbs.length > 0 ? Math.min(...validTtfbs) : null;
  const avgTtfbMs =
    validTtfbs.length > 0
      ? roundMs(validTtfbs.reduce((sum, v) => sum + v, 0) / validTtfbs.length)
      : null;

  const detailSource = valid[valid.length - 1] || samples[samples.length - 1];

  return {
    timestampUtc: new Date().toISOString(),
    category: target.category,
    provider: target.provider,
    endpoint: target.url,
    method: target.method,
    status,
    httpStatus,
    ok,
    successCount: valid.length,
    sampleCount: samples.length,
    minMs,
    avgMs,
    medianMs,
    coldMs,
    warmMs,
    minTtfbMs,
    avgTtfbMs,
    detail: detailSource.detail,
    samples,
  };
}

async function runBenchmarks(targets, options) {
  const results = [];
  try {
    // Run targets sequentially to avoid cross-request CPU/socket contention on Sample 1 timing.
    for (const target of targets) {
      results.push(await probeTarget(target, options));
    }
  } finally {
    https.globalAgent.destroy();
    http.globalAgent.destroy();
  }
  return results;
}

function formatLatencyDisplay(row) {
  if (row.minMs === null) {
    return '—';
  }
  if (row.successCount === row.sampleCount && row.coldMs !== null && row.warmMs !== null) {
    return `${fmtMs(row.minMs)} / ${fmtMs(row.avgMs)} (cold ${fmtMs(row.coldMs)}, warm ${fmtMs(row.warmMs)})`;
  }
  const coldText = row.coldMs !== null ? `cold ${fmtMs(row.coldMs)}` : 'cold fail';
  const warmText = row.warmMs !== null ? `warm ${fmtMs(row.warmMs)}` : 'warm fail';
  return `${fmtMs(row.minMs)} (${row.successCount}/${row.sampleCount} ok; ${coldText}, ${warmText})`;
}

function getVantageLabel() {
  if (process.env.GITHUB_ACTIONS === 'true') {
    const runnerOs = process.env.RUNNER_OS || 'Linux';
    const runnerArch = process.env.RUNNER_ARCH || 'X64';
    return `GitHub Actions (${runnerOs}/${runnerArch})`;
  }
  return `Local Runner (Node ${process.version}, ${process.platform}/${process.arch})`;
}

function formatUtcStamp(date = new Date()) {
  return date.toISOString().replace('T', ' ').replace(/\.\d{3}Z$/, ' UTC');
}

function escapeMdCell(value) {
  return String(value ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/\|/g, '\\|')
    .replace(/[\r\n]+/g, ' ')
    .trim();
}

function formatMarkdown(results, timeoutMs) {
  const stamp = formatUtcStamp();
  const vantage = getVantageLabel();
  const healthy = results.filter((r) => r.ok).length;

  const lines = [
    `_Last measured: **${stamp}** · Vantage: **${escapeMdCell(vantage)}** · Healthy: **${healthy}/${results.length}** · Timeout: **${timeoutMs}ms** · Samples: **${SAMPLES_PER_TARGET}/endpoint**_`,
    '',
    '| Category | Provider | Status | Latency (ms) min/avg | Live Detail |',
    '| --- | --- | --- | --- | --- |',
  ];

  for (const row of results) {
    lines.push(
      `| ${escapeMdCell(row.category)} | ${escapeMdCell(row.provider)} | ${escapeMdCell(row.status)} | ${escapeMdCell(formatLatencyDisplay(row))} | ${escapeMdCell(row.detail)} |`
    );
  }

  lines.push('');
  lines.push(
    '> _Note: Measurements reflect HTTP/JSON-RPC handshake + full response round-trip latency from the runner network (`cold` = sample #1, `warm` = sample #2), NOT LLM token generation speed or model quality._'
  );

  return lines.join('\n');
}

function formatJson(results) {
  return JSON.stringify(results, null, 2);
}

function stripAnsi(text) {
  return text.replace(/\x1b\[[0-9;]*m/g, '');
}

function formatTerminalTable(results, timeoutMs) {
  const useColor = process.stdout.isTTY && process.env.NO_COLOR === undefined;
  const c = {
    reset: useColor ? '\x1b[0m' : '',
    bold: useColor ? '\x1b[1m' : '',
    dim: useColor ? '\x1b[2m' : '',
    cyan: useColor ? '\x1b[36m' : '',
    green: useColor ? '\x1b[32m' : '',
    yellow: useColor ? '\x1b[33m' : '',
    red: useColor ? '\x1b[31m' : '',
  };

  const colorStatus = (row) => {
    if (row.ok) return `${c.green}${row.status}${c.reset}`;
    if (row.status.startsWith('DEGRADED') || row.status === 'HTTP 429') {
      return `${c.yellow}${row.status}${c.reset}`;
    }
    return `${c.red}${row.status}${c.reset}`;
  };

  const headers = ['Category', 'Provider', 'Status', 'Latency (ms)', 'Live Detail'];
  const rows = results.map((r) => [
    r.category,
    r.provider,
    colorStatus(r),
    formatLatencyDisplay(r),
    r.detail,
  ]);

  const widths = headers.map((h, idx) =>
    Math.max(h.length, ...rows.map((r) => stripAnsi(r[idx]).length))
  );

  const padCell = (val, width) => {
    const visible = stripAnsi(val).length;
    return val + ' '.repeat(Math.max(0, width - visible));
  };

  const renderRow = (cols) => cols.map((col, idx) => padCell(col, widths[idx])).join(' | ');
  const sep = widths.map((w) => '-'.repeat(w)).join('-+-');

  const healthy = results.filter((r) => r.ok).length;
  const out = [
    `${c.bold}${c.cyan}rook-bench${c.reset} ${c.dim}· Tool 2/10 (Rook Open Stack) · ${formatUtcStamp()} · ${getVantageLabel()}${c.reset}`,
    '',
    `${c.bold}${renderRow(headers)}${c.reset}`,
    `${c.dim}${sep}${c.reset}`,
    ...rows.map((r) => renderRow(r)),
    '',
    `${c.dim}Summary: ${healthy}/${results.length} healthy · Timeout: ${timeoutMs}ms · Latency = min / avg (cold = sample #1, warm = sample #2) HTTP+JSON-RPC round-trip.${c.reset}`,
  ];

  return out.join('\n');
}

function replaceReadmeMarkers(readmeContent, markdownBlock) {
  const startIdx = readmeContent.indexOf(START_MARKER);
  if (startIdx === -1) {
    throw new Error(`Missing marker ${START_MARKER} in README.md`);
  }
  const searchFrom = startIdx + START_MARKER.length;
  const endIdx = readmeContent.indexOf(END_MARKER, searchFrom);
  if (endIdx === -1) {
    throw new Error(`Missing or misplaced marker ${END_MARKER} in README.md`);
  }

  const before = readmeContent.slice(0, searchFrom);
  const after = readmeContent.slice(endIdx);
  return `${before}\n${markdownBlock.trimEnd()}\n${after}`;
}

function resolveReadmePath() {
  if (fs.existsSync('README.md')) {
    return 'README.md';
  }
  const adjacent = new URL('./README.md', import.meta.url);
  if (fs.existsSync(adjacent)) {
    return adjacent;
  }
  throw new Error('README.md not found in current working directory or script directory');
}

function updateReadme(markdownBlock) {
  const readmePath = resolveReadmePath();
  const current = fs.readFileSync(readmePath, 'utf8');
  const next = replaceReadmeMarkers(current, markdownBlock);
  if (next !== current) {
    fs.writeFileSync(readmePath, next, 'utf8');
    return { updated: true, readmePath };
  }
  return { updated: false, readmePath };
}

function assertCondition(condition, message) {
  if (!condition) {
    throw new Error(`Self-test assertion failed: ${message}`);
  }
}

async function runSelfTest({ emitJson }) {
  const pendingTimers = new Set();

  const server = http.createServer((req, res) => {
    if (req.url === '/ok' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          data: [{ id: 'demo/model-a:free' }, { id: 'demo/model-b' }],
        })
      );
      return;
    }

    if (req.url === '/err' && req.method === 'POST') {
      req.resume();
      req.on('end', () => {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'simulated internal error' }));
      });
      return;
    }

    if (req.url === '/slow' && req.method === 'GET') {
      // Intentionally stall longer than the selftest timeout to verify AbortController handling.
      const t = setTimeout(() => {
        pendingTimers.delete(t);
        if (!res.writableEnded) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ late: true }));
        }
      }, 2000);
      pendingTimers.add(t);
      req.on('close', () => {
        clearTimeout(t);
        pendingTimers.delete(t);
      });
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'not found' }));
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });

  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  const selfTestTargets = [
    {
      category: 'Test',
      provider: 'Local 200 JSON',
      url: `${baseUrl}/ok`,
      method: 'GET',
      sampleDelayMs: 10,
      inspect: inspectOpenRouterModels,
    },
    {
      category: 'Test',
      provider: 'Local 500 Error',
      url: `${baseUrl}/err`,
      method: 'POST',
      body: JSON.stringify({ ping: true }),
      sampleDelayMs: 10,
      inspect: () => ({ ok: true, detail: 'unreachable' }),
    },
    {
      category: 'Test',
      provider: 'Local Timeout',
      url: `${baseUrl}/slow`,
      method: 'GET',
      sampleDelayMs: 10,
      inspect: () => ({ ok: true, detail: 'unreachable' }),
    },
  ];

  let results = [];
  try {
    results = await runBenchmarks(selfTestTargets, { timeoutMs: 200 });

    assertCondition(results.length === 3, 'expected 3 selftest results');

    const [okRes, errRes, slowRes] = results;

    assertCondition(okRes.ok === true, '200 JSON target must report ok=true');
    assertCondition(okRes.httpStatus === 200, '200 JSON target must report httpStatus=200');
    assertCondition(okRes.status === 'OK (200)', `unexpected 200 status: ${okRes.status}`);
    assertCondition(okRes.detail === '2 models (1 :free)', `unexpected 200 detail: ${okRes.detail}`);
    assertCondition(typeof okRes.minMs === 'number' && okRes.minMs >= 0, '200 JSON minMs invalid');
    assertCondition(typeof okRes.avgMs === 'number' && okRes.avgMs >= okRes.minMs, '200 JSON avgMs invalid');

    assertCondition(errRes.ok === false, '500 target must report ok=false');
    assertCondition(errRes.httpStatus === 500, '500 target must report httpStatus=500');
    assertCondition(errRes.status === 'HTTP 500', `unexpected 500 status: ${errRes.status}`);
    assertCondition(
      errRes.detail === 'simulated internal error',
      `unexpected 500 detail: ${errRes.detail}`
    );
    assertCondition(errRes.minMs === null, '500 target must not report success latency');

    assertCondition(slowRes.ok === false, 'timeout target must report ok=false');
    assertCondition(slowRes.httpStatus === null, 'timeout target must report httpStatus=null');
    assertCondition(slowRes.status === 'TIMEOUT', `unexpected timeout status: ${slowRes.status}`);
    assertCondition(
      slowRes.samples.every((s) => s.status === 'TIMEOUT'),
      'all samples on slow route must time out'
    );
    assertCondition(slowRes.minMs === null, 'timeout target must not report success latency');

    // Pure in-memory unit checks for Markdown escaping and README marker replacement.
    assertCondition(escapeMdCell('a|b\nc') === 'a\\|b c', 'Markdown pipe/newline escaping failed');

    const sampleReadme = `top\n${START_MARKER}\nstale\n${END_MARKER}\nbottom`;
    const replaced = replaceReadmeMarkers(sampleReadme, '$100 | fresh');
    assertCondition(
      replaced === `top\n${START_MARKER}\n$100 | fresh\n${END_MARKER}\nbottom`,
      'README marker replacement altered surrounding text or mishandled $ tokens'
    );

    let threwOnMissingMarkers = false;
    try {
      replaceReadmeMarkers('plain readme without markers', 'content');
    } catch {
      threwOnMissingMarkers = true;
    }
    assertCondition(threwOnMissingMarkers, 'missing markers must throw explicitly');
  } finally {
    for (const t of pendingTimers) {
      clearTimeout(t);
    }
    pendingTimers.clear();
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  }

  if (emitJson) {
    process.stdout.write(`${formatJson(results)}\n`);
  } else {
    process.stdout.write(
      [
        'rook-bench --selftest (offline deterministic mode)',
        '  [PASS] 200 JSON probe & catalog count check',
        '  [PASS] 500 error propagation & zero-lie latency',
        '  [PASS] AbortController timeout handling',
        '  [PASS] Markdown cell escaping & README marker boundaries',
        'All self-tests passed.',
      ].join('\n') + '\n'
    );
  }
}

function printHelp() {
  const targets = getPublicTargets()
    .map((t) => `  - [${t.category}] ${t.provider}: ${t.method} ${t.url}`)
    .join('\n');

  process.stdout.write(
    [
      'rook-bench — Tool 2/10 of the Rook Open Stack',
      'Measures real HTTP/JSON-RPC handshake + response round-trip latency and availability.',
      '',
      'Usage:',
      '  node rook-bench.mjs [options]',
      '',
      'Options:',
      '  (default)         Colored terminal table of live public probes',
      '  --md              GitHub-flavored Markdown table + UTC timestamp',
      '  --json            Machine-readable JSON array of probe results',
      '  --update-readme   Replace content strictly between ROOK_BENCH markers in README.md',
      '  --selftest        Run offline deterministic tests using a local node:http server',
      '  --timeout <ms>    Per-request timeout in ms (default: 5000, range: 100..60000)',
      '  --help, -h        Show this help text',
      '',
      'Built-in Public Targets (2 samples/endpoint: cold + warm):',
      targets,
      '',
      'Honesty Guarantee:',
      '  Reports TIMEOUT, HTTP XXX, RPC_ERR, and NET_ERR transparently.',
      '  Does NOT measure LLM token generation speed or subjective model quality.',
    ].join('\n') + '\n'
  );
}

function parseArgs(argv) {
  const opts = {
    md: false,
    json: false,
    updateReadme: false,
    selftest: false,
    help: false,
    timeoutMs: DEFAULT_TIMEOUT_MS,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--md') {
      opts.md = true;
    } else if (arg === '--json') {
      opts.json = true;
    } else if (arg === '--update-readme') {
      opts.updateReadme = true;
    } else if (arg === '--selftest') {
      opts.selftest = true;
    } else if (arg === '--help' || arg === '-h') {
      opts.help = true;
    } else if (arg === '--timeout') {
      const next = argv[++i];
      const parsed = Number(next);
      if (!Number.isInteger(parsed) || parsed < 100 || parsed > 60000) {
        throw new Error(`Invalid --timeout value "${next}". Expected integer between 100 and 60000.`);
      }
      opts.timeoutMs = parsed;
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }

  return opts;
}

async function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (err) {
    process.stderr.write(`Error: ${err.message}\nRun "node rook-bench.mjs --help" for usage.\n`);
    process.exitCode = 1;
    return;
  }

  if (opts.help) {
    printHelp();
    return;
  }

  if (opts.selftest) {
    try {
      await runSelfTest({ emitJson: opts.json });
    } catch (err) {
      process.stderr.write(`${err.message}\n`);
      process.exitCode = 1;
    }
    return;
  }

  const targets = getPublicTargets();
  const results = await runBenchmarks(targets, { timeoutMs: opts.timeoutMs });

  if (opts.updateReadme) {
    const md = formatMarkdown(results, opts.timeoutMs);
    const { updated } = updateReadme(md);
    if (opts.json) {
      process.stdout.write(`${formatJson(results)}\n`);
    } else if (opts.md) {
      process.stdout.write(`${md}\n`);
    } else {
      process.stdout.write(
        `${formatTerminalTable(results, opts.timeoutMs)}\n${updated ? 'Updated README.md.' : 'README.md unchanged.'}\n`
      );
    }
    return;
  }

  if (opts.json) {
    process.stdout.write(`${formatJson(results)}\n`);
    return;
  }

  if (opts.md) {
    process.stdout.write(`${formatMarkdown(results, opts.timeoutMs)}\n`);
    return;
  }

  process.stdout.write(`${formatTerminalTable(results, opts.timeoutMs)}\n`);
}

main().catch((err) => {
  process.stderr.write(`Fatal error: ${err?.stack || err}\n`);
  process.exitCode = 1;
});
