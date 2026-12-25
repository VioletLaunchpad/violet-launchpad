// Ink board: live pools, sortable and filterable.
(() => {
  const { usd, price, pct, age, esc, hue, $, $$ } = window.Violet;
  const rows = $('#rows'), stamp = $('#stamp'), q = $('#q');
  let kind = 'trending', data = [], sort = { key: null, dir: -1 }, at = 0;

  const skeleton = () => { rows.innerHTML = Array.from({ length: 8 }, () => `<tr class="skel">${'<td></td>'.repeat(7)}</tr>`).join(''); };

  const render = () => {
    const term = q.value.trim().toLowerCase();
    let list = data.filter((p) => !term || p.symbol.toLowerCase().includes(term) || p.dex.toLowerCase().includes(term));
    if (sort.key) {
      const val = (p) => (sort.key === 'created' ? (p.created ? -new Date(p.created).getTime() : null) : p[sort.key]);
      list = [...list].sort((a, b) => {
        const x = val(a), y = val(b);
        if (x == null) return 1; if (y == null) return -1;
        return (x - y) * sort.dir;
      });
    }
    if (!list.length) {
      rows.innerHTML = `<tr><td colspan="7" class="empty">${data.length ? 'No pool matches that filter.' : 'No pools came back from the data source. Try again in a minute.'}</td></tr>`;
      return;
    }
    rows.innerHTML = list.map((p, i) => `
      <tr style="--i:${Math.min(i, 20)}">
        <td><div class="tok"><div class="av" style="--h:${hue(p.symbol)}">${esc(p.symbol.slice(0, 2).toUpperCase())}</div>
          <div><b>${esc(p.symbol)}</b><span>${esc(p.quote || '')}${p.quote ? ' · ' : ''}${esc(p.dex)}</span></div></div></td>
        <td>${price(p.price)}</td>
        <td class="${p.change24 == null ? '' : p.change24 >= 0 ? 'up' : 'down'}">${pct(p.change24)}</td>
        <td>${usd(p.fdv)}</td>
        <td>${usd(p.volume24)}</td>
        <td>${usd(p.liquidity)}</td>
        <td>${age(p.created)}</td>
      </tr>`).join('');
  };

  const tick = () => {
    if (!at) return;
    const s = Math.round((Date.now() - at) / 1000);
    stamp.textContent = `${data.length} pools · updated ${s < 5 ? 'just now' : s < 60 ? s + 's ago' : Math.round(s / 60) + 'm ago'}`;
  };

  const load = async (quiet) => {
    if (!quiet) { skeleton(); stamp.textContent = 'Loading…'; }
    try {
      const r = await fetch('/api/ink/pools?kind=' + kind);
      const d = await r.json();
      data = d.pools || []; at = d.at || Date.now();
      render(); tick();
      if (!d.ok) stamp.textContent = 'Data source did not answer';
    } catch {
      if (!quiet) { data = []; render(); stamp.textContent = 'Could not reach the server'; }
    }
  };

  $$('.tabs button').forEach((b) => b.addEventListener('click', () => {
    if (b.dataset.kind === kind) return;
    kind = b.dataset.kind;
    $$('.tabs button').forEach((x) => x.setAttribute('aria-selected', String(x === b)));
    sort = { key: null, dir: -1 };
    $$('th[aria-sort]').forEach((th) => th.removeAttribute('aria-sort'));
    load();
  }));
  $$('th button').forEach((b) => b.addEventListener('click', () => {
    const key = b.dataset.sort;
    sort = { key, dir: sort.key === key ? -sort.dir : -1 };
    $$('th[aria-sort]').forEach((th) => th.removeAttribute('aria-sort'));
    b.closest('th').setAttribute('aria-sort', sort.dir < 0 ? 'descending' : 'ascending');
    render();
  }));
  q.addEventListener('input', render);

  load();
  setInterval(() => { if (!document.hidden) load(true); }, 60_000);
  setInterval(tick, 5_000);
})();
