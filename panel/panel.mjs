/*
 * The Violet Launchpad owner panel: post the coin's contract address on the site, buy back and burn, make a dev buy,
 * and burn coins the owner wallet holds.
 *
 * The server never holds a key. It prepares each transaction, the owner's own wallet signs and sends it in the browser,
 * and afterwards the server reads the receipt from the chain, so only what really happened is recorded and shown.
 *
 * Sign-in: the wallet signs a one-time message, which is free and sends nothing. OWNER_WALLET (one address, or several
 * with commas) locks the panel to those wallets. Without it, the first wallet that signs in becomes the only owner
 * and is saved in owner.json.
 */
import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto'; import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
const HERE = path.dirname(fileURLToPath(import.meta.url)), require = createRequire(import.meta.url);
const { ethers } = require('../site/vendor/ethers.umd.min.js');                      // the same copy the site ships: nothing to install
const ABI = JSON.parse(fs.readFileSync(path.join(HERE, '..', 'site', 'abi.json'), 'utf8'));

export const DEAD = '0x000000000000000000000000000000000000dEaD', WETH_INK = '0x4200000000000000000000000000000000000006';
const BPS = 10000n, SLIPPAGE = 500n, MAX_USD = Number(process.env.PANEL_MAX_USD) > 0 ? Number(process.env.PANEL_MAX_USD) : 500;
const PAD = new ethers.Interface(ABI.Violet);
const ERC20 = new ethers.Interface(['function balanceOf(address) view returns (uint256)', 'function transfer(address to, uint256 amount) returns (bool)', 'function symbol() view returns (string)', 'function name() view returns (string)', 'function decimals() view returns (uint8)', 'function totalSupply() view returns (uint256)']);
const TRANSFER = ethers.id('Transfer(address,address,uint256)'), coder = ethers.AbiCoder.defaultAbiCoder();
const isAddr = (a) => /^0x[0-9a-fA-F]{40}$/.test(String(a ?? '')), lc = (a) => String(a ?? '').toLowerCase(), sum = (a) => ethers.getAddress(lc(a)), short = (a) => a.slice(0, 6) + '…' + a.slice(-4);
const topicIs = (topic, addr) => lc(topic) === '0x' + lc(addr).slice(2).padStart(64, '0'), hex = (n) => '0x' + BigInt(n).toString(16);
/** An error whose text is meant for the person using the panel. Anything else is answered with a plain "try again". */
export const fail = (message, status = 400) => Object.assign(new Error(message), { status, say: true });

// ---------------------------------------------------------------- the chain the panel reads (set once by the server)
// { mode: 'off' | 'live' | 'dev', name, chainId, explorer, pad, rpc(method, params) }
let C = { mode: 'off', name: 'Ink', chainId: 57073, explorer: 'https://explorer.inkonchain.com', pad: '', rpc: async () => { throw new Error('no chain'); } };
export const useChain = (c) => { C = { ...C, ...c }; };
const busy = () => fail(`${C.name} did not answer. Try again in a minute.`, 502);
const call = (to, data, extra = {}) => C.rpc('eth_call', [{ to, data, ...extra }, 'latest']);

// ---------------------------------------------------------------- files (DATA_DIR/panel, readable by this user only)
const DIR = path.join(process.env.DATA_DIR || path.join(HERE, '..', 'data'), 'panel');
const read = (f, d) => { try { return JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8')); } catch { return d; } };
const write = (f, v) => { fs.mkdirSync(DIR, { recursive: true, mode: 0o700 }); const p = path.join(DIR, f), tmp = `${p}.${process.pid}.tmp`; fs.writeFileSync(tmp, JSON.stringify(v, null, 1), { mode: 0o600 }); fs.renameSync(tmp, p); };

// ---------------------------------------------------------------- sign in with the owner wallet
export function ownerWallets() {
  const env = String(process.env.OWNER_WALLET || '').split(',').map((x) => x.trim().toLowerCase()).filter(isAddr);
  if (env.length) return env;
  const o = read('owner.json', null); if (o && isAddr(o.wallet)) return [lc(o.wallet)];
  // claimed, but the record cannot be read: stay closed, or the next visitor could claim the panel again
  if (fs.existsSync(path.join(DIR, 'owner.json'))) throw fail('The owner record cannot be read. The panel stays closed until it is repaired on the server.', 503);
  return [];
}
export const claimOpen = () => ownerWallets().length === 0;
const nonces = new Map(), SESSION_MS = 12 * 3600000, NONCE_MS = 5 * 60000;
const tokHash = (t) => crypto.createHash('sha256').update(String(t ?? '')).digest('hex');
const sessions = new Map(Object.entries(read('sessions.json', {})).filter(([, v]) => v && v.exp > Date.now()));
const saveSessions = () => write('sessions.json', Object.fromEntries(sessions));
export function authNonce(wallet) {
  if (!isAddr(wallet)) throw fail('Connect a wallet first.');
  const open = claimOpen();
  if (!open && !ownerWallets().includes(lc(wallet))) throw fail(`This wallet (${sum(wallet)}) is not the owner of this panel. Switch to the owner wallet in your wallet app and connect again.`, 403);
  for (const [k, v] of nonces) if (v.exp < Date.now()) nonces.delete(k);
  if (nonces.size > 500) nonces.clear();
  const nonce = crypto.randomBytes(16).toString('hex');
  const message = `Violet Launchpad owner panel\n\n${open ? 'Claim this panel: this wallet becomes its only owner.\n' : ''}Sign in as ${sum(wallet)}.\nThis signature is free and sends nothing.\n\nNonce: ${nonce}\nIssued: ${new Date().toISOString()}`;
  nonces.set(nonce, { wallet: lc(wallet), message, exp: Date.now() + NONCE_MS });
  return { nonce, message, claim: open };
}
export function authVerify(wallet, nonce, signature) {
  const n = nonces.get(String(nonce ?? '')); nonces.delete(String(nonce ?? ''));          // one try per nonce, whatever the outcome
  if (!n || n.exp < Date.now() || n.wallet !== lc(wallet)) throw fail('The sign-in request expired. Try again.', 401);
  let who = ''; try { who = lc(ethers.verifyMessage(n.message, String(signature ?? ''))); } catch { /* not a signature */ }
  if (who !== n.wallet) throw fail('That signature does not match the wallet.', 401);
  if (claimOpen()) { write('owner.json', { wallet: who, claimedAt: new Date().toISOString() }); log('ok', `Panel claimed by ${sum(who)}`); }
  if (!ownerWallets().includes(who)) throw fail('This wallet is not the owner of this panel.', 403);
  for (const [k, v] of sessions) if (v.exp < Date.now()) sessions.delete(k);
  if (sessions.size > 20) sessions.delete(sessions.keys().next().value);
  const token = 's.' + crypto.randomBytes(32).toString('hex');
  sessions.set(tokHash(token), { wallet: who, exp: Date.now() + SESSION_MS }); saveSessions();
  log('info', `Owner signed in: ${sum(who)}`);
  return { token, wallet: sum(who), expires: new Date(Date.now() + SESSION_MS).toISOString() };
}
export const sessionOk = (token) => { const v = sessions.get(tokHash(token)); return !!v && v.exp > Date.now() && ownerWallets().includes(v.wallet); };
export const sessionWallet = (token) => sessions.get(tokHash(token))?.wallet || '';
export const signOut = (token) => { if (sessions.delete(tokHash(token))) saveSessions(); return { ok: true }; };

// ---------------------------------------------------------------- log and history
let logs = read('log.json', []);
function log(level, text) { logs = [{ t: new Date().toISOString(), level, text }, ...logs].slice(0, 120); write('log.json', logs); console.log(`[panel] ${level} ${text}`); }
const history = () => read('history.json', []);
const doneFor = (ca) => (ca ? history().filter((h) => lc(h.ca) === lc(ca) && BigInt(h.raw || 0) > 0n) : []);

// ---------------------------------------------------------------- dollars to ETH
// Dollars per ETH: the price of wrapped ETH in Ink's own pools, as GeckoTerminal reads it.
let priced = { at: 0, v: 0 };
export async function ethUsd() {
  if (priced.v && Date.now() - priced.at < 60000) return priced.v;
  let p = 0;
  try {
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 10000);
    const r = await fetch(`https://api.geckoterminal.com/api/v2/simple/networks/ink/token_price/${WETH_INK}`, { headers: { accept: 'application/json' }, signal: ctl.signal }).finally(() => clearTimeout(timer));
    p = Number((await r.json())?.data?.attributes?.token_prices?.[WETH_INK]);
  } catch { /* handled below */ }
  if (!(p > 50 && p < 100000)) { if (priced.v && Date.now() - priced.at < 15 * 60000) return priced.v; throw fail('The ETH price on Ink could not be read, so nothing was prepared. Try again in a minute.', 502); }
  priced = { at: Date.now(), v: p }; return p;
}
/** "10", "$10", "10.50" or "10,50" as a number of dollars. */
export function usdIn(v) {
  const s = String(v ?? '').trim().replace(/^\$\s*/, '').replace(',', '.'), n = /^\d{1,7}(\.\d{1,6})?$/.test(s) ? Number(s) : NaN;
  if (!(n > 0)) throw fail('Enter an amount in dollars, for example 10.');
  if (n > MAX_USD) throw fail(`At most $${MAX_USD} each time.`);
  return n;
}
/** Dollars at a price in dollars per ETH, as wei. */
export const usdToWei = (usd, price) => { if (!(usd > 0) || !(price > 0)) throw fail('That amount cannot be turned into ETH.'); return ethers.parseEther((usd / price).toFixed(18)); };

// ---------------------------------------------------------------- the coin
const text = (r, max) => { let s = ''; try { s = coder.decode(['string'], r)[0]; } catch { /* not text */ } return [...s.normalize('NFKC').replace(/[\p{C}\p{Zl}\p{Zp}]/gu, '')].slice(0, max).join('').trim(); };
export const tokenConfig = () => { const t = read('token.json', {}); return isAddr(t.ca) ? t : { ca: '' }; };
/** True when the Violet launchpad contract launched this coin, so the panel can buy it there. */
async function onPad(token) {
  if (!isAddr(C.pad)) return false;
  const r = await call(C.pad, PAD.encodeFunctionData('coins', [token]));
  return lc(PAD.decodeFunctionResult('coins', r)[0]) !== ethers.ZeroAddress;
}
/** Saves the contract address the site shows. It must be a token contract on the chain; an empty address removes it. */
export async function saveToken(body) {
  const c = String(body?.ca ?? '').trim();
  if (c === '') { write('token.json', { ca: '' }); log('info', 'Contract address removed from the site'); return { config: tokenConfig(), warn: null }; }
  if (!isAddr(c)) throw fail('That is not a contract address. It starts with 0x and has 42 characters.');
  const ca = sum(c);
  const code = await C.rpc('eth_getCode', [ca, 'latest']).catch(() => { throw busy(); });
  if (!code || code === '0x') throw fail(`There is no contract at this address on ${C.name}, so it was not posted. Check the address and the network.`);
  const ask = (f) => call(ca, ERC20.encodeFunctionData(f)).catch(() => '0x'), [sy, nm, de, su] = await Promise.all(['symbol', 'name', 'decimals', 'totalSupply'].map(ask));
  const symbol = text(sy, 16).replace(/^\$+/, ''), supply = /^0x[0-9a-f]{64}$/i.test(su) ? BigInt(su) : 0n;
  if (!symbol || !supply) throw fail(`The contract at this address does not answer as a token on ${C.name} (no symbol or no supply), so it was not posted.`);
  const decimals = /^0x[0-9a-f]{64}$/i.test(de) && BigInt(de) <= 36n ? Number(BigInt(de)) : 18;
  const pad = await onPad(ca).catch(() => false);
  const out = { ca, symbol, name: text(nm, 40), decimals, supply: supply.toString(), onPad: pad, postedAt: new Date().toISOString() };
  write('token.json', out); log('info', `Contract address posted: ${ca} (${symbol})`);
  const warn = pad ? null : isAddr(C.pad) ? 'This coin was not launched through the Violet contracts, so the panel cannot buy it. Burns and buys you send from another app can still be recorded by their transaction hash.'
    : 'The Violet launch contracts are not on Ink yet, so the panel cannot buy this coin. Burns and buys you send from another app can still be recorded by their transaction hash.';
  return { config: out, venue: pad ? 'Violet Launchpad pool' : null, warn };
}

// ---------------------------------------------------------------- buy back and burn, and dev buy
/** Runs a transaction on the latest block without sending it and returns what it would return. */
async function dryRun(from, tx, value) {
  try { return { ok: true, ret: await call(tx.to, tx.data, { from, value: hex(value), ...(C.mode === 'dev' ? { dry: true } : {}) }) }; }
  catch (e) { return { ok: false, error: String(e?.message || e).replace(/^execution reverted:?\s*/i, '').slice(0, 160) }; }
}
const WHY = [[/insufficient funds|insufficient balance|exceeds balance/i, 'this wallet does not hold enough ETH for that amount plus gas'], [/price moved/i, 'the price moved'], [/unknown coin/i, 'the launchpad does not know this coin'], [/unknown account/i, 'this wallet has no ETH on this chain']];
const plain = (m) => (WHY.find(([re]) => re.test(m)) || [0, m || 'the chain refused it'])[1];
/**
 * A buy sized in dollars and paid in ETH, for the owner's wallet to sign.
 * kind 'buyback': the coins go to 0x…dEaD in the same transaction. kind 'devbuy': the coins go to the owner wallet.
 */
export async function ownerBuyQuote(kindRaw, usdRaw, wallet) {
  const kind = kindRaw === 'devbuy' ? 'devbuy' : 'buyback', cfg = tokenConfig();
  if (!cfg.ca) throw fail('Post the contract address first.');
  if (!isAddr(wallet)) throw fail('Connect the owner wallet first.');
  if (!isAddr(C.pad)) throw fail('The Violet launch contracts are not on Ink yet, so there is nowhere for the panel to buy. A buy sent from another app can be recorded by its transaction hash.');
  if (!(await onPad(cfg.ca).catch(() => { throw busy(); }))) throw fail('The posted coin was not launched through the Violet contracts, so the panel cannot buy it. A buy sent from another app can be recorded by its transaction hash.');
  const usd = usdIn(usdRaw), from = sum(wallet), price = await ethUsd(), value = usdToWei(usd, price);
  const build = (min) => ({ to: sum(C.pad), data: kind === 'buyback' ? PAD.encodeFunctionData('buyFor', [cfg.ca, DEAD, min]) : PAD.encodeFunctionData('buy', [cfg.ca, min]) });
  const sim = await dryRun(from, build(0n), value);
  if (!sim.ok) throw fail(`The buy would fail right now: ${plain(sim.error)}. Nothing was prepared.`);
  const out = /^0x[0-9a-f]{64}$/i.test(sim.ret) ? BigInt(sim.ret) : 0n;
  if (!out) throw fail('In the dry run no coins came out, so nothing was prepared.');
  const min = out * (BPS - SLIPPAGE) / BPS;
  let fee = null, tax = null; try { const q = PAD.decodeFunctionResult('quote', await call(C.pad, PAD.encodeFunctionData('quote', [cfg.ca, value, true]))); fee = ethers.formatEther(q[0]); tax = ethers.formatEther(q[1]); } catch { /* shown as unknown */ }
  let gas = null; try { gas = hex(BigInt(await C.rpc('eth_estimateGas', [{ from, ...build(min), value: hex(value) }])) * 13n / 10n + 30000n); } catch { /* the wallet estimates */ }
  return {
    kind, usd, ethUsd: price, eth: ethers.formatEther(value), tokens: ethers.formatUnits(out, cfg.decimals), minTokens: ethers.formatUnits(min, cfg.decimals), symbol: cfg.symbol,
    percent: BigInt(cfg.supply || 0) > 0n ? Number(out * 1000000n / BigInt(cfg.supply)) / 10000 : null, to: kind === 'buyback' ? DEAD : from, venue: 'Violet Launchpad pool',
    slippagePct: Number(SLIPPAGE) / 100, feeEth: fee, taxEth: tax, goodForSeconds: 120, tx: { ...build(min), value: hex(value), ...(gas ? { gas } : {}) },
  };
}

// ---------------------------------------------------------------- dev burn
/** A plain transfer of the wallet's coins to 0x…dEaD: all of them, or the amount given. For the owner's wallet to sign. */
export async function ownerDevBurnTx(wallet, amountRaw) {
  const cfg = tokenConfig(); if (!cfg.ca) throw fail('Post the contract address first.');
  if (!isAddr(wallet)) throw fail('Connect the owner wallet first.');
  const from = sum(wallet), bal = BigInt(await call(cfg.ca, ERC20.encodeFunctionData('balanceOf', [from])).catch(() => { throw busy(); }));
  if (!bal) throw fail(`This wallet holds 0 ${cfg.symbol}. Coins from a locked creator buy stay in the launchpad until the lock ends; unlock them on the coin page first. If the coins sit in another wallet, the burn has to be sent from that one.`);
  const a = String(amountRaw ?? '').trim().replace(/,/g, ''); let n = bal;
  if (a !== '' && a.toLowerCase() !== 'all') {
    if (!/^\d{1,30}(\.\d{1,36})?$/.test(a)) throw fail('Enter how many coins to burn, for example 1000000, or leave it empty to burn all.');
    try { n = ethers.parseUnits(a, cfg.decimals); } catch { throw fail(`That amount has more decimals than ${cfg.symbol} has.`); }
    if (n <= 0n) throw fail('Enter an amount above zero.');
    if (n > bal) throw fail(`This wallet holds ${ethers.formatUnits(bal, cfg.decimals)} ${cfg.symbol}, which is less than that.`);
  }
  const tx = { to: cfg.ca, data: ERC20.encodeFunctionData('transfer', [DEAD, n]) }, sim = await dryRun(from, tx, 0n);
  if (!sim.ok) throw fail(`In the dry run this transfer failed: ${plain(sim.error)}. Nothing was prepared.`);
  return { symbol: cfg.symbol, amount: ethers.formatUnits(n, cfg.decimals), balance: ethers.formatUnits(bal, cfg.decimals), all: n === bal, percent: BigInt(cfg.supply || 0) > 0n ? Number(n * 1000000n / BigInt(cfg.supply)) / 10000 : null, tx: { ...tx, value: '0x0' } };
}

// ---------------------------------------------------------------- record what happened
/**
 * After the wallet sent something: read the receipt and record what the chain shows, never what the page claims.
 * Coins that reached 0x…dEaD are a burn (a buyback when ETH was paid in the same transaction, a dev burn otherwise).
 * Coins that reached the owner wallet in a transaction it sent are a dev buy.
 */
export async function ownerRecord(hashRaw) {
  const cfg = tokenConfig(); if (!cfg.ca) throw fail('The contract address is not posted yet.');
  const hash = lc(String(hashRaw ?? '').trim()); if (!/^0x[0-9a-f]{64}$/.test(hash)) throw fail('That is not a transaction hash.');
  const have = history().find((h) => h.tx === hash); if (have) return have;
  let rc = null; for (let i = 0; i < 4 && !rc; i++) { rc = await C.rpc('eth_getTransactionReceipt', [hash]).catch(() => { throw busy(); }); if (!rc && i < 3) await new Promise((r) => setTimeout(r, Number(process.env.PANEL_WAIT_MS || 2000))); }
  if (!rc) throw fail('The transaction is not in a block yet. Try again in a few seconds.', 409);
  if (rc.status !== '0x1') throw fail('That transaction failed on the chain. Nothing happened.');
  const [tx, blk] = await Promise.all([C.rpc('eth_getTransactionByHash', [hash]), C.rpc('eth_getBlockByNumber', [rc.blockNumber, false]).catch(() => null)]).catch(() => { throw busy(); });
  if (!tx || !ownerWallets().includes(lc(tx.from))) throw fail('That transaction was not sent by the owner wallet, so it is not counted.', 403);
  let dead = 0n, mine = 0n;
  for (const g of rc.logs || []) if (lc(g.address) === lc(cfg.ca) && g.topics?.[0] === TRANSFER && g.topics.length === 3) { if (topicIs(g.topics[2], DEAD)) dead += BigInt(g.data); else if (topicIs(g.topics[2], tx.from) && !topicIs(g.topics[1], tx.from)) mine += BigInt(g.data); }
  const paid = BigInt(tx.value || 0), kind = dead > 0n ? (paid > 0n ? 'buyback' : 'devburn') : mine > 0n ? 'devbuy' : '', raw = dead > 0n ? dead : mine;
  if (!kind) throw fail(`No ${cfg.symbol} went to 0x…dEaD or to the owner wallet in that transaction, so there is nothing to record.`);
  const price = paid > 0n ? await ethUsd().catch(() => 0) : 0, spent = ethers.formatEther(paid);
  const e = { id: crypto.randomBytes(5).toString('hex'), t: blk?.timestamp ? new Date(Number(blk.timestamp) * 1000).toISOString() : new Date().toISOString(), ca: cfg.ca, kind, wallet: lc(tx.from), amount: ethers.formatUnits(raw, cfg.decimals), raw: raw.toString(), tx: hash, ...(kind !== 'devburn' ? { spentEth: spent, usd: price ? Number((Number(spent) * price).toFixed(2)) : null } : {}) };
  const h = history(); if (h.some((x) => x.tx === hash)) return h.find((x) => x.tx === hash); h.unshift(e); write('history.json', h.slice(0, 1000));
  log('ok', `${kind === 'buyback' ? 'Bought and burned' : kind === 'devburn' ? 'Dev burn:' : 'Dev buy:'} ${e.amount} ${cfg.symbol} (${hash})`);
  return e;
}

// ---------------------------------------------------------------- views
function totalsFor(cfg) {
  const done = doneFor(cfg.ca), of = (k) => done.filter((h) => h.kind === k), add = (l) => l.reduce((a, h) => a + BigInt(h.raw), 0n), eth = (l) => ethers.formatEther(l.reduce((a, h) => a + ethers.parseEther(h.spentEth || '0'), 0n));
  const supply = BigInt(cfg.supply || 0), pct = (n) => (supply > 0n ? Number(n * 1000000n / supply) / 10000 : null), d = cfg.decimals ?? 18;
  const burned = add(of('buyback')) + add(of('devburn')), bought = add(of('devbuy'));
  return { burned: ethers.formatUnits(burned, d), burnedPct: pct(burned), buybacks: of('buyback').length, buybackEth: eth(of('buyback')), devBurns: of('devburn').length, devBuys: of('devbuy').length, devBought: ethers.formatUnits(bought, d), devBoughtPct: pct(bought), devBuyEth: eth(of('devbuy')) };
}
/** For everyone: the posted address and the recorded actions. Nothing about the owner, the sessions or the panel itself. */
export function publicView() {
  const cfg = tokenConfig(); if (!cfg.ca) return { live: false };
  return { live: true, ca: cfg.ca, symbol: cfg.symbol, name: cfg.name, chain: C.name, explorer: C.explorer, onPad: !!cfg.onPad, totals: totalsFor(cfg), actions: doneFor(cfg.ca).slice(0, 30).map((h) => ({ time: h.t, kind: h.kind, amount: h.amount, eth: h.spentEth ?? null, tx: h.tx })) };
}
/** For the signed-in owner: settings, totals, history and the activity log. */
export async function status(me) {
  const cfg = tokenConfig(), on = !!cfg.ca;
  const [price, pad, bal, eth] = await Promise.all([ethUsd().catch(() => null), on ? onPad(cfg.ca).catch(() => null) : null,
    on && isAddr(me) ? call(cfg.ca, ERC20.encodeFunctionData('balanceOf', [me])).then((b) => ethers.formatUnits(BigInt(b), cfg.decimals), () => null) : null,
    isAddr(me) ? C.rpc('eth_getBalance', [me, 'latest']).then((b) => ethers.formatEther(BigInt(b)), () => null) : null]);
  return { config: cfg, chain: { mode: C.mode, name: C.name, chainId: C.chainId, explorer: C.explorer, pad: isAddr(C.pad) ? sum(C.pad) : null }, canBuy: !!pad, balance: bal, ethBalance: eth, maxUsd: MAX_USD, owner: ownerWallets()[0] || null, ethUsd: price, totals: on ? totalsFor(cfg) : null, history: doneFor(cfg.ca).slice(0, 50), logs: logs.slice(0, 40) };
}
export { short };
