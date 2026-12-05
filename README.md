# rook-bench

**Tool 2/10 of the [Rook Open Stack](https://github.com/helperphantom73-dot)** — a single-file, zero-dependency CLI & automated daily GitHub Actions radar that measures real public availability and HTTP/JSON-RPC response latency across keyless AI API catalogs and Web3 RPC endpoints.

- **Zero dependencies:** Pure Node.js `>=18` ESM using only built-in `node:https`, `node:http` (for `--selftest`), `node:perf_hooks`, and `node:fs`. No `package.json`, no `npm install`.
- **Zero fabricated metrics:** Failures, rate limits, and timeouts are always surfaced directly as `HTTP XXX`, `TIMEOUT`, `RPC_ERR`, or `NET_ERR`.

---

## Live Radar

<!-- ROOK_BENCH_START -->
_Last measured: **2026-12-05 19:03:07 UTC** · Vantage: **GitHub Actions (Linux/X64)** · Healthy: **8/8** · Timeout: **5000ms** · Samples: **2/endpoint**_

| Category | Provider | Status | Latency (ms) min/avg | Live Detail |
| --- | --- | --- | --- | --- |
| AI | OpenRouter | OK (200) | 21 / 43 (cold 64, warm 21) | 469 models (12 :free) |
| AI | HuggingFace Hub | OK (200) | 84 / 97 (cold 110, warm 84) | Hub API OK (top: Qwen/Qwen4-35B-A3B) |
| AI | GitHub API | OK (200) | 4.3 / 11 (cold 17, warm 4.3) | core 56/60 rem |
| Web3 | Base Mainnet | OK (200) | 70 / 78 (cold 87, warm 70) | block #66,535,047 |
| Web3 | Arbitrum One | OK (200) | 87 / 88 (cold 87, warm 89) | block #530,537,924 |
| Web3 | Polygon PoS (dRPC) | OK (200) | 44 / 53 (cold 61, warm 44) | block #98,527,929 |
| Web3 | Solana Mainnet | OK (200) | 40 / 130 (cold 221, warm 40) | health: ok |
| Web3 | TON Center v2 | OK (200) | 183 / 353 (cold 523, warm 183) | masterchain seqno #109,905,789 |

> _Note: Measurements reflect HTTP/JSON-RPC handshake + full response round-trip latency from the runner network (`cold` = sample #1, `warm` = sample #2), NOT LLM token generation speed or model quality._
<!-- ROOK_BENCH_END -->

---

## Usage

```bash
# Colored terminal table (default)
node rook-bench.mjs

# GitHub-flavored Markdown table with UTC timestamp
node rook-bench.mjs --md

# Machine-readable JSON array of probe results
node rook-bench.mjs --json

# Update ONLY content between ROOK_BENCH markers in README.md
node rook-bench.mjs --update-readme

# Offline deterministic self-test (local node:http server: 200 JSON, 500 error, timeout)
node rook-bench.mjs --selftest

# Custom per-request timeout in ms (default: 5000)
node rook-bench.mjs --timeout 3000

# CLI help
node rook-bench.mjs --help
```

---

## Probe Targets

| Category | Provider | Method & Endpoint | Verification Payload |
| --- | --- | --- | --- |
| AI | OpenRouter | `GET https://openrouter.ai/api/v1/models` | Live model count & `:free` model count |
| AI | HuggingFace Hub | `GET https://huggingface.co/api/models?limit=1` | Non-empty Hub catalog array check |
| AI | GitHub API | `GET https://api.github.com/rate_limit` | Unauthenticated `core` quota inspection |
| Web3 | Base Mainnet | `POST https://mainnet.base.org` | JSON-RPC `eth_blockNumber` hex decode |
| Web3 | Arbitrum One | `POST https://arb1.arbitrum.io/rpc` | JSON-RPC `eth_blockNumber` hex decode |
| Web3 | Polygon PoS (dRPC) | `POST https://polygon.drpc.org` | JSON-RPC `eth_blockNumber` hex decode |
| Web3 | Solana Mainnet | `POST https://api.mainnet-beta.solana.com` | JSON-RPC `getHealth` status check |
| Web3 | TON Center v2 | `GET https://toncenter.com/api/v2/getMasterchainInfo` | Latest `result.last.seqno` verification |

> **Note on Polygon PoS endpoint:** Polygon Labs permanently retired `https://polygon-rpc.com` on July 31, 2026 (`HTTP 401 "tenant disabled"`). `rook-bench` probes Polygon's officially documented keyless public RPC (`https://polygon.drpc.org`).

---

## Honest Methodology & Limitations

1. **What `rook-bench` actually measures:**
   - End-to-end HTTP/JSON-RPC request round-trip latency (DNS + TCP + TLS handshake + TTFB + JSON payload download and validation) under a strict `5000ms` `AbortController` timeout.
   - **It does NOT measure** LLM token generation speed (`tokens/sec`), inference time-to-first-token, subjective model quality, or Web3 transaction inclusion latency.
2. **Cold vs. Warm samples (`2 samples / endpoint`):**
   - **Sample 1 (`cold`):** First request to the host (typically pays cold DNS/TCP/TLS setup).
   - **Sample 2 (`warm`):** Second sequential request (may reuse an HTTP keep-alive connection when permitted by the endpoint).
   - Both `min` and `avg` (which equals the median for 2 samples) are computed strictly over **successful** samples. Failed or timed-out samples never fabricate a latency value.
   - TON Center v2 waits `1100ms` between Sample 1 and Sample 2 to respect its documented `1 RPS` unauthenticated rate limit without altering per-request latency measurements.
3. **Network vantage point bias:**
   - Scheduled daily runs execute on GitHub Actions `ubuntu-latest` runners (typically US-based Azure datacenters) with shared egress NAT IPs.
   - Your local latency from Europe, Asia, residential ISPs, or dedicated VPCs—as well as shared-IP `HTTP 429` throttling—will differ significantly. Run `node rook-bench.mjs` locally to measure from your own network.

---

## Rook Open Stack

- **Tool 1/10:** [`rook-leak`](https://github.com/helperphantom73-dot/rook-leak) — Zero-dependency secret & credential leak scanner.
- **Tool 2/10:** **`rook-bench`** — Public AI & Web3 RPC latency and availability radar *(this repository)*.

---

## Sponsor & Support

Maintained by **[@helperphantom73-dot](https://github.com/helperphantom73-dot)**

- **X / Twitter:** [https://x.com/helperphan20355](https://x.com/helperphan20355)
- **TON Wallet:** `UQBVZgdOL10GT3msrt1dYe984myBB5G990x0q6EjNdLEj2FA`
