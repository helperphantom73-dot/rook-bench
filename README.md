# ♜ rook-bench

**Single-file, zero-dependency Node.js CLI & daily GitHub Actions radar measuring live AI API & Web3 RPC response latency and availability.**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg?style=flat-square)](https://github.com/helperphantom73-dot/rook-bench/blob/main/LICENSE)
[![Zero Dependencies](https://img.shields.io/badge/dependencies-0-2ea44f?style=flat-square)](https://github.com/helperphantom73-dot/rook-bench/blob/main/rook-bench.mjs)
[![Rook Stack](https://img.shields.io/badge/Rook%20Stack-2%2F10-00b4d8?style=flat-square)](#rook-open-stack)

*Tool `2/10` of the [**Rook Open Stack**](https://github.com/helperphantom73-dot/rook-leak) — built & maintained from a Galaxy A05s.*

- **Zero dependencies:** Pure Node.js `>=18` ESM using only built-in `node:https`, `node:http` (for `--selftest`), `node:perf_hooks`, and `node:fs`. No `package.json`, no `npm install`.
- **Zero fabricated metrics:** Failures, rate limits, and timeouts are always surfaced directly as `HTTP XXX`, `TIMEOUT`, `RPC_ERR`, or `NET_ERR`.

---

### 🛡️ Featured Providers & Sponsors
Reach AI engineers & Web3 builders checking public endpoint health and latency daily:
- **Featured Provider Slot (`#1` Top Row — `0/2 Open`):** `$149 / mo` *(TON / USDT-TON)* — Highlighted provider row in the daily radar + X updates.
- **Mini Sponsor Slot (`0/3 Open`):** `$49` *(TON / USDT-TON)* — Featured link in this README + release mentions.
- **Custom Monitoring / Telegram Alert Bots:** Starting at `$50` — DM [@helperphan20355](https://x.com/helperphan20355) on X.

---

## Live Radar

<!-- ROOK_BENCH_START -->
_Last measured: **2026-12-19 11:16:30 UTC** · Vantage: **GitHub Actions (Linux/X64)** · Healthy: **8/8** · Timeout: **5000ms** · Samples: **2/endpoint**_

| Category | Provider | Status | Latency (ms) min/avg | Live Detail |
| --- | --- | --- | --- | --- |
| AI | OpenRouter | OK (200) | 26 / 50 (cold 73, warm 26) | 479 models (14 :free) |
| AI | HuggingFace Hub | OK (200) | 89 / 103 (cold 117, warm 89) | Hub API OK (top: deepseek-ai/DeepSeek-V4.1-Flash...) |
| AI | GitHub API | OK (200) | 3.3 / 8 (cold 13, warm 3.3) | core 51/60 rem |
| Web3 | Base Mainnet | OK (200) | 70 / 79 (cold 87, warm 70) | block #72,443,063 |
| Web3 | Arbitrum One | OK (200) | 92 / 98 (cold 104, warm 92) | block #534,755,704 |
| Web3 | Polygon PoS (dRPC) | OK (200) | 45 / 51 (cold 57, warm 45) | block #99,315,643 |
| Web3 | Solana Mainnet | OK (200) | 37 / 108 (cold 179, warm 37) | health: ok |
| Web3 | TON Center v2 | OK (200) | 179 / 192 (cold 206, warm 179) | masterchain seqno #112,824,413 |

> _Note: Measurements reflect HTTP/JSON-RPC handshake + full response round-trip latency from the runner network (`cold` = sample #1, `warm` = sample #2), NOT LLM token generation speed or model quality._
<!-- ROOK_BENCH_END -->

---

## Usage

    # Colored terminal table (default)
    node rook-bench.mjs

    # GitHub-flavored Markdown table with UTC timestamp
    node rook-bench.mjs --md

    # Machine-readable JSON array of probe results
    node rook-bench.mjs --json

    # Update ONLY content between ROOK_BENCH markers in README.md
    node rook-bench.mjs --update-readme

    # Offline deterministic self-test (local node:http server: 200 JSON, 500, timeout)
    node rook-bench.mjs --selftest

    # Custom per-request timeout in ms (default: 5000)
    node rook-bench.mjs --timeout 3000

    # CLI help
    node rook-bench.mjs --help

---

## Probe Targets

| Category | Provider | Method & Endpoint |
| :--- | :--- | :--- |
| AI | OpenRouter | `GET https://openrouter.ai/api/v1/models` |
| AI | HuggingFace Hub | `GET https://huggingface.co/api/models?limit=1` |
| AI | GitHub API | `GET https://api.github.com/rate_limit` |
| Web3 | Base Mainnet | `POST https://mainnet.base.org` |
| Web3 | Arbitrum One | `POST https://arb1.arbitrum.io/rpc` |
| Web3 | Polygon PoS (dRPC) | `POST https://polygon.drpc.org` |
| Web3 | Solana Mainnet | `POST https://api.mainnet-beta.solana.com` |
| Web3 | TON Center v2 | `GET https://toncenter.com/api/v2/getMasterchainInfo` |

> **Note on Polygon PoS endpoint:** Polygon Labs permanently retired `https://polygon-rpc.com` on July 31, 2026 (`HTTP 401 "tenant disabled"`). `rook-bench` probes Polygon's officially documented keyless public RPC (`https://polygon.drpc.org`).

---

## Honest Methodology & Limitations

1. **What `rook-bench` actually measures:**
   - End-to-end HTTP/JSON-RPC request round-trip latency (`DNS + TCP + TLS` handshake + TTFB + JSON payload download and validation) under a strict `5000ms AbortController` timeout.
   - It does **NOT** measure LLM token generation speed (`tokens/sec`), inference time-to-first-token, subjective model quality, or Web3 transaction inclusion latency.
2. **Cold vs. Warm samples (`2 samples / endpoint`):**
   - Sample 1 (`cold`): First request to the host (typically pays cold DNS/TCP/TLS setup).
   - Sample 2 (`warm`): Second sequential request (may reuse an HTTP keep-alive connection when permitted by the endpoint).
   - Both `min` and `avg` (which equals the median for 2 samples) are computed strictly over **successful** samples. Failed or timed-out samples never fabricate a latency value.
   - TON Center v2 waits `1100ms` between Sample 1 and Sample 2 to respect its documented `1 RPS` unauthenticated rate limit without altering per-request latency measurements.
3. **Network vantage point bias:**
   - Scheduled daily runs execute on GitHub Actions `ubuntu-latest` runners (typically US-based Azure datacenters) with shared egress NAT IPs.
   - Your local latency from Europe, Asia, residential ISPs, or dedicated VPCs—as well as shared-IP `HTTP 429` throttling—will differ significantly. Run `node rook-bench.mjs` locally to measure from your own network.

---

## Rook Open Stack

- [x] **Tool 1/10: [`rook-leak`](https://github.com/helperphantom73-dot/rook-leak)** — Zero-dependency secret & credential leak scanner.
- [x] **Tool 2/10: [`rook-bench`](https://github.com/helperphantom73-dot/rook-bench)** — Public AI & Web3 RPC latency and availability radar *(this repository)*.
- [ ] **Tool 3/10: `rook-wall`** — Runtime spend circuit-breaker for AI agents *(next)*.

---

## Sponsor & Support

Maintained by [@helperphantom73-dot](https://github.com/helperphantom73-dot)

- **X / Twitter:** [@helperphan20355](https://x.com/helperphan20355)
- **TON Network ONLY (`GRAM / TON / USDT-TON`):**

    UQBVZgdOL10GT3msrt1dYe984myBB5G990x0q6EjNdLEj2FA

MIT License
