// Violet — talking to the launchpad contracts. Loaded on pages that read or write the chain.
// The server says which chain is in use (/api/chain): off (pre-launch), dev (local test chain), or live.
(() => {
  const { $, esc } = window.Violet;
  const C = (window.VioletChain = { cfg: null, on: false, account: null, I: {} });
  const script = (src) => new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = no; document.head.appendChild(s); });
  const clean = (m) => String(m || 'Request failed').replace(/^execution reverted:?\s*/i, '').replace(/^Violet:\s*/, '').replace(/^hook:\s*/, '') || 'The contract refused this';
  let id = 0;
  const rpc = (C.rpc = async (method, params = []) => {
    const r = await fetch(C.cfg.rpc, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) });
    const j = await r.json();
    if (j.error) throw new Error(clean(j.error.message));
    return j.result;
  });
  const dev = () => C.cfg.mode === 'dev';
  const wallet = (method, params = []) => (dev() ? rpc(method, params) : window.ethereum.request({ method, params }));

  C.short = (a) => a.slice(0, 6) + '…' + a.slice(-4);
  C.eth = (wei, dp = 4) => { const n = Number(ethers.formatEther(wei)); return n === 0 ? '0' : n < 10 ** -dp ? '<' + (10 ** -dp).toFixed(dp) : n.toLocaleString('en-US', { maximumFractionDigits: dp }); };
  C.coins = (wei) => Number(ethers.formatEther(wei)).toLocaleString('en-US', { maximumFractionDigits: 0 });
  C.pct = (wei) => (Number(ethers.formatEther(wei)) / 1e7).toFixed(2) + '%';           // share of the 1B supply

  C.read = async (to, iface, fn, args = []) => {
    const r = iface.decodeFunctionResult(fn, await rpc('eth_call', [{ to, data: iface.encodeFunctionData(fn, args) }, 'latest']));
    return r.length === 1 ? r[0] : r;
  };
  // Runs the transaction without sending it; returns what the function would return.
  C.dry = async (to, iface, fn, args = [], value = 0n) => {
    const tx = { from: C.account, to, data: iface.encodeFunctionData(fn, args), value: '0x' + value.toString(16) };
    if (dev()) tx.dry = true;
    const r = iface.decodeFunctionResult(fn, await rpc('eth_call', [tx, 'latest']));
    return r.length === 1 ? r[0] : r;
  };
  C.send = async (to, iface, fn, args = [], value = 0n) => {
    if (!C.account) await C.connect();
    const tx = { from: C.account, to, data: iface.encodeFunctionData(fn, args), value: '0x' + value.toString(16) };
    let hash;
    try { hash = await wallet('eth_sendTransaction', [tx]); } catch (e) { throw new Error(e.code === 4001 ? 'Cancelled in the wallet' : clean(e.message)); }
    for (let i = 0; i < 120; i++) {
      const rc = await rpc('eth_getTransactionReceipt', [hash]);
      if (rc) { if (rc.status !== '0x1') throw new Error('The transaction failed on chain'); return rc; }
      await new Promise((r) => setTimeout(r, i < 5 ? 300 : 1500));
    }
    throw new Error('Still waiting for the transaction. Check your wallet.');
  };
  C.logs = (iface, event, topics = [], address = C.cfg.pad) =>
    rpc('eth_getLogs', [{ address, fromBlock: C.cfg.fromBlock || '0x0', toBlock: 'latest', topics: [iface.getEvent(event).topicHash, ...topics] }])
      .then((ls) => ls.map((l) => ({ ...iface.parseLog(l).args.toObject(), _block: l.blockNumber, _time: l.blockTimestamp ? Number(l.blockTimestamp) : null, _tx: l.transactionHash })));
  C.topic = (addr) => ethers.zeroPadValue(addr, 32);
  C.balance = (a) => rpc('eth_getBalance', [a, 'latest']).then(BigInt);
  C.now = () => rpc('eth_getBlockByNumber', ['latest', false]).then((b) => Number(b.timestamp));

  C.connect = async (pick) => {
    if (dev()) {
      C.account = pick || sessionStorage.getItem('violet-acct') || C.cfg.accounts[1].address;
      sessionStorage.setItem('violet-acct', C.account);
    } else {
      if (!window.ethereum) throw new Error('No wallet found in this browser');
      const [a] = await wallet('eth_requestAccounts');
      const want = '0x' + Number(C.cfg.chainId).toString(16);
      if ((await wallet('eth_chainId')) !== want) await wallet('wallet_switchEthereumChain', [{ chainId: want }]);
      C.account = ethers.getAddress(a);
    }
    paint();
    document.dispatchEvent(new CustomEvent('violet:account'));
    return C.account;
  };

  // ---- small UI: wallet button in the nav, test-chain note, messages
  let chip, menu;
  function paint() {
    if (!chip) return;
    const who = dev() && C.account ? (C.cfg.accounts.find((x) => x.address === C.account) || {}).name : '';
    chip.textContent = C.account ? (who ? who + ' · ' : '') + C.short(C.account) : 'Connect wallet';
  }
  function mount() {
    const cta = $('.nav .wrap > a.btn');
    chip = document.createElement('button'); chip.className = 'btn sm wallet'; chip.type = 'button';
    cta.before(chip);
    const nav = $('.nav nav'), link = document.createElement('a'); link.href = '/coin'; link.textContent = 'Coins';
    if (location.pathname.startsWith('/coin')) link.setAttribute('aria-current', 'page');
    nav.children[1].after(link);
    chip.addEventListener('click', async () => {
      if (!dev()) return C.connect().catch((e) => C.say(e.message, true));
      if (menu) { menu.remove(); menu = null; return; }
      menu = document.createElement('div'); menu.className = 'wallet-menu';
      menu.innerHTML = '<span>Test wallets · 100 test ETH each</span>' + C.cfg.accounts.map((a) => `<button data-a="${a.address}">${esc(a.name)} <i>${C.short(a.address)}</i></button>`).join('');
      chip.after(menu);
      menu.addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; C.connect(b.dataset.a); menu.remove(); menu = null; });
    });
    if (dev()) {
      const n = document.createElement('div'); n.className = 'devnote';
      n.innerHTML = '<i></i><span class="full">Local test chain. Real contracts, test ETH. Nothing here is on Ink.</span><span class="short">Test chain · test ETH only</span>';
      document.body.appendChild(n);
    }
    paint();
  }
  let toast;
  C.say = (text, bad) => {
    if (!toast) { toast = document.createElement('div'); toast.className = 'toast'; toast.setAttribute('role', 'status'); document.body.appendChild(toast); }
    toast.textContent = text; toast.classList.toggle('bad', !!bad); toast.classList.add('on');
    clearTimeout(toast._t); toast._t = setTimeout(() => toast.classList.remove('on'), bad ? 7000 : 4000);
  };
  // Runs a button's action once, shows progress on the button and any error as a message.
  C.act = (btn, label, fn) => btn.addEventListener('click', async () => {
    if (btn.disabled) return;
    const was = btn.textContent; btn.disabled = true; btn.textContent = label;
    try { await fn(); } catch (e) { C.say(e.message, true); } finally { btn.disabled = false; btn.textContent = was; }
  });

  C.ready = (async () => {
    const cfg = (C.cfg = await (await fetch('/api/chain')).json());
    if (cfg.mode === 'off') return cfg;
    await script('/vendor/ethers.umd.min.js');
    const abi = await (await fetch('/abi.json')).json();
    C.I = { pad: new ethers.Interface(abi.Violet), token: new ethers.Interface(abi.VioletToken), vault: new ethers.Interface(abi.VioletVault) };
    C.on = true;
    if (dev() && sessionStorage.getItem('violet-acct')) C.account = sessionStorage.getItem('violet-acct');
    mount();
    return cfg;
  })();
})();
