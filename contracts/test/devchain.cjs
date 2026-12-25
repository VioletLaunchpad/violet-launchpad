// A throwaway chain for trying the site end to end: the real contracts and the real Uniswap v4 PoolManager
// in an in-process EVM, with test wallets the node signs for. Nothing here touches Ink or real ETH.
const { Address, bytesToHex } = require('@ethereumjs/util');
const { ethers } = require('ethers');
const { chain } = require('./chain.cjs');
const lc = (a) => String(a).toLowerCase(), hx = (n) => '0x' + BigInt(n).toString(16);

exports.devchain = async () => {
  const t = await chain(), names = ['owner', 'treasury', 'ana', 'ben', 'cara', 'dio'], W = {}, by = {};
  for (const n of names) { W[n] = t.wallet(n); by[lc(W[n].address)] = W[n]; await t.fund(W[n].address, ethers.parseEther('100')); }
  const st = { block: 1, logs: [], rc: {}, tx: {}, time: { 1: Math.floor(Date.now() / 1000) } };
  const tick = () => { t.S.now = Math.max(t.S.now, Math.floor(Date.now() / 1000)); };   // the chain follows the wall clock
  t.S.now = 0; tick();
  async function mine(from, to, data, value) {
    const w = by[lc(from)]; if (!w) throw new Error('unknown account');
    tick();
    const r = await t.send(w, to, data || '0x', value);                               // throws with the revert reason
    const n = ++st.block, h = ethers.id('tx' + n + from), bh = ethers.id('b' + n); st.time[n] = t.S.now;
    const base = { transactionHash: h, transactionIndex: '0x0', blockHash: bh, blockNumber: hx(n) };
    const logs = r.receipt.logs.map((l, i) => ({ ...base, address: bytesToHex(l[0]), topics: l[1].map(bytesToHex), data: bytesToHex(l[2]), logIndex: hx(i), removed: false, blockTimestamp: hx(t.S.now) }));
    st.logs.push(...logs);
    st.tx[h] = { hash: h, from, to: to || null, value: hx(value || 0), input: data || '0x', blockNumber: hx(n), blockHash: bh };
    st.rc[h] = { ...base, from, to: to || null, contractAddress: r.createdAddress ? r.createdAddress.toString() : null, gasUsed: hx(r.totalGasSpent), cumulativeGasUsed: hx(r.totalGasSpent), effectiveGasPrice: '0x0', logs, status: '0x1', type: '0x2' };
    return h;
  }
  const dry = async (x) => {                                                           // runs a transaction and throws it away
    await t.vm.stateManager.checkpoint();
    try { tick(); const r = await t.send(by[lc(x.from)], x.to, x.data || x.input || '0x', BigInt(x.value || 0)); return { ret: bytesToHex(r.execResult.returnValue), gas: Number(r.totalGasSpent) }; }
    finally { await t.vm.stateManager.revert(); }
  };
  const match = (l, f) => {
    if (f.address && ![].concat(f.address).map(lc).includes(lc(l.address))) return false;
    const from = f.fromBlock && f.fromBlock !== 'earliest' ? BigInt(f.fromBlock) : 0n, to = f.toBlock && f.toBlock !== 'latest' ? BigInt(f.toBlock) : BigInt(st.block);
    if (BigInt(l.blockNumber) < from || BigInt(l.blockNumber) > to) return false;
    return (f.topics || []).every((want, i) => want == null || [].concat(want).map(lc).includes(lc(l.topics[i] || '')));
  };
  const M = {
    eth_chainId: () => '0x7a69', net_version: () => '31337', eth_blockNumber: () => hx(st.block), eth_gasPrice: () => '0x0', eth_maxPriorityFeePerGas: () => '0x0',
    eth_accounts: () => names.filter((n) => n !== 'treasury').map((n) => W[n].address), eth_requestAccounts: () => M.eth_accounts(),
    eth_getBalance: async (a) => hx(await t.balance(a)),
    eth_getCode: async (a) => bytesToHex(await t.vm.stateManager.getContractCode(Address.fromString(a))),
    eth_getBlockByNumber: (n) => { const k = n === 'latest' ? st.block : Number(n); return { number: hx(k), timestamp: hx(n === 'latest' ? Math.floor(Date.now() / 1000) : st.time[k] || t.S.now) }; },
    eth_getTransactionReceipt: (h) => st.rc[h] || null,
    eth_getTransactionByHash: (h) => st.tx[h] || null,
    eth_getLogs: (f) => st.logs.filter((l) => match(l, f)),
    eth_call: async (x) => { tick(); return x.from && by[lc(x.from)] && (x.value || x.dry) ? (await dry(x)).ret : t.view(x.to, x.data || x.input); },
    eth_estimateGas: async (x) => hx(by[lc(x.from)] ? (await dry(x)).gas + 50000 : 300000),
    eth_sendTransaction: (x) => mine(x.from, x.to, x.data || x.input, BigInt(x.value || 0)),
  };
  let line = Promise.resolve();                                                        // one request at a time: the chain has one state
  const rpc = (j) => line = line.catch(() => {}).then(async () => {
    try { if (!M[j.method]) throw new Error('method not supported: ' + j.method); return { jsonrpc: '2.0', id: j.id, result: await M[j.method](...(j.params || [])) }; }
    catch (e) { return { jsonrpc: '2.0', id: j.id, error: { code: e.revert ? 3 : -32000, message: (e.revert ? 'execution reverted: ' : '') + e.message } }; }
  });

  // PoolManager, launchpad, hook, then the VIOLET coin and its vault so every part of the flow can be tried
  const I = t.iface, own = W.owner.address;
  const made = async (name, args) => st.rc[await mine(own, null, t.out[name].bytecode + I[name].encodeDeploy(args).slice(2), 0n)].contractAddress;
  const pm = await made('PoolManager', [own]);
  const pad = await made('Violet', [pm, W.treasury.address]);
  const init = ethers.keccak256(t.out.VioletHook.bytecode + I.VioletHook.encodeDeploy([pm, pad]).slice(2));
  let salt; for (let i = 0; ; i++) { salt = ethers.zeroPadValue(ethers.toBeHex(i), 32); if ((BigInt(ethers.getCreate2Address(pad, salt, init)) & 0x3fffn) === 0x20ccn) break; }
  await mine(own, pad, I.Violet.encodeFunctionData('setHook', [salt]), 0n);
  const info = JSON.stringify({ d: 'The launchpad coin. Stake it to earn the holders\' share of every swap fee.' });
  const h = await mine(own, pad, I.Violet.encodeFunctionData('launch', ['Violet', 'VIOLET', info, 0, 0, 0]), ethers.parseEther('0.0005'));
  const violet = ethers.getAddress('0x' + st.rc[h].logs.find((l) => lc(l.address) === lc(pad) && l.topics[0] === I.Violet.getEvent('Launched').topicHash).topics[1].slice(26));
  const vault = await made('VioletVault', [violet]);
  await mine(own, pad, I.Violet.encodeFunctionData('setViolet', [violet, vault]), 0n);
  return { rpc, pad: ethers.getAddress(pad), vault: ethers.getAddress(vault), violet, accounts: names.filter((n) => n !== 'treasury').map((n) => ({ name: n, address: W[n].address })), t, W };
};
