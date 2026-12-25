// Shows the posted contract address and the owner's recorded buybacks, dev buys and burns on the home page.
// Everything here comes from /api/token, which the server fills only from receipts it read on the chain.
(() => {
  'use strict';
  const $ = (id) => document.getElementById(id); if (!$('tokBox')) return;
  const el = (tag, props = {}, ...kids) => { const e = document.createElement(tag); for (const [k, v] of Object.entries(props)) { if (v == null) continue; if (k === 'class') e.className = v; else if (k === 'text') e.textContent = v; else e.setAttribute(k, v); } e.append(...kids.filter((x) => x != null)); return e; };
  const num = (v, d = 2) => { const n = Number(v); return isFinite(n) ? n.toLocaleString('en-US', { maximumFractionDigits: n >= 1000 ? 0 : d }) : '–'; };
  const short = (a) => a.slice(0, 6) + '…' + a.slice(-4), LABEL = { buyback: 'Buyback and burn', devburn: 'Dev burn', devbuy: 'Dev buy' };
  async function load() {
    let t; try { t = await fetch('/api/token', { cache: 'no-store' }).then((r) => r.json()); } catch { return; }
    if (!t || !t.live) return;
    const link = (h, label) => (t.explorer ? el('a', { href: `${t.explorer}/${h.length === 66 ? 'tx' : 'address'}/${h}`, target: '_blank', rel: 'noopener noreferrer', class: 'mono', text: label || short(h) }) : el('span', { class: 'mono', text: label || short(h) }));
    $('tokWarn').hidden = true; $('tokBox').hidden = false; $('tokBox').classList.add('in');
    $('tokCa').textContent = t.ca; $('tokScan').hidden = !t.explorer; if (t.explorer) $('tokScan').href = `${t.explorer}/address/${t.ca}`;
    $('tokNote').textContent = `${t.symbol} on ${t.chain}. This is the only address this project has posted: check every character before you trade.`;
    const card = $('tokCard'); if (card) { card.querySelector('.state').className = 'state done'; card.querySelector('.state').lastChild.textContent = 'Posted'; card.querySelector('h3').textContent = `${t.symbol} token`; card.querySelector('p').replaceChildren('Contract address ', link(t.ca), `, posted on this page.`); }
    const s = t.totals || {}, tile = (k, v) => el('div', {}, el('span', { text: k }), el('b', { text: v }));
    $('tokTotals').replaceChildren(tile('Burned', Number(s.burned) > 0 ? `${num(s.burned)}` + (s.burnedPct ? ` · ${num(s.burnedPct, 4)}%` : '') : '0'), tile('Buybacks', s.buybacks ? `${s.buybacks} · ${num(s.buybackEth, 4)} ETH` : '0'), tile('Dev buys', s.devBuys ? `${s.devBuys} · ${num(s.devBoughtPct, 4)}%` : '0'));
    const a = t.actions || []; $('tokWrap').hidden = !a.length; $('tokEmpty').hidden = !!a.length;
    $('tokRows').replaceChildren(...a.map((x) => el('tr', {}, el('td', { text: new Date(x.time).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) }), el('td', {}, el('span', { class: 'tag ' + x.kind, text: LABEL[x.kind] || x.kind })), el('td', { class: 'num', text: num(x.amount) }), el('td', { class: 'num', text: x.eth && Number(x.eth) > 0 ? num(x.eth, 5) : '–' }), el('td', { class: 'num' }, link(x.tx)))));
  }
  $('tokCopy').addEventListener('click', async () => { try { await navigator.clipboard.writeText($('tokCa').textContent); $('tokCopy').textContent = 'Copied'; setTimeout(() => { $('tokCopy').textContent = 'Copy'; }, 1600); } catch { /* clipboard blocked */ } });
  load();
})();
