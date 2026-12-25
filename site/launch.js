// Composer: live preview of what a launch would set. Sends nothing.
(() => {
  const { $, $$, usd } = window.Violet;
  const name = $('#name'), sym = $('#sym'), dev = $('#dev'), lock = $('#lock');
  const LOCKS = [0, 7, 30, 90, 180, 365, 730];
  const fill = (el) => el.style.setProperty('--p', ((el.value - el.min) / (el.max - el.min)) * 100 + '%');

  const paint = () => {
    const n = name.value.trim(), s = sym.value.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (sym.value !== s) sym.value = s;
    $('#pname').textContent = n || 'Your coin';
    $('#psym').textContent = (s || 'TICKER') + ' / ETH';
    $('#pav').textContent = (s || n || 'V').slice(0, 2).toUpperCase();

    const d = Number(dev.value);
    $('#devv').textContent = d.toFixed(1).replace(/\.0$/, '') + '%';
    $('#pdev').textContent = d ? `${d.toFixed(1)}% · ${(d * 1e7).toLocaleString('en-US')} tokens` : 'none';

    const days = LOCKS[+lock.value];
    $('#lockv').textContent = days ? (days >= 365 ? days / 365 + (days === 365 ? ' year' : ' years') : days + ' days') : 'no lock';
    $('#plock').textContent = !d ? '—' : !days ? 'at launch' : days + ' days after launch';

    const route = $('input[name="route"]:checked').value;
    const mine = 500, burned = route === 'burn' ? mine : route === 'split' ? mine / 2 : 0;
    $('#pyou').textContent = usd(mine - burned);
    $('#pburn').textContent = usd(burned);
    fill(dev); fill(lock);
  };

  ['input', 'change'].forEach((ev) => $('#form').addEventListener(ev, paint));
  $('#form').addEventListener('submit', (e) => e.preventDefault());
  paint();

  // ETH needed to buy a share of supply at the opening price: the pool starts at tick 203200 (about 1.5 ETH
  // for the whole supply) and behaves like x*y=k from there.
  const V = 1e9 / Math.pow(1.0001, 203200);
  const costEth = (pct) => (pct ? (V * (pct / 100)) / (1 - pct / 100) : 0);
  const cost = () => { $('#pcost').textContent = Number(dev.value) ? costEth(Number(dev.value)).toFixed(4) + ' ETH' : 'nothing'; };
  $('#form').addEventListener('input', cost); cost();

  // With a chain configured the same form sends the real launch.
  const C = window.VioletChain, btn = $('#launch');
  C.ready.then((cfg) => {
    if (!C.on) return;
    btn.disabled = false; btn.textContent = 'Launch';
    $('#lead').textContent = cfg.mode === 'dev'
      ? 'This form sends a real launch to the local test chain: the same contracts, with test ETH.'
      : 'This form sends the launch transaction from your wallet. One transaction creates the coin and its locked pool.';
    C.act(btn, 'Launching…', async () => {
      const n = name.value.trim(), s = sym.value.trim();
      if (!n) throw new Error('Give the coin a name');
      if (!s) throw new Error('Give the coin a ticker');
      const pct = Number(dev.value), days = LOCKS[+lock.value];
      const route = { wallet: 0, split: 1, burn: 2 }[$('input[name="route"]:checked').value];
      // a touch under the asked share, so a full 2.5% never trips the cap on rounding
      const buy = ethers.parseEther((costEth(pct) * 0.995).toFixed(18));
      const info = JSON.stringify({ d: $('#desc').value.trim() });
      await C.connect();
      const rc = await C.send(cfg.pad, C.I.pad, 'launch', [n, s, info, pct ? days : 0, route, 0], ethers.parseEther('0.0005') + buy);
      const log = rc.logs.find((l) => l.topics[0] === C.I.pad.getEvent('Launched').topicHash);
      location.href = '/coin?a=' + ethers.getAddress('0x' + log.topics[1].slice(26));
    });
  });
})();
