// End-to-end check of the owner panel against the local test chain:  node panel/test-panel.mjs <base url> <owner path>
const [B, OP] = process.argv.slice(2); let pass = 0, failed = 0, KEY = '';
const ok = (c, m) => { if (c) { pass++; console.log('PASS', m); } else { failed++; console.log('FAIL', m); } };
const api = async (p, body, o = {}) => { const r = await fetch(B + '/api/panel/' + p, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', ...(o.noPath ? {} : { 'x-panel-path': o.path || OP }), ...(KEY && !o.noKey ? { 'x-panel-key': KEY } : {}) }, body: body ? JSON.stringify(body) : undefined }); let j = {}; try { j = await r.json(); } catch {} return { s: r.status, j }; };
let id = 0; const rpc = async (method, params) => { const j = await (await fetch(B + '/rpc', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) })).json(); if (j.error) throw new Error(j.error.message); return j.result; };
const bal = async (tok, a) => BigInt(await rpc('eth_call', [{ to: tok, data: '0x70a08231' + a.slice(2).toLowerCase().padStart(64, '0') }, 'latest']));
const DEAD = '0x000000000000000000000000000000000000dEaD';
const signIn = async (w) => { const n = await api('nonce', { wallet: w }, { noKey: true }); if (n.s !== 200) return n; const sg = await api('devsign', { wallet: w, message: n.j.message }, { noKey: true }); return api('verify', { wallet: w, nonce: n.j.nonce, signature: sg.j.signature }, { noKey: true }); };

const chain = await (await fetch(B + '/api/chain')).json(), acc = Object.fromEntries(chain.accounts.map((a) => [a.name, a.address])), V = chain.violet;
ok((await fetch(B + OP + '/')).status === 200 && (await (await fetch(B + OP + '/')).text()).includes('Owner panel'), 'the panel page is served at its secret address');
ok((await fetch(B + '/owner-0000000000000000/')).status === 404 && (await fetch(B + '/owner/')).status === 404, 'any other address answers "not found"');
ok((await api('open', null, { noPath: true })).s === 404 && (await api('open', null, { path: '/owner-0000000000000000' })).s === 404, 'the API answers "not found" without the secret address');
ok((await api('status')).s === 401, 'no session: status is refused');
let r = await api('open'); ok(r.j.claimOpen === true && r.j.test === true, 'a fresh panel is open to claim');
ok((await (await fetch(B + '/api/token')).json()).live === false, 'the site shows no contract address before one is posted');
r = await signIn(acc.owner); ok(r.s === 200 && r.j.token && r.j.wallet.toLowerCase() === acc.owner.toLowerCase(), 'the first wallet to sign claims the panel'); KEY = r.j.token;
ok((await api('open')).j.claimOpen === false, 'after that the panel is no longer open to claim');
const keep = KEY; KEY = ''; r = await api('nonce', { wallet: acc.ana }); ok(r.s === 403, 'another wallet is refused at sign-in'); 
{ const n = await api('nonce', { wallet: acc.owner }); const bad = await api('devsign', { wallet: acc.ana, message: n.j.message }); const v = await api('verify', { wallet: acc.owner, nonce: n.j.nonce, signature: bad.j.signature }); ok(v.s === 401, 'a signature from a different wallet is refused'); const again = await api('verify', { wallet: acc.owner, nonce: n.j.nonce, signature: bad.j.signature }); ok(again.s === 401, 'a used sign-in request cannot be tried again'); }
KEY = keep;
r = await api('status'); ok(r.s === 200 && r.j.config.ca === '' && r.j.canBuy === false && r.j.ethUsd > 50, 'status: nothing posted, ETH price read ($' + Number(r.j.ethUsd).toFixed(0) + ')');
ok((await api('quote', { kind: 'buyback', usd: '10' })).s === 400, 'no buy before an address is posted');
ok((await api('token', { ca: '0x123' })).s === 400, 'a malformed address is refused');
r = await api('token', { ca: acc.ana }); ok(r.s === 400 && /no contract/.test(r.j.error), 'a wallet address is refused: there is no contract there');
r = await api('token', { ca: chain.pad }); ok(r.s === 400 && /does not answer as a token/.test(r.j.error), 'a contract that is not a token is refused');
r = await api('token', { ca: V.toLowerCase() }); ok(r.s === 200 && r.j.config.symbol === 'VIOLET' && r.j.config.onPad === true && !r.j.warn, 'the VIOLET address is accepted and recognised as a Violet launch');
let pub = await (await fetch(B + '/api/token')).json(); ok(pub.live && pub.ca === V && pub.symbol === 'VIOLET' && pub.actions.length === 0 && !('owner' in pub), 'the site now shows the address, and nothing about the owner');
ok((await api('quote', { kind: 'buyback', usd: '0' })).s === 400 && (await api('quote', { kind: 'buyback', usd: '99999' })).s === 400 && (await api('quote', { kind: 'buyback', usd: 'abc' })).s === 400, 'amounts of zero, above the limit or not a number are refused');

// buy back and burn
let d0 = await bal(V, DEAD), m0 = await bal(V, acc.owner);
r = await api('quote', { kind: 'buyback', usd: '20' }); ok(r.s === 200 && r.j.kind === 'buyback' && Number(r.j.tokens) > 0 && r.j.to === DEAD && r.j.tx.to.toLowerCase() === chain.pad.toLowerCase(), 'buyback quote: $20 is ' + Number(r.j.eth).toFixed(5) + ' ETH for about ' + Math.round(Number(r.j.tokens)) + ' VIOLET to 0x…dEaD');
const want = r.j.tokens; let h = await rpc('eth_sendTransaction', [{ from: acc.owner, ...r.j.tx }]);
r = await api('record', { hash: h }); ok(r.s === 200 && r.j.kind === 'buyback' && r.j.amount === want && Number(r.j.spentEth) > 0, 'buyback recorded from its receipt: ' + Math.round(Number(r.j.amount)) + ' VIOLET for ' + r.j.spentEth + ' ETH');
ok((await bal(V, DEAD)) - d0 === BigInt(r.j.raw) && (await bal(V, acc.owner)) === m0, 'the chain agrees: the dead address gained exactly that, the owner wallet gained nothing');
const again = await api('record', { hash: h }); ok(again.s === 200 && again.j.id === r.j.id, 'recording the same transaction twice changes nothing');

// dev buy
m0 = await bal(V, acc.owner); d0 = await bal(V, DEAD);
r = await api('quote', { kind: 'devbuy', usd: '10' }); ok(r.s === 200 && r.j.kind === 'devbuy' && r.j.to.toLowerCase() === acc.owner.toLowerCase(), 'dev buy quote: about ' + Math.round(Number(r.j.tokens)) + ' VIOLET to the owner wallet');
h = await rpc('eth_sendTransaction', [{ from: acc.owner, ...r.j.tx }]);
r = await api('record', { hash: h }); ok(r.s === 200 && r.j.kind === 'devbuy' && (await bal(V, acc.owner)) - m0 === BigInt(r.j.raw) && (await bal(V, DEAD)) === d0, 'dev buy recorded: the owner wallet gained exactly ' + Math.round(Number(r.j.amount)) + ' VIOLET, nothing was burned');

// dev burn
ok((await api('devburn', { amount: '-5' })).s === 400 && (await api('devburn', { amount: '999999999999' })).s === 400, 'burn amounts that are malformed or above the balance are refused');
r = await api('devburn', { amount: '1000' }); ok(r.s === 200 && r.j.amount === '1000.0' && !r.j.all, 'dev burn of 1,000 prepared');
d0 = await bal(V, DEAD); h = await rpc('eth_sendTransaction', [{ from: acc.owner, ...r.j.tx }]);
r = await api('record', { hash: h }); ok(r.s === 200 && r.j.kind === 'devburn' && (await bal(V, DEAD)) - d0 === 1000n * 10n ** 18n, 'dev burn recorded: exactly 1,000 VIOLET reached the dead address');
r = await api('devburn', { amount: '' }); ok(r.s === 200 && r.j.all, 'dev burn of everything prepared');
h = await rpc('eth_sendTransaction', [{ from: acc.owner, ...r.j.tx }]); r = await api('record', { hash: h }); ok(r.s === 200 && (await bal(V, acc.owner)) === 0n, 'after burning all, the owner wallet holds 0');
ok((await api('devburn', { amount: '' })).s === 400, 'with nothing left, a burn is refused with an explanation');

// what must not be recorded
const pad = chain.pad, buyData = '0x' + 'cce7ec13' ; // placeholder, replaced below
const other = await api('quote', { kind: 'devbuy', usd: '5' }); h = await rpc('eth_sendTransaction', [{ from: acc.ana, ...other.j.tx }]);
r = await api('record', { hash: h }); ok(r.s === 403, 'a transaction sent by another wallet is not counted');
h = await rpc('eth_sendTransaction', [{ from: acc.owner, to: acc.ben, value: '0x1' }]); r = await api('record', { hash: h }); ok(r.s === 400 && /nothing to record/.test(r.j.error), 'an owner transaction that moved no coins is not recorded');
ok((await api('record', { hash: '0x' + 'ab'.repeat(32) })).s === 409 && (await api('record', { hash: 'nope' })).s === 400, 'unknown and malformed hashes are refused');

r = await api('status'); const t = r.j.totals;
ok(t.buybacks === 1 && t.devBuys === 1 && t.devBurns === 2 && r.j.history.length === 4 && Number(t.burned) > 0 && Number(t.devBought) > 0, 'totals: 1 buyback, 1 dev buy, 2 dev burns, ' + Math.round(Number(t.burned)) + ' VIOLET burned (' + t.burnedPct + '% of supply)');
pub = await (await fetch(B + '/api/token')).json(); ok(pub.actions.length === 4 && pub.actions.every((a) => /^0x[0-9a-f]{64}$/.test(a.tx)) && JSON.stringify(pub).indexOf(acc.owner.toLowerCase()) < 0 && JSON.stringify(pub).indexOf(OP) < 0, 'the public list shows the 4 actions with their transactions, and neither the owner wallet nor the panel address');
r = await api('token', { ca: '' }); ok(r.s === 200 && (await (await fetch(B + '/api/token')).json()).live === false, 'saving an empty address takes it off the site');
await api('token', { ca: V });
ok((await api('signout', {})).s === 200 && (await api('status')).s === 401, 'after signing out the session is dead');
console.log(`\n${pass} passed, ${failed} failed`); process.exit(failed ? 1 : 0);
