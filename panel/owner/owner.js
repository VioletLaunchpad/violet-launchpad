// Violet Launchpad owner panel, in the browser. It talks to the wallet in this browser (window.ethereum): keys never leave the wallet.
(() => {
  'use strict';
  const INK = { chainId: '0xdef1', chainName: 'Ink', nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 }, rpcUrls: ['https://rpc-gel.inkonchain.com'], blockExplorerUrls: ['https://explorer.inkonchain.com'] };
  const HERE = location.pathname.replace(/\/+$/, ''), $ = (id) => document.getElementById(id);
  const el = (tag, props = {}, ...kids) => { const e = document.createElement(tag); for (const [k, v] of Object.entries(props)) { if (v == null) continue; if (k === 'class') e.className = v; else if (k === 'text') e.textContent = v; else e.setAttribute(k, v); } e.append(...kids.filter((x) => x != null)); return e; };
  const short = (a) => (a ? a.slice(0, 6) + '…' + a.slice(-4) : '');
  const num = (v, d = 2) => { const n = Number(v); return isFinite(n) ? n.toLocaleString('en-US', { maximumFractionDigits: n >= 1000 ? 0 : d }) : '–'; };
  let KEY = sessionStorage.getItem('vl.key') || '', WALLET = sessionStorage.getItem('vl.wallet') || '', EXPLORER = INK.blockExplorerUrls[0], SYM = 'the coin', CHAIN = { mode: 'off', chainId: 57073, name: 'Ink' };
  let TEST = false, testAccount = sessionStorage.getItem('vl.test') || '', busy = false;
  const pending = { bb: null, dv: null, burn: null }, stale = { bb: 0, dv: 0 };

  const out = (h, label) => (EXPLORER ? el('a', { href: `${EXPLORER}/${/^0x[0-9a-fA-F]{64}$/.test(h) ? 'tx' : 'address'}/${h}`, target: '_blank', rel: 'noopener noreferrer', text: label || short(h) }) : el('span', { class: 'mono', text: label || short(h) }));
  /** Shows a line of text, optionally followed by a link to a transaction. */
  function msg(id, text, kind = '', hash = '') { const m = $(id); m.className = 'msg' + (kind ? ' ' + kind : ''); m.replaceChildren(); if (!text) return; m.append(text); if (/^0x[0-9a-fA-F]{64}$/.test(hash)) m.append(' ', out(hash)); }
  const rows = (dl, list) => { dl.replaceChildren(...list.filter(Boolean).map(([k, v]) => el('div', {}, el('dt', { text: k }), el('dd', { text: v })))); dl.hidden = false; };

  async function api(path, body) {
    const r = await fetch('/api/panel/' + path, { method: body ? 'POST' : 'GET', cache: 'no-store', referrerPolicy: 'no-referrer', headers: Object.assign({ 'content-type': 'application/json', 'x-panel-path': HERE }, KEY ? { 'x-panel-key': KEY } : {}), body: body ? JSON.stringify(body) : undefined });
    let j = {}; try { j = await r.json(); } catch { /* empty answer */ }
    if (r.status === 401 && KEY && path !== 'verify') { signOut('Your session ended. Connect the wallet again.'); throw new Error('Your session ended. Connect the wallet again.'); }
    if (!r.ok) throw Object.assign(new Error(j.error || `The request failed (${r.status}).`), { status: r.status });
    return j;
  }

  // On the local test chain there is no browser wallet: the test wallets live in the server, which signs for them.
  let rid = 0;
  const testRpc = async (method, params) => { const r = await fetch('/rpc', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++rid, method, params }) }), j = await r.json(); if (j.error) throw new Error(j.error.message); return j.result; };
  const testWallet = { request: async ({ method, params = [] }) => {
    if (method === 'eth_requestAccounts' || method === 'eth_accounts') return testAccount ? [testAccount] : [];
    if (method === 'eth_chainId') return '0x' + Number(CHAIN.chainId || 31337).toString(16);
    if (method === 'personal_sign') { const bytes = params[0].slice(2).match(/../g).map((x) => parseInt(x, 16)); return (await api('devsign', { wallet: params[1], message: new TextDecoder().decode(new Uint8Array(bytes)) })).signature; }
    if (method === 'eth_sendTransaction') return testRpc(method, params);
    if (method === 'wallet_switchEthereumChain' || method === 'wallet_addEthereumChain') return null;
    throw new Error('Not supported on the test chain: ' + method);
  } };
  const wallet = () => { if (TEST) return testWallet; if (!window.ethereum) throw new Error('No wallet was found in this browser. Open this page in a browser with MetaMask, Rabby or another EVM wallet.'); return window.ethereum; };
  function walletError(e) {
    if (e && (e.code === 4001 || /reject|denied|cancel/i.test(e.message || ''))) return 'You cancelled it in the wallet. Nothing was sent.';
    if (e && /insufficient funds/i.test(e.message || '')) return `This wallet does not have enough ETH on ${CHAIN.name || 'Ink'} for this amount plus gas.`;
    return String((e && ((e.data && e.data.message) || e.message)) || e).slice(0, 300);
  }
  async function onChain() {
    const w = wallet(), want = '0x' + Number(CHAIN.chainId || 57073).toString(16), cur = await w.request({ method: 'eth_chainId' });
    if (String(cur).toLowerCase() === want) return;
    try { await w.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: want }] }); } catch (e) { if (want === INK.chainId && e && (e.code === 4902 || /unrecognized|not added|unknown chain/i.test(e.message || ''))) await w.request({ method: 'wallet_addEthereumChain', params: [INK] }); else throw e; }
  }
  /** Sends a prepared transaction from the owner wallet, after making sure the wallet is on the right chain and account. */
  async function send(tx) {
    await onChain();
    const a = await wallet().request({ method: 'eth_accounts' }), now = (a && a[0]) || '';
    if (now.toLowerCase() !== WALLET.toLowerCase()) throw new Error(`Your wallet is on ${short(now) || 'no account'}, not the owner wallet ${short(WALLET)}. Switch accounts in the wallet.`);
    return wallet().request({ method: 'eth_sendTransaction', params: [Object.assign({ from: WALLET }, tx)] });
  }

  // ---------------------------------------------------------------- sign in
  async function connect() {
    if (busy) return; busy = true; $('connect').disabled = true; msg('gateMsg', '');
    try {
      const accs = await wallet().request({ method: 'eth_requestAccounts' }), me = accs && accs[0]; if (!me) throw new Error(TEST ? 'Pick a test wallet first.' : 'The wallet returned no account.');
      $('connect').textContent = 'Sign the message in your wallet…';
      const n = await api('nonce', { wallet: me }), hexMsg = '0x' + Array.from(new TextEncoder().encode(n.message), (x) => x.toString(16).padStart(2, '0')).join('');
      const signature = await wallet().request({ method: 'personal_sign', params: [hexMsg, me] }), v = await api('verify', { wallet: me, nonce: n.nonce, signature });
      KEY = v.token; WALLET = v.wallet; sessionStorage.setItem('vl.key', KEY); sessionStorage.setItem('vl.wallet', WALLET); showApp();
    } catch (e) { msg('gateMsg', walletError(e), 'bad'); } finally { busy = false; $('connect').disabled = false; $('connect').textContent = 'Connect wallet'; }
  }
  function signOut(reason) {
    if (KEY && !reason) api('signout', {}).catch(() => {});
    KEY = ''; WALLET = ''; sessionStorage.removeItem('vl.key'); sessionStorage.removeItem('vl.wallet'); pending.bb = pending.dv = pending.burn = null;
    $('app').hidden = true; $('gate').hidden = false; $('who').hidden = true; $('signOut').hidden = true; msg('gateMsg', reason || '', reason ? 'bad' : ''); loadOpen();
  }
  async function loadOpen() {
    try {
      const o = await api('open'); TEST = !!o.test;
      $('gateTxt').textContent = o.claimOpen ? 'This panel has no owner yet. The first wallet that connects and signs becomes its only owner, so connect the wallet you launch with.' : 'Connect the owner wallet and sign one message. Signing is free and sends nothing.';
      if (TEST) {
        const c = await fetch('/api/chain').then((r) => r.json()); CHAIN = { mode: 'dev', chainId: c.chainId, name: 'the local test chain' };
        $('gateGo').hidden = true; $('gateNote').textContent = 'Local test chain: these are test wallets with test ETH, signed for by this server. Nothing here is on Ink.';
        $('testPick').hidden = false; $('testPick').replaceChildren(...(c.accounts || []).map((a) => { const b = el('button', { class: 'btn', type: 'button', text: `${a.name} · ${short(a.address)}` }); b.addEventListener('click', () => { testAccount = a.address; sessionStorage.setItem('vl.test', testAccount); connect(); }); return b; }));
      }
    } catch (e) { if (e.status === 404) { $('gateTxt').textContent = 'This page is not available.'; $('connect').hidden = true; } }
  }
  function showApp() { $('gate').hidden = true; $('app').hidden = false; $('who').hidden = false; $('signOut').hidden = false; $('who').textContent = short(WALLET); refresh(); }

  // ---------------------------------------------------------------- what the panel knows
  const LABEL = { buyback: 'Buyback and burn', devburn: 'Dev burn', devbuy: 'Dev buy' };
  async function refresh() {
    try {
      const s = await api('status'), c = s.config || {}, ca = c.ca || '', h = s.history || [], t = s.totals;
      CHAIN = s.chain || CHAIN; TEST = CHAIN.mode === 'dev'; EXPLORER = CHAIN.explorer || ''; SYM = c.symbol || 'the coin';
      $('sCa').replaceChildren(ca ? out(ca) : 'Not posted'); if (document.activeElement !== $('ca')) $('ca').value = ca;
      $('caState').textContent = ca ? `${SYM} · ${s.canBuy ? 'Violet pool' : 'posted'}` : 'Not posted yet'; $('caState').className = 'pill' + (ca ? ' on' : '');
      $('sBurned').textContent = t && Number(t.burned) > 0 ? `${num(t.burned)} ${SYM}` + (t.burnedPct ? ` · ${num(t.burnedPct, 4)}%` : '') : '0';
      $('sBuys').textContent = t && t.buybacks ? `${t.buybacks} · ${num(t.buybackEth, 5)} ETH` : '0';
      $('sDev').textContent = t && t.devBuys ? `${t.devBuys} · ${num(t.devBought)} ${SYM}` : '0';
      $('sEth').textContent = s.ethUsd ? '$' + Number(s.ethUsd).toFixed(2) : 'Not available';
      $('burnBal').textContent = ca && s.balance != null ? `This wallet holds ${num(s.balance)} ${SYM}` + (s.ethBalance != null ? ` and ${num(s.ethBalance, 4)} ETH.` : '.') : '';
      for (const b of document.querySelectorAll('.chips button')) b.disabled = !s.canBuy;
      $('bbCheck').disabled = $('dvCheck').disabled = !s.canBuy; $('burnCheck').disabled = !ca;
      $('bbBtn').disabled = !pending.bb; $('dvBtn').disabled = !pending.dv; $('burnBtn').disabled = !pending.burn;
      $('hist').replaceChildren(...h.map((x) => el('tr', {}, el('td', { title: new Date(x.t).toLocaleString(), text: new Date(x.t).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) }), el('td', { text: LABEL[x.kind] || x.kind }), el('td', { class: 'num', text: `${num(x.amount)} ${SYM}` }), el('td', { class: 'num', text: x.spentEth && Number(x.spentEth) > 0 ? `${num(x.spentEth, 6)} ETH` + (x.usd ? ` · $${num(x.usd)}` : '') : '–' }), el('td', { class: 'num' }, out(x.tx)))));
      $('noHist').hidden = h.length > 0; $('noHist').textContent = ca ? 'Nothing recorded yet.' : 'Nothing recorded yet. Post the contract address first.';
      $('log').replaceChildren(...((s.logs || []).length ? s.logs.map((l) => el('li', { text: `${new Date(l.t).toLocaleString()} · ${l.text}` })) : [el('li', { text: 'Nothing yet.' })]));
      const why = !ca ? '' : s.canBuy ? '' : CHAIN.pad ? 'The posted coin was not launched through the Violet contracts, so the panel cannot buy it. Burn from this wallet, or record a transaction sent from another app.' : 'The Violet launch contracts are not on Ink yet, so the two buy cards are off. Posting the address, burning from this wallet and recording a transaction sent from another app all work.';
      msg('topMsg', (TEST ? 'Local test chain: test wallets and test ETH only. ' : '') + why, '');
    } catch (e) { msg('topMsg', e.message, 'bad'); }
  }

  // ---------------------------------------------------------------- 1. post the contract address
  $('caForm').addEventListener('submit', async (ev) => {
    ev.preventDefault(); const b = $('caSave'); b.disabled = true; msg('caMsg', 'Reading the contract from the chain…');
    try {
      const r = await api('token', { ca: $('ca').value.trim() }); drop('bb'); drop('dv'); dropBurn();
      if (!r.config.ca) msg('caMsg', 'Removed. The home page no longer shows a contract address.', 'ok'); else msg('caMsg', `Posted. The home page now shows ${short(r.config.ca)} (${r.config.symbol}).` + (r.warn ? ' ' + r.warn : ''), r.warn ? '' : 'ok');
      refresh();
    } catch (e) { msg('caMsg', e.message, 'bad'); } finally { b.disabled = false; }
  });

  // ---------------------------------------------------------------- 2 and 3. buy back and burn, dev buy
  const KIND = { bb: 'buyback', dv: 'devbuy' };
  const press = (k) => { for (const x of document.querySelectorAll(`.chips[data-for="${k}"] button`)) x.setAttribute('aria-pressed', String(x.dataset.usd === $(k + 'Usd').value.trim())); };
  function drop(k) { pending[k] = null; clearTimeout(stale[k]); $(k + 'Btn').disabled = true; $(k + 'Quote').hidden = true; }
  async function quote(k) {
    press(k); drop(k); msg(k + 'Msg', 'Reading the price and running the buy without sending it…');
    try {
      const q = await api('quote', { kind: KIND[k], usd: $(k + 'Usd').value });
      rows($(k + 'Quote'), [['You pay', `${num(q.eth, 6)} ETH ($${num(q.usd)})`], ['ETH price on Ink', '$' + Number(q.ethUsd).toFixed(2)], [k === 'bb' ? 'Goes to 0x…dEaD, about' : 'Arrives in this wallet, about', `${num(q.tokens)} ${q.symbol}` + (q.percent ? ` (${num(q.percent, 4)}% of supply)` : '')], ['At least, or it cancels', `${num(q.minTokens)} ${q.symbol}`],
        q.feeEth != null ? ['Fee and opening tax right now', `${num(q.feeEth, 6)} + ${num(q.taxEth, 6)} ETH, already counted above`] : null, ['Dry run on the latest block', 'passed']]);
      pending[k] = q; $(k + 'Btn').disabled = false; msg(k + 'Msg', '');
      stale[k] = setTimeout(() => { if (pending[k] === q) { drop(k); msg(k + 'Msg', 'That price check is two minutes old. Check the price again.'); } }, (q.goodForSeconds || 120) * 1000);
    } catch (e) { msg(k + 'Msg', e.message, 'bad'); }
  }
  for (const k of ['bb', 'dv']) {
    document.querySelector(`.chips[data-for="${k}"]`).addEventListener('click', (e) => { const b = e.target.closest('button[data-usd]'); if (!b) return; $(k + 'Usd').value = b.dataset.usd; quote(k); });
    $(k + 'Usd').addEventListener('input', () => { drop(k); press(k); });
    $(k + 'Form').addEventListener('submit', (e) => { e.preventDefault(); quote(k); });
    $(k + 'Btn').addEventListener('click', async () => {
      if (!pending[k] || busy) return; busy = true; $(k + 'Btn').disabled = true;
      try { msg(k + 'Msg', 'Confirm the transaction in your wallet…'); const hash = await send(pending[k].tx); drop(k); await recordHash(hash, k + 'Msg'); } catch (e) { msg(k + 'Msg', walletError(e), 'bad'); $(k + 'Btn').disabled = !pending[k]; } finally { busy = false; }
    });
  }

  // ---------------------------------------------------------------- 4. dev burn
  function dropBurn() { pending.burn = null; $('burnBtn').disabled = true; $('burnBtn').textContent = 'Burn'; $('burnQuote').hidden = true; }
  $('burnAmt').addEventListener('input', dropBurn);
  $('burnForm').addEventListener('submit', async (e) => {
    e.preventDefault(); dropBurn(); msg('burnMsg', 'Reading this wallet’s balance…');
    try {
      const d = await api('devburn', { amount: $('burnAmt').value });
      rows($('burnQuote'), [['This wallet holds', `${num(d.balance)} ${d.symbol}`], ['Goes to 0x…dEaD', `${num(d.amount)} ${d.symbol}` + (d.all ? ' (all of it)' : '') + (d.percent ? ` · ${num(d.percent, 4)}% of supply` : '')], ['Dry run on the latest block', 'passed']]);
      pending.burn = d; $('burnBtn').disabled = false; $('burnBtn').textContent = d.all ? `Burn all ${num(d.amount)} ${d.symbol}` : `Burn ${num(d.amount)} ${d.symbol}`; msg('burnMsg', '');
    } catch (err) { msg('burnMsg', err.message, 'bad'); }
  });
  $('burnBtn').addEventListener('click', async () => {
    if (!pending.burn || busy) return; busy = true; $('burnBtn').disabled = true;
    try { msg('burnMsg', `Confirm in your wallet: ${num(pending.burn.amount)} ${pending.burn.symbol} to 0x…dEaD. This cannot be undone.`); const hash = await send(pending.burn.tx); dropBurn(); await recordHash(hash, 'burnMsg'); } catch (e) { msg('burnMsg', walletError(e), 'bad'); $('burnBtn').disabled = !pending.burn; } finally { busy = false; }
  });

  // ---------------------------------------------------------------- read the receipt and record it (waits while the transaction confirms)
  async function recordHash(hash, box) {
    msg(box, 'Sent. Waiting for it to confirm…', '', hash);
    for (let i = 0; i < 10; i++) {
      try { const r = await api('record', { hash }); msg(box, r.kind === 'devbuy' ? `Done. ${num(r.amount)} ${SYM} arrived in the owner wallet and is listed as a dev buy.` : `Done. ${num(r.amount)} ${SYM} reached 0x…dEaD.`, 'ok', hash); refresh(); return; } catch (e) {
        if ((e.status === 409 || e.status === 502) && i < 9) { await new Promise((s) => setTimeout(s, 4000)); continue; }
        msg(box, e.message + (e.status === 409 || e.status === 502 ? ' It is not recorded yet: paste the hash under "Record something sent from another app" in a minute.' : ''), 'bad', hash); return;
      }
    }
  }
  $('recForm').addEventListener('submit', async (e) => { e.preventDefault(); const h = $('recHash').value.trim(); if (!h) return; $('recBtn').disabled = true; await recordHash(h, 'recMsg'); $('recBtn').disabled = false; });
  $('refresh').addEventListener('click', refresh); $('connect').addEventListener('click', connect); $('signOut').addEventListener('click', () => signOut(''));
  if (window.ethereum && window.ethereum.on) window.ethereum.on('accountsChanged', (a) => { if (KEY && !TEST && (!a || !a[0] || a[0].toLowerCase() !== WALLET.toLowerCase())) signOut('The wallet switched accounts. Connect the owner wallet again.'); });
  if (KEY && WALLET) { api('open').then((o) => { TEST = !!o.test; showApp(); }).catch(() => signOut('')); } else loadOpen();
  setInterval(() => { if (KEY && !$('app').hidden && !busy && !document.hidden) refresh(); }, 60000);
})();
