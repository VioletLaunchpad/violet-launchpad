// node test/violet.test.cjs : the launchpad against the real Uniswap v4 PoolManager on an in-process chain.
const A = require('assert');
const { ethers } = require('ethers');
const { chain } = require('./chain.cjs');

const E = (n) => ethers.parseEther(String(n));
const f = (w) => Number(ethers.formatEther(w));
const DEAD = '0x000000000000000000000000000000000000dEaD';
const FEE = E('0.0005');
let passed = 0;
const ok = (c, m) => { A(c, m); passed++; console.log('PASS', m); };
const fails = async (p, re, m) => { try { await p; } catch (e) { A(e.revert, m + ' (expected a revert, got ' + e.message + ')'); A(re.test(e.message), m + ' (reverted with: ' + e.message + ')'); passed++; console.log('PASS', m); return; } A.fail(m + ' (did not revert)'); };
const near = (a, b, tol, m) => ok(Math.abs(a - b) <= tol, `${m} (${a} vs ${b})`);

const salts = {};
async function setup(t, hookNow = true) {
  const names = ['deployer', 'treasury', 'creator', 'alice', 'bob', 'carol', 'dave'];
  const w = Object.fromEntries(names.map((n) => [n, t.wallet(n)]));
  for (const n of names) await t.fund(w[n].address, E(1000));
  const pm = await t.deploy(w.deployer, 'PoolManager', [w.deployer.address]);
  const pad = await t.deploy(w.deployer, 'Violet', [pm.address, w.treasury.address]);
  const init = ethers.keccak256(t.out.VioletHook.bytecode + t.iface.VioletHook.encodeDeploy([pm.address, pad.address]).slice(2));
  let salt = salts[init];
  if (!salt) for (let i = 0; ; i++) { salt = ethers.zeroPadValue(ethers.toBeHex(i), 32); if ((BigInt(ethers.getCreate2Address(pad.address, salt, init)) & 0x3fffn) === 0x20ccn) break; }
  salts[init] = salt;
  if (hookNow) await pad.setHook(w.deployer, salt);
  const router = await t.deploy(w.deployer, 'Swapper', [pm.address]);
  return { ...w, pm, pad, salt, router };
}
async function launch(t, s, o = {}) {
  const r = await s.pad.launch(o.from || s.creator, o.name || 'Morning Star', o.sym || 'STAR', o.info || '{"d":"hello"}', o.lock || 0, o.route || 0, 0, { value: FEE + (o.buy || 0n) });
  const ev = s.pad.logs(r).find((l) => l.name === 'Launched');
  const tok = t.at('VioletToken', ev.args.token); tok.ev = ev.args; return tok;
}
const trade = (pad, r) => pad.logs(r).find((l) => l.name === 'Trade').args;
// every wei the launchpad holds must be booked to somebody
async function solvent(t, s, toks, people, m) {
  let sum = (await s.pad.stakerPot()) + (await s.pad.violetPot());
  for (const k of toks) sum += await s.pad.burnPot(k.address);
  for (const p of people) sum += await s.pad.owed(p.address);
  ok((await t.balance(s.pad.address)) + (await s.pad.uncashed()) === sum, m + ': the launchpad holds exactly what it owes (' + f(sum) + ' ETH)');
}

(async () => {
  // ------------------------------------------------------------------ setup and launch rules
  {
    const t = await chain(); const s = await setup(t, false);
    await fails(s.pad.launch(s.creator, 'X', 'X', '', 0, 0, 0, { value: FEE }), /not open yet/, 'nobody can launch before the hook is set');
    await fails(s.pad.setHook(s.alice, s.salt), /owner only/, 'only the owner sets the hook');
    await fails(s.pad.setHook(s.deployer, ethers.ZeroHash), /wrong hook address/, 'a hook without the right permission bits is refused');
    await s.pad.setHook(s.deployer, s.salt);
    await fails(s.pad.setHook(s.deployer, s.salt), /already set/, 'the hook can be set only once');
    await fails(s.pad.launch(s.creator, '', 'X', '', 0, 0, 0, { value: FEE }), /name 1-32/, 'empty name refused');
    await fails(s.pad.launch(s.creator, 'Name', 'TOOLONGTICK', '', 0, 0, 0, { value: FEE }), /ticker 1-10/, 'ticker over 10 characters refused');
    await fails(s.pad.launch(s.creator, 'Name', 'OK', 'x'.repeat(1201), 0, 0, 0, { value: FEE }), /info too long/, 'info over 1200 bytes refused');
    await fails(s.pad.launch(s.creator, 'Name', 'OK', '', 731, 0, 0, { value: FEE }), /bad settings/, 'lock over 730 days refused');
    await fails(s.pad.launch(s.creator, 'Name', 'OK', '', 0, 3, 0, { value: FEE }), /bad settings/, 'unknown fee route refused');
    await fails(s.pad.launch(s.creator, 'Name', 'OK', '', 0, 0, 0, { value: FEE - 1n }), /launch fee/, 'launch without the fee refused');
    const tok = await launch(t, s);
    ok((await tok.totalSupply()) === E(1e9), 'supply is 1,000,000,000');
    const inPool = await tok.balanceOf(s.pm.address), dust = await tok.balanceOf(DEAD);
    ok(inPool + dust === E(1e9) && dust < 10n ** 6n, 'the whole supply is in the pool (dust burned: ' + dust + ' wei)');
    ok((await tok.balanceOf(s.pad.address)) === 0n && (await tok.balanceOf(s.creator.address)) === 0n, 'neither the launchpad nor the creator holds any coin');
    ok((await s.pad.owed(s.treasury.address)) === FEE, 'the launch fee is booked to the treasury');
    const c = await s.pad.coins(tok.address);
    ok(c.creator === s.creator.address && Number(c.launched) === t.S.now, 'creator and launch time recorded');
    const sl = await s.pad.slot(tok.address);
    ok(Number(sl.tick) === 203200, 'the pool opens at the start price');
    // nobody else can open a pool on the hook, or take the liquidity
    const bad = await t.deploy(s.alice, 'Intruder', []);
    const fake = await t.deploy(s.alice, 'VioletToken', ['Fake', 'FAKE', E(1)]);
    const key = await s.pad.poolKey(fake.address);
    await fails(bad.open(s.alice, s.pm.address, [...key]), /./, 'an outsider cannot open a pool on the Violet hook');
    await fails(bad.pull(s.alice, s.pm.address, [...(await s.pad.poolKey(tok.address))], c.liquidity), /./, 'an outsider cannot pull the liquidity');
    ok(!t.iface.Violet.fragments.some((x) => x.type === 'function' && /remove|pull|rescue|sweep|migrate/i.test(x.name)), 'the launchpad has no function that removes liquidity');
  }

  // ------------------------------------------------------------------ creator buy, cap and lock
  {
    const t = await chain(); const s = await setup(t);
    await fails(s.pad.launch(s.creator, 'Big', 'BIG', '', 0, 0, 0, { value: FEE + E(0.06) }), /outside its limits/, 'a creator buy over 2.5% of supply is refused');
    const before = await t.balance(s.creator.address);
    const tok = await launch(t, s, { buy: E(0.02), lock: 30 });
    const got = tok.ev.creatorCoins;
    ok(got > 0n && got <= E(25e6), 'creator buy filled inside the cap: ' + f(got).toFixed(0) + ' coins (' + (f(got) / 1e7).toFixed(2) + '%)');
    ok(before - (await t.balance(s.creator.address)) === FEE + E(0.02), 'the creator paid the launch fee and the buy, nothing else');
    ok((await s.pad.coins(tok.address)).locked === got && (await tok.balanceOf(s.pad.address)) === got, 'the locked buy is held by the launchpad');
    ok((await s.pad.burnPot(tok.address)) === 0n && (await s.pad.stakerPot()) === 0n, 'the creator buy pays no tax and no fee');
    await fails(s.pad.unlock(s.creator, tok.address), /still locked/, 'the creator cannot take the buy before the lock ends');
    t.S.now += 30 * 86400 - 1;
    await fails(s.pad.unlock(s.creator, tok.address), /still locked/, 'still locked one second before the end');
    t.S.now += 1;
    await fails(s.pad.unlock(s.alice, tok.address), /creator only/, 'nobody else can unlock it');
    await s.pad.unlock(s.creator, tok.address);
    ok((await tok.balanceOf(s.creator.address)) === got, 'after the lock the creator receives exactly the coins bought');
    await fails(s.pad.unlock(s.creator, tok.address), /still locked/, 'it cannot be unlocked twice');
    const t2 = await launch(t, s, { buy: E(0.01), sym: 'NOW' });
    ok((await t2.balanceOf(s.creator.address)) === t2.ev.creatorCoins, 'with no lock the creator buy is sent at once');
  }

  // ------------------------------------------------------------------ the opening window
  {
    const t = await chain(); const s = await setup(t);
    const tok = await launch(t, s);
    ok(Number(await s.pad.taxBps(tok.address)) === 9000, 'tax is 90% in the launch second');
    let r = await s.pad.buy(s.alice, tok.address, 0, { value: E(1) }); let x = trade(s.pad, r);
    ok(x.fee === E(0.01) && x.tax === E(0.9), 'a 1 ETH buy at second 0 pays 0.01 fee and 0.9 tax');
    ok(x.eth === E(0.09), 'only 0.09 ETH of it reaches the pool');
    ok((await s.pad.burnPot(tok.address)) === E(0.9), 'the whole tax waits to buy the coin back');
    await fails(s.pad.burn(s.bob, tok.address), /window still open/, 'the buyback cannot run inside the window');
    t.S.now += 5;
    ok(Number(await s.pad.taxBps(tok.address)) === 4500, 'tax is 45% at second 5');
    r = await s.pad.buy(s.bob, tok.address, 0, { value: E(1) }); x = trade(s.pad, r);
    ok(x.tax === E(0.45), 'a 1 ETH buy at second 5 pays 0.45 tax');
    await tok.approve(s.alice, s.pad.address, ethers.MaxUint256);
    r = await s.pad.sell(s.alice, tok.address, (await tok.balanceOf(s.alice.address)) / 2n, 0); x = trade(s.pad, r);
    ok(x.tax === 0n && x.fee === x.eth / 100n, 'a sell inside the window pays the 1% fee and no tax');
    t.S.now += 4;
    ok(Number(await s.pad.taxBps(tok.address)) === 900, 'tax is 9% at second 9');
    t.S.now += 1;
    ok(Number(await s.pad.taxBps(tok.address)) === 0, 'tax is 0 at second 10');
    r = await s.pad.buy(s.carol, tok.address, 0, { value: E(1) }); x = trade(s.pad, r);
    ok(x.tax === 0n && x.fee === E(0.01) && x.eth === E(0.99), 'after the window a buy pays only the 1% fee');
    // the buyback
    const pot = await s.pad.burnPot(tok.address), deadBefore = await tok.balanceOf(DEAD);
    r = await s.pad.burn(s.dave, tok.address);
    const b = s.pad.logs(r).find((l) => l.name === 'Burn').args;
    ok(b.eth === pot && (await s.pad.burnPot(tok.address)) === 0n, 'anyone can run the buyback; it spends the whole pot (' + f(pot) + ' ETH)');
    ok((await tok.balanceOf(DEAD)) - deadBefore === b.coins && b.coins > 0n, 'the coins bought go to the dead address: ' + f(b.coins).toFixed(0));
    await fails(s.pad.burn(s.dave, tok.address), /nothing to burn/, 'an empty pot cannot be burned');
    await solvent(t, s, [tok], [s.treasury, s.creator], 'after the window');
  }

  // ------------------------------------------------------------------ where the 1% goes
  for (const route of [0, 1, 2]) {
    const t = await chain(); const s = await setup(t);
    const tok = await launch(t, s, { route }); t.S.now += 20;
    await s.pad.buy(s.alice, tok.address, 0, { value: E(2) });
    const fee = E(0.02), cr = fee / 2n;
    const exp = route === 0 ? [cr, 0n] : route === 1 ? [cr / 2n, cr / 2n] : [0n, cr];
    ok((await s.pad.owed(s.creator.address)) === exp[0] && (await s.pad.burnPot(tok.address)) === exp[1], `route ${route}: creator gets ${f(exp[0])} ETH, ${f(exp[1])} ETH goes to burn the coin`);
    ok((await s.pad.stakerPot()) === fee / 4n, `route ${route}: 25% of the fee for VIOLET stakers`);
    ok((await s.pad.violetPot()) === fee * 15n / 100n, `route ${route}: 15% of the fee for the VIOLET buyback`);
    ok((await s.pad.owed(s.treasury.address)) === FEE + fee / 10n, `route ${route}: 10% of the fee for the protocol`);
    await solvent(t, s, [tok], [s.treasury, s.creator], `route ${route}`);
    if (route === 0) {
      const b = await t.balance(s.creator.address);
      await s.pad.withdraw(s.creator);
      ok((await t.balance(s.creator.address)) - b === cr && (await s.pad.owed(s.creator.address)) === 0n, 'the creator withdraws the fee share');
      await fails(s.pad.withdraw(s.creator), /nothing owed/, 'nothing to withdraw twice');
      await fails(s.pad.collect(s.alice, tok.address, true, 1, 1, E(1), 0), /hook only/, 'only the hook can book fees');
    }
  }

  // ------------------------------------------------------------------ any router pays the same
  {
    const t = await chain(); const s = await setup(t);
    const tok = await launch(t, s); t.S.now += 20;
    const key = [...(await s.pad.poolKey(tok.address))];
    const pot = async () => (await s.pad.stakerPot()) * 4n;     // the stakers' quarter tells the fee taken so far
    let b = await t.balance(s.alice.address), p0 = await pot();
    await s.router.swap(s.alice, key, true, -E(1), { value: E(1) });
    ok(b - (await t.balance(s.alice.address)) === E(1) && (await pot()) - p0 === E(0.01), 'outside router, exact-in buy: pays 1 ETH, 0.01 of it is the fee');
    const have = await tok.balanceOf(s.alice.address); ok(have > 0n, 'the buyer received coins: ' + f(have).toFixed(0));
    b = await t.balance(s.bob.address); p0 = await pot();
    await s.router.swap(s.bob, key, true, E(1e6), { value: E(5) });
    const paid = b - (await t.balance(s.bob.address)), fee = (await pot()) - p0;
    ok((await tok.balanceOf(s.bob.address)) === E(1e6), 'outside router, exact-out buy: receives exactly 1,000,000 coins');
    near(f(fee) / f(paid - fee), 0.01, 1e-9, 'exact-out buy: fee is 1% on top of what the pool took');
    await tok.approve(s.alice, s.router.address, ethers.MaxUint256);
    b = await t.balance(s.alice.address); p0 = await pot();
    await s.router.swap(s.alice, key, false, -(have / 2n));
    const got = (await t.balance(s.alice.address)) - b, fee2 = (await pot()) - p0;
    near(f(fee2) / f(got + fee2), 0.01, 1e-9, 'outside router, exact-in sell: 1% of the ETH out is the fee');
    b = await t.balance(s.alice.address); p0 = await pot();
    await s.router.swap(s.alice, key, false, E(0.1));
    ok((await t.balance(s.alice.address)) - b === E(0.1) && (await pot()) - p0 === E(0.001), 'outside router, exact-out sell: receives exactly 0.1 ETH, fee 0.001');
    await solvent(t, s, [tok], [s.treasury, s.creator], 'after four router shapes');
    // a router buy inside the window is taxed too
    const t2 = await launch(t, s, { sym: 'SNIPE' });
    const k2 = [...(await s.pad.poolKey(t2.address))];
    await s.router.swap(s.dave, k2, true, -E(1), { value: E(1) });
    ok((await s.pad.burnPot(t2.address)) === E(0.9), 'a sniper using its own router at second 0 still pays the 90% tax');
    const sniped = await t2.balanceOf(s.dave.address);
    const t3 = await launch(t, s, { sym: 'CALM' }); t.S.now += 20;
    await s.router.swap(s.carol, [...(await s.pad.poolKey(t3.address))], true, -E(1), { value: E(1) });
    const calm = await t3.balanceOf(s.carol.address);
    ok(calm > sniped * 5n, 'the sniper got ' + (f(sniped) / 1e7).toFixed(1) + '% of supply for 1 ETH; the same first buy after the window gets ' + (f(calm) / 1e7).toFixed(1) + '%');
  }

  // ------------------------------------------------------------------ price, slippage, re-entry
  {
    const t = await chain(); const s = await setup(t);
    const tok = await launch(t, s); t.S.now += 20;
    await fails(s.pad.buy(s.alice, tok.address, E(1e9), { value: E(1) }), /price moved/, 'a buy below the minimum out is refused');
    await fails(s.pad.buy(s.alice, tok.address, 0), /send ETH/, 'a buy with no ETH is refused');
    await fails(s.pad.buy(s.alice, s.alice.address, 0, { value: E(1) }), /unknown coin/, 'an unknown coin cannot be bought');
    {
      const dead0 = await tok.balanceOf(DEAD), mine0 = await tok.balanceOf(s.bob.address), eth0 = await t.balance(s.bob.address), fee0 = await s.pad.stakerPot();
      const x = trade(s.pad, await s.pad.buyFor(s.bob, tok.address, DEAD, 0, { value: E(0.5) }));
      ok((await tok.balanceOf(DEAD)) - dead0 === x.coins && x.coins > 0n, 'buyFor with the dead address: every coin bought is burned in the same transaction (' + f(x.coins).toFixed(0) + ')');
      ok((await tok.balanceOf(s.bob.address)) === mine0, 'buyFor: none of the coins reach the buyer');
      ok(eth0 - (await t.balance(s.bob.address)) === E(0.5) && ((await s.pad.stakerPot()) - fee0) * 4n === E(0.005), 'buyFor: the buyer pays 0.5 ETH and the usual 1% fee is charged');
      await fails(s.pad.buyFor(s.bob, tok.address, '0x0000000000000000000000000000000000000000', 0, { value: E(0.1) }), /bad receiver/, 'buyFor refuses the zero address');
      await fails(s.pad.buyFor(s.bob, tok.address, s.pad.address, 0, { value: E(0.1) }), /bad receiver/, 'buyFor refuses the launchpad itself as receiver');
      await fails(s.pad.buyFor(s.bob, tok.address, DEAD, E(1e9), { value: E(0.1) }), /price moved/, 'buyFor keeps the minimum-out guard');
    }
    const p0 = (await s.pad.slot(tok.address)).sqrtPriceX96;
    await s.pad.buy(s.alice, tok.address, 0, { value: E(1) });
    const p1 = (await s.pad.slot(tok.address)).sqrtPriceX96;
    ok(p1 < p0, 'buying moves the price up (fewer coins per ETH)');
    await tok.approve(s.alice, s.pad.address, ethers.MaxUint256);
    await fails(s.pad.sell(s.alice, tok.address, E(1000), E(10)), /price moved/, 'a sell below the minimum ETH is refused');
    const bal = await tok.balanceOf(s.alice.address), b = await t.balance(s.alice.address);
    await s.pad.sell(s.alice, tok.address, bal, 0);
    const back = (await t.balance(s.alice.address)) - b;
    near(f(back), 0.99 * 0.99, 1e-6, 'buy 1 ETH then sell everything returns 1 ETH less the two 1% fees');
    ok((await s.pad.slot(tok.address)).sqrtPriceX96 >= p0 - 10n ** 9n, 'the price is back at the start: it can never go below it');
    const g = await t.deploy(s.bob, 'Greedy', [s.pad.address]);
    await g.go(s.bob, tok.address, { value: E(1) });
    ok(Number(await g.tries()) === 1, 'a trader that re-enters on payout is refused and the trade still completes');
    await solvent(t, s, [tok], [s.treasury, s.creator], 'after re-entry attempt');
  }

  // ------------------------------------------------------------------ VIOLET: stakers and buyback
  {
    const t = await chain(); const s = await setup(t);
    const vio = await launch(t, s, { from: s.deployer, name: 'Violet', sym: 'VIOLET' });
    const tok = await launch(t, s); t.S.now += 20;
    await fails(s.pad.distribute(s.alice), /VIOLET not set/, 'nothing is distributed before VIOLET is named');
    const vault = await t.deploy(s.deployer, 'VioletVault', [vio.address]);
    const other = await t.deploy(s.deployer, 'VioletVault', [tok.address]);
    await fails(s.pad.setViolet(s.alice, vio.address, vault.address), /owner only/, 'only the owner names VIOLET');
    await fails(s.pad.setViolet(s.deployer, s.alice.address, vault.address), /unknown coin/, 'VIOLET must be a coin launched here');
    await fails(s.pad.setViolet(s.deployer, vio.address, other.address), /vault of another coin/, 'the vault must be for that coin');
    await s.pad.setViolet(s.deployer, vio.address, vault.address);
    await fails(s.pad.setViolet(s.deployer, tok.address, other.address), /already set/, 'VIOLET can be named only once');
    // alice and bob buy VIOLET and stake 3:1
    await s.pad.buy(s.alice, vio.address, 0, { value: E(0.3) });
    await s.pad.buy(s.bob, vio.address, 0, { value: E(0.3) });
    const unit = (await vio.balanceOf(s.bob.address)) / 4n;
    await vio.approve(s.alice, vault.address, ethers.MaxUint256); await vio.approve(s.bob, vault.address, ethers.MaxUint256);
    await vault.stake(s.alice, unit * 3n); await vault.stake(s.bob, unit);
    await s.pad.distribute(s.carol);                           // clears what the VIOLET buys themselves produced
    const a0 = await vault.earned(s.alice.address), b0 = await vault.earned(s.bob.address);
    // trading on another coin pays them
    await s.pad.buy(s.carol, tok.address, 0, { value: E(10) });
    const sp = await s.pad.stakerPot(), vp = await s.pad.violetPot();
    ok(sp === E(0.025) && vp === E(0.015), '10 ETH of trading leaves 0.025 for stakers and 0.015 for the buyback');
    const deadBefore = await vio.balanceOf(DEAD);
    await s.pad.distribute(s.dave);
    const a1 = (await vault.earned(s.alice.address)) - a0, b1 = (await vault.earned(s.bob.address)) - b0;
    near(f(a1), 0.01875, 1e-12, 'the staker with 3/4 of the stake earned 3/4 of it');
    near(f(b1), 0.00625, 1e-12, 'the staker with 1/4 of the stake earned 1/4 of it');
    ok((await vio.balanceOf(DEAD)) > deadBefore, 'the buyback bought VIOLET and burned it: ' + f((await vio.balanceOf(DEAD)) - deadBefore).toFixed(0));
    ok((await s.pad.stakerPot()) === 0n && (await s.pad.violetPot()) === 0n, 'both pots are empty after distributing');
    await fails(s.pad.distribute(s.dave), /nothing to distribute/, 'nothing to distribute twice');
    const bal = await t.balance(s.alice.address), owedA = await vault.earned(s.alice.address);
    await vault.claim(s.alice);
    ok((await t.balance(s.alice.address)) - bal === owedA && (await vault.earned(s.alice.address)) === 0n, 'a staker claims the ETH earned');
    await fails(vault.claim(s.alice), /nothing earned/, 'nothing to claim twice');
    await vault.unstake(s.alice, unit * 3n);
    ok((await vio.balanceOf(s.alice.address)) >= unit * 3n && (await vault.staked(s.alice.address)) === 0n, 'unstaking returns the coins');
    await fails(vault.unstake(s.alice, 1), /not staked/, 'cannot unstake more than staked');
    await s.pad.buy(s.carol, tok.address, 0, { value: E(4) }); await s.pad.distribute(s.dave);
    near(f((await vault.earned(s.bob.address)) - b0 - b1), 0.01, 1e-12, 'the remaining staker now earns the whole share');
    ok((await t.balance(vault.address)) >= await vault.earned(s.bob.address), 'the vault holds enough ETH for everything earned');
    await solvent(t, s, [tok, vio], [s.treasury, s.creator, s.deployer], 'after distributing');
    // ownership
    await fails(s.pad.setTreasury(s.alice, s.alice.address), /owner only/, 'only the owner moves the treasury');
    await s.pad.setOwner(s.deployer, s.alice.address);
    await fails(s.pad.setTreasury(s.deployer, s.bob.address), /owner only/, 'the old owner has no rights after handing over');
  }

  console.log('\n' + passed + ' checks passed');
  const g = require('./chain.cjs');
})().catch((e) => { console.error('FAIL', e.message); process.exit(1); });
