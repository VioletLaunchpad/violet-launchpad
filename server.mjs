// Violet site server: static files + a cached read of live Ink markets.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import * as Panel from './panel/panel.mjs';
import { door, panelOn } from './panel/door.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'site');
const PORT = Number(process.env.PORT || 5560);
const GT = 'https://api.geckoterminal.com/api/v2/networks/ink';
const TTL = 60_000;

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml', '.xml': 'application/xml; charset=utf-8', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8',
};

const cache = new Map(); // kind -> { at, body, pending }

// Which chain the site talks to.
//   VIOLET_DEV=1  : a throwaway local chain with the real contracts and test wallets (nothing real moves)
//   chain.json    : a deployed launchpad { chainId, rpc, pad, vault, violet, explorer, name }
//   neither       : pre-launch, the site only shows the composer preview
const HERE = path.dirname(fileURLToPath(import.meta.url));
let dev = null, chainInfo = { mode: 'off' };
if (process.env.VIOLET_DEV === '1') {
  dev = await createRequire(import.meta.url)('./contracts/test/devchain.cjs').devchain();
  chainInfo = { mode: 'dev', name: 'Local test chain', chainId: 31337, rpc: '/rpc', pad: dev.pad, vault: dev.vault, violet: dev.violet, accounts: dev.accounts };
} else if (fs.existsSync(path.join(HERE, 'chain.json'))) {
  chainInfo = { mode: 'live', ...JSON.parse(fs.readFileSync(path.join(HERE, 'chain.json'), 'utf8')) };
}

const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : null; };

// The owner panel reads the same chain the site shows. Before the contracts are deployed it reads Ink itself,
// so a contract address can be checked and posted, and burns sent from any app can be recorded.
const INK_RPC = process.env.INK_RPC || 'https://rpc-gel.inkonchain.com';
let rpcId = 0;
async function httpRpc(url, method, params) {
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 15_000);
  try {
    const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method, params }), signal: ctl.signal });
    const j = await r.json(); if (j.error) throw new Error(j.error.message || 'rpc error'); return j.result;
  } finally { clearTimeout(timer); }
}
const devRpc = async (method, params) => { const j = await dev.rpc({ jsonrpc: '2.0', id: ++rpcId, method, params }); if (j.error) throw new Error(j.error.message); return j.result; };
Panel.useChain(dev ? { mode: 'dev', name: 'the local test chain', chainId: 31337, explorer: '', pad: dev.pad, rpc: devRpc }
  : chainInfo.mode === 'live' ? { mode: 'live', name: chainInfo.name || 'Ink', chainId: chainInfo.chainId || 57073, explorer: chainInfo.explorer || 'https://explorer.inkonchain.com', pad: chainInfo.pad, rpc: (m, a) => httpRpc(chainInfo.rpc, m, a) }
  : { mode: 'off', name: 'Ink', chainId: 57073, explorer: 'https://explorer.inkonchain.com', pad: '', rpc: (m, a) => httpRpc(INK_RPC, m, a) });
const lost = (res) => fs.readFile(path.join(ROOT, '404.html'), (e, nf) => send(res, 404, e ? 'Not found' : nf, e ? TYPES['.txt'] : TYPES['.html']));
// Only on the local test chain: its wallets live in this process, so the sign-in message is signed here.
const devSign = dev ? async (wallet, message) => { const w = Object.values(dev.W).find((x) => x.address.toLowerCase() === String(wallet).toLowerCase()); if (!w) throw Panel.fail('That is not a test wallet.'); return w.signMessage(String(message).slice(0, 600)); } : null;
const panel = door(lost, devSign);
const ipOf = (req) => { const a = req.socket.remoteAddress || ''; return /^(::1|::ffff:127\.|127\.)/.test(a) && req.headers['x-real-ip'] ? String(req.headers['x-real-ip']).slice(0, 60) : a; };

function shape(json) {
  const dexName = new Map();
  for (const inc of json.included || []) {
    if (inc.type === 'dex') dexName.set(inc.id, inc.attributes?.name || inc.id);
  }
  return (json.data || []).map((p) => {
    const a = p.attributes || {};
    const dexId = p.relationships?.dex?.data?.id || '';
    const base = p.relationships?.base_token?.data?.id || '';
    const [sym, quote] = String(a.name || '').split(' / ');
    return {
      pool: a.address || '',
      token: base.replace(/^ink_/, ''),
      symbol: (sym || '').trim(),
      quote: (quote || '').replace(/\s[\d.]+%$/, '').trim(),
      price: num(a.base_token_price_usd),
      fdv: num(a.fdv_usd),
      liquidity: num(a.reserve_in_usd),
      volume24: num(a.volume_usd?.h24),
      change24: num(a.price_change_percentage?.h24),
      buys24: num(a.transactions?.h24?.buys),
      sells24: num(a.transactions?.h24?.sells),
      created: a.pool_created_at || null,
      dex: dexName.get(dexId) || dexId.replace(/[-_]ink$/, '').replace(/[-_]/g, ' '),
    };
  }).filter((p) => p.symbol);
}

async function load(kind) {
  const hit = cache.get(kind);
  if (hit && Date.now() - hit.at < TTL) return hit.body;
  if (hit?.pending) return hit.pending;
  const pending = (async () => {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 12_000);
    try {
      const r = await fetch(`${GT}/${kind}?include=dex`, {
        headers: { accept: 'application/json' }, signal: ctl.signal,
      });
      if (!r.ok) throw new Error(`upstream ${r.status}`);
      const body = { ok: true, at: Date.now(), source: 'GeckoTerminal', pools: shape(await r.json()) };
      cache.set(kind, { at: Date.now(), body });
      return body;
    } catch (err) {
      // Serve the last good copy if there is one, marked stale.
      if (hit?.body) { cache.set(kind, { at: hit.at, body: hit.body }); return { ...hit.body, stale: true }; }
      cache.delete(kind);
      return { ok: false, error: String(err.message || err), pools: [] };
    } finally { clearTimeout(timer); }
  })();
  cache.set(kind, { at: hit?.at || 0, body: hit?.body, pending });
  return pending;
}

function send(res, code, body, type, extra = {}) {
  res.writeHead(code, {
    'content-type': type, 'x-content-type-options': 'nosniff',
    'referrer-policy': 'strict-origin-when-cross-origin', ...extra,
  });
  res.end(body);
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    if (dev && req.method === 'POST' && url.pathname === '/rpc') {
      let raw = '';
      for await (const part of req) { raw += part; if (raw.length > 400_000) return send(res, 413, 'Too large', TYPES['.txt']); }
      let j; try { j = JSON.parse(raw); } catch { return send(res, 400, 'Bad JSON', TYPES['.txt']); }
      const out = Array.isArray(j) ? await Promise.all(j.map(dev.rpc)) : await dev.rpc(j);
      return send(res, 200, JSON.stringify(out), TYPES['.json'], { 'cache-control': 'no-store' });
    }
    if (await panel(req, res, url.pathname, ipOf(req))) return;
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed', TYPES['.txt']);

    if (url.pathname === '/api/token') return send(res, 200, JSON.stringify(Panel.publicView()), TYPES['.json'], { 'cache-control': 'no-store' });

    if (url.pathname === '/api/chain') return send(res, 200, JSON.stringify(chainInfo), TYPES['.json'], { 'cache-control': 'no-store' });

    if (url.pathname === '/healthz') return send(res, 200, 'ok', TYPES['.txt']);

    if (url.pathname === '/api/ink/pools') {
      const kind = url.searchParams.get('kind') === 'new' ? 'new_pools' : 'trending_pools';
      const body = await load(kind);
      return send(res, body.ok ? 200 : 502, JSON.stringify(body), TYPES['.json'], { 'cache-control': 'public, max-age=30' });
    }

    let rel = decodeURIComponent(url.pathname);
    if (rel.endsWith('/')) rel += 'index.html';
    if (!path.extname(rel)) rel += '.html';
    const file = path.normalize(path.join(ROOT, rel));
    if (!file.startsWith(ROOT + path.sep)) return send(res, 403, 'Forbidden', TYPES['.txt']);

    fs.readFile(file, (err, buf) => {
      if (err) {
        return fs.readFile(path.join(ROOT, '404.html'), (e2, nf) =>
          send(res, 404, e2 ? 'Not found' : nf, e2 ? TYPES['.txt'] : TYPES['.html']));
      }
      const ext = path.extname(file).toLowerCase();
      const asset = rel.startsWith('/assets/');
      send(res, 200, req.method === 'HEAD' ? '' : buf, TYPES[ext] || 'application/octet-stream', {
        'cache-control': asset ? 'public, max-age=86400' : 'no-cache',
      });
    });
  } catch (err) {
    send(res, 500, 'Server error', TYPES['.txt']);
  }
});

server.listen(PORT, process.env.HOST || undefined, () => console.log(`violet site on http://127.0.0.1:${PORT} (chain: ${chainInfo.mode}, owner panel: ${panelOn ? 'on' : 'off'})`));
