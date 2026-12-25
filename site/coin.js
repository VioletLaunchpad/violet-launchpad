// Violet — coins launched on the launchpad: the list, and one coin's page (price, report, trade, buyback).
(() => {
  const { $, $$, esc, age } = window.Violet;
  const C = window.VioletChain;
  const addr = new URLSearchParams(location.search).get('a');
  const show = (id) => { $(id).hidden = false; };
  const Q96 = 2 ** 96;
  // sqrtPriceX96 is sqrt(coins per ETH). Price of one coin and of the whole supply, in ETH.
  const priceOf = (sqrt) => { const r = Number(sqrt) / Q96; return 1 / (r * r); };
  const fmtP = (p) => (p < 1e-6 ? p.toExponential(3) : p.toFixed(8)) + ' ETH';
  const fmtF = (p) => (p * 1e9).toLocaleString('en-US', { maximumFractionDigits: 2 }) + ' ETH';
  const ago = (ts) => age(new Date(ts * 1000).toISOString());
  const ROUTES = ['To the creator', 'Half burned', 'All burned'];

  C.ready.then(async (cfg) => {
    if (!C.on) return show('#off');
    const P = cfg.pad, I = C.I;
    if (!addr) return list(P, I);
    if (!/^0x[0-9a-fA-F]{40}$/.test(addr)) { $('#off').textContent = 'That is not a coin address.'; return show('#off'); }
    return one(P, I, ethers.getAddress(addr), cfg);
  }).catch((e) => { $('#off').textContent = 'Could not reach the chain: ' + e.message; show('#off'); });

  // ------------------------------------------------------------------ list
  async function list(P, I) {
    show('#list');
    const paint = async () => {
      const ls = (await C.logs(I.pad, 'Launched')).reverse();
      if (!ls.length) { $('#coins').innerHTML = '<tr><td colspan="6" class="empty">No coin has been launched yet. <a href="/launch">Launch the first one.</a></td></tr>'; return; }
      const rows = await Promise.all(ls.map(async (l) => {
        const [s, tax, pot, c] = await Promise.all([C.read(P, I.pad, 'slot', [l.token]), C.read(P, I.pad, 'taxBps', [l.token]), C.read(P, I.pad, 'burnPot', [l.token]), C.read(P, I.pad, 'coins', [l.token])]);
        const p = priceOf(s.sqrtPriceX96);
        return `<tr data-href="/coin?a=${l.token}"><td><a class="tok" href="/coin?a=${l.token}"><span class="av" style="--h:${parseInt(l.token.slice(2, 6), 16) % 360}">${esc(l.symbol.slice(0, 2))}</span><span><b>${esc(l.symbol)}</b><small>${esc(l.name)}</small></span></a></td>
          <td class="num">${fmtP(p)}</td><td class="num">${fmtF(p)}</td><td class="num">${Number(tax) ? (Number(tax) / 100).toFixed(0) + '%' : 'closed'}</td><td class="num">${C.eth(pot)} ETH</td><td class="num">${ago(Number(c.launched))}</td></tr>`;
      }));
      $('#coins').innerHTML = rows.join('');
    };
    $('#coins').addEventListener('click', (e) => { const tr = e.target.closest('tr[data-href]'); if (tr && !e.target.closest('a')) location.href = tr.dataset.href; });
    await paint(); setInterval(() => paint().catch(() => {}), 5000);
  }

  // ------------------------------------------------------------------ one coin
  async function one(P, I, T, cfg) {
    const coin = await C.read(P, I.pad, 'coins', [T]);
    if (coin.creator === ethers.ZeroAddress) { $('#off').textContent = 'This address is not a coin launched on Violet.'; return show('#off'); }
    const [name, sym, launchedLog] = await Promise.all([C.read(T, I.token, 'name'), C.read(T, I.token, 'symbol'), C.logs(I.pad, 'Launched', [C.topic(T)])]);
    const L = launchedLog[0], t0 = Number(coin.launched);
    let about = ''; try { about = JSON.parse(L.info).d || ''; } catch {}
    document.title = sym + ' on Violet';
    $('#eyebrow').textContent = sym + ' / ETH';
    $('#title').removeAttribute('aria-label'); $('#title').textContent = name;
    $('#lead').textContent = about || 'Launched on Violet. The whole supply is liquidity in its pool, and the launchpad has no function to take it out.';
    $('#creator').innerHTML = `<span title="${coin.creator}">${C.short(coin.creator)}</span>`;
    $('#route').textContent = ROUTES[Number(coin.route)];
    const isViolet = cfg.violet && T === ethers.getAddress(cfg.violet);
    show('#one');
    if (isViolet) show('#stakecard');

    let side = 'buy', st = {};
    const amt = $('#amt');

    async function refresh() {
      const me = C.account;
      const [slot, tax, pot, c, trades, burns, now, owed, bal, ethBal] = await Promise.all([
        C.read(P, I.pad, 'slot', [T]), C.read(P, I.pad, 'taxBps', [T]), C.read(P, I.pad, 'burnPot', [T]), C.read(P, I.pad, 'coins', [T]),
        C.logs(I.pad, 'Trade', [C.topic(T)]), C.logs(I.pad, 'Burn', [C.topic(T)]), C.now(),
        me ? C.read(P, I.pad, 'owed', [me]) : 0n, me ? C.read(T, I.token, 'balanceOf', [me]) : 0n, me ? C.balance(me) : 0n,
      ]);
      st = { tax: Number(tax), pot, c, now, owed, bal, ethBal, me };
      const p = priceOf(slot.sqrtPriceX96);
      $('#price').textContent = fmtP(p); $('#fdv').textContent = fmtF(p);
      const left = Math.max(0, t0 + 10 - now);
      $('#tax').textContent = st.tax ? (st.tax / 100).toFixed(0) + '% · ' + left + 's left' : 'closed';
      $('#tax').classList.toggle('hot', st.tax > 0);
      $('#pot').textContent = C.eth(pot) + ' ETH';
      const burned = burns.reduce((a, b) => a + b.coins, 0n);
      $('#burned').textContent = burned ? C.coins(burned) + ' (' + C.pct(burned) + ')' : 'none yet';

      // the launch report: the creator's buy and every buy that paid the opening tax
      const win = trades.filter((x) => x.buy && (x.tax > 0n || (x._time !== null && x._time - t0 < 10)));
      const buyers = new Set(win.filter((x) => x.tax > 0n).map((x) => x.trader));
      $('#rb').textContent = buyers.size;
      $('#rs').textContent = C.pct(win.reduce((a, x) => a + x.coins, 0n));
      $('#rt').textContent = C.eth(win.reduce((a, x) => a + x.tax, 0n)) + ' ETH';
      $('#rc').textContent = L.creatorCoins ? C.pct(L.creatorCoins) : 'none';
      $('#reptag').textContent = left ? 'window open' : 'window closed';
      $('#rrows').innerHTML = win.length ? win.map((x) => {
        const mine = x.trader === coin.creator && x.tax === 0n && x.fee === 0n;
        return `<tr><td title="${x.trader}">${C.short(x.trader)}${mine ? ' <span class="pill c">creator</span>' : ''}</td><td>+${x._time === null ? '?' : Math.max(0, x._time - t0)}s</td><td>${C.eth(x.eth + x.fee + x.tax)} ETH</td><td>${C.eth(x.tax)} ETH</td><td>${C.pct(x.coins)}</td></tr>`;
      }).join('') : '<tr><td colspan="5" class="empty">Nobody bought inside the first ten seconds.</td></tr>';

      $('#tcount').textContent = trades.length + (trades.length === 1 ? ' trade' : ' trades');
      $('#trows').innerHTML = trades.length ? trades.slice().reverse().slice(0, 30).map((x) =>
        `<tr><td title="${x.trader}">${C.short(x.trader)}</td><td class="${x.buy ? 'up' : 'down'}">${x.buy ? 'buy' : 'sell'}</td><td>${C.eth(x.eth)}</td><td>${C.coins(x.coins)}</td><td>${C.eth(x.fee + x.tax, 5)}</td></tr>`).join('')
        : '<tr><td colspan="5" class="empty">No trades yet.</td></tr>';

      // actions
      $('#owed').textContent = me ? C.eth(owed, 5) + ' ETH' : 'connect a wallet';
      const lockedTill = Number(c.unlockAt);
      $('#lockinfo').textContent = c.locked > 0n ? C.coins(c.locked) + ' until ' + new Date(lockedTill * 1000).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' }) : L.creatorCoins ? 'not locked' : 'no creator buy';
      $('#burn').hidden = !(pot > 0n && !st.tax);
      $('#withdraw').hidden = !(owed > 0n);
      $('#unlock').hidden = !(me === coin.creator && c.locked > 0n && now >= lockedTill);
      $('#bal').textContent = me ? (side === 'buy' ? C.eth(ethBal) + ' ETH' : C.coins(bal) + ' ' + sym) : 'connect a wallet';
      if (isViolet) {
        const [sp, vp, sk, se] = await Promise.all([C.read(P, I.pad, 'stakerPot'), C.read(P, I.pad, 'violetPot'), me ? C.read(cfg.vault, I.vault, 'staked', [me]) : 0n, me ? C.read(cfg.vault, I.vault, 'earned', [me]) : 0n]);
        st.sk = sk; st.sp = sp; st.vp = vp;
        $('#sp').textContent = C.eth(sp, 5) + ' ETH'; $('#vp').textContent = C.eth(vp, 5) + ' ETH';
        $('#sk').textContent = C.coins(sk) + ' ' + sym; $('#se').textContent = C.eth(se, 6) + ' ETH';
      }
    }

    // ---- trade box
    const parse = () => { try { const v = amt.value.trim().replace(',', '.'); return v && Number(v) > 0 ? ethers.parseEther(v) : 0n; } catch { return 0n; } };
    let qn = 0;
    async function estimate() {
      const v = parse(), n = ++qn;
      if (!v) { $('#est').textContent = '—'; $('#cost').textContent = '—'; return; }
      if (side === 'buy') {
        const charge = (v * BigInt(100 + (st.tax || 0))) / 10000n;
        $('#cost').textContent = C.eth(charge, 5) + ' ETH' + (st.tax ? ' (opening tax ' + (st.tax / 100).toFixed(0) + '%)' : '');
        if (!C.account) { $('#est').textContent = 'connect to see'; return; }
        try { const out = await C.dry(P, I.pad, 'buy', [T, 0], v); if (n === qn) $('#est').textContent = C.coins(out) + ' ' + sym + ' (' + C.pct(out) + ')'; }
        catch (e) { if (n === qn) $('#est').textContent = e.message; }
      } else {
        $('#cost').textContent = '1% of the ETH out';
        $('#est').textContent = 'shown in your wallet before you confirm';
      }
    }
    function setSide(s) {
      side = s;
      $$('.trade .tabs button').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.side === s)));
      $('#amtl').textContent = s === 'buy' ? 'You pay (ETH)' : 'You sell (' + sym + ')';
      $('#go').textContent = s === 'buy' ? 'Buy ' + sym : 'Sell ' + sym;
      $('#quick').innerHTML = (s === 'buy' ? ['0.01', '0.05', '0.25', '1'] : ['25%', '50%', '100%']).map((q) => `<button type="button" data-q="${q}">${q}${s === 'buy' ? ' ETH' : ''}</button>`).join('');
      amt.value = ''; estimate(); refresh().catch(() => {});
    }
    $('.trade .tabs').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) setSide(b.dataset.side); });
    $('#quick').addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      amt.value = side === 'buy' ? b.dataset.q : ethers.formatEther((st.bal || 0n) * BigInt(parseInt(b.dataset.q, 10)) / 100n);
      estimate();
    });
    let typing; amt.addEventListener('input', () => { clearTimeout(typing); typing = setTimeout(estimate, 250); });

    // what a trade really did, read from its own Trade event
    const done = (rc) => { const l = rc.logs.find((x) => x.topics[0] === I.pad.getEvent('Trade').topicHash); return l ? I.pad.parseLog(l).args : null; };
    const after = async (msg) => { C.say(msg); amt.value = ''; await refresh(); estimate(); };
    C.act($('#go'), 'Sending…', async () => {
      const v = parse(); if (!v) throw new Error('Enter an amount');
      await C.connect();
      if (side === 'buy') {
        const out = await C.dry(P, I.pad, 'buy', [T, 0], v);
        const d = done(await C.send(P, I.pad, 'buy', [T, (out * 97n) / 100n], v));   // refuses if the price moves more than 3%
        await after('Bought ' + C.coins(d ? d.coins : out) + ' ' + sym + (d && d.tax > 0n ? ' · opening tax ' + C.eth(d.tax, 5) + ' ETH' : ''));
      } else {
        if ((await C.read(T, I.token, 'allowance', [C.account, P])) < v) await C.send(T, I.token, 'approve', [P, ethers.MaxUint256]);
        const out = await C.dry(P, I.pad, 'sell', [T, v, 0]);
        const d = done(await C.send(P, I.pad, 'sell', [T, v, (out * 97n) / 100n]));
        await after('Sold for ' + C.eth(d ? d.eth - d.fee : out, 5) + ' ETH');
      }
    });
    C.act($('#burn'), 'Burning…', async () => { await C.send(P, I.pad, 'burn', [T]); await after('Buyback done. The coins went to the dead address.'); });
    C.act($('#withdraw'), 'Withdrawing…', async () => { await C.send(P, I.pad, 'withdraw'); await after('Fees sent to your wallet'); });
    C.act($('#unlock'), 'Sending…', async () => { await C.send(P, I.pad, 'unlock', [T]); await after('Coins sent to your wallet'); });
    if (isViolet) {
      const V = cfg.vault;
      C.act($('#stake'), 'Staking…', async () => {
        await C.connect(); const b = await C.read(T, I.token, 'balanceOf', [C.account]); if (!b) throw new Error('You hold no ' + sym + ' to stake');
        if ((await C.read(T, I.token, 'allowance', [C.account, V])) < b) await C.send(T, I.token, 'approve', [V, ethers.MaxUint256]);
        await C.send(V, I.vault, 'stake', [b]); await after('Staked');
      });
      C.act($('#unstake'), 'Unstaking…', async () => { await C.connect(); const s = await C.read(V, I.vault, 'staked', [C.account]); if (!s) throw new Error('Nothing staked'); await C.send(V, I.vault, 'unstake', [s]); await after('Unstaked'); });
      C.act($('#claim'), 'Claiming…', async () => { await C.send(V, I.vault, 'claim'); await after('ETH sent to your wallet'); });
      C.act($('#dist'), 'Distributing…', async () => { await C.send(P, I.pad, 'distribute'); await after('Sent to stakers, and VIOLET bought back and burned'); });
    }

    document.addEventListener('violet:account', () => { refresh().catch(() => {}); estimate(); });
    setSide('buy');
    await refresh();
    setInterval(() => refresh().catch(() => {}), 2000);
  }
})();
