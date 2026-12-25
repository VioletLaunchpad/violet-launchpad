// Violet — shared behaviour: intro, nav, reveals, hero plate, live Ink tape.
(() => {
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const root = document.documentElement;

  /* ---------- formatting (shared with page scripts) ---------- */
  const usd = (n, d = 2) => {
    if (n == null || !isFinite(n)) return '—';
    const a = Math.abs(n);
    if (a >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (a >= 1e6) return '$' + (n / 1e6).toFixed(2) + 'M';
    if (a >= 1e3) return '$' + (n / 1e3).toFixed(a >= 1e5 ? 0 : 1) + 'K';
    return '$' + n.toFixed(d);
  };
  const price = (n) => {
    if (n == null || !isFinite(n)) return '—';
    if (n >= 1) return '$' + n.toLocaleString('en-US', { maximumFractionDigits: 2 });
    if (n >= 0.01) return '$' + n.toFixed(4);
    const z = Math.max(0, -Math.floor(Math.log10(n)) - 1);
    return '$' + n.toFixed(Math.min(z + 4, 12));
  };
  const pct = (n) => (n == null || !isFinite(n) ? '—' : (n > 0 ? '+' : '') + n.toFixed(Math.abs(n) >= 100 ? 0 : 1) + '%');
  const age = (iso) => {
    if (!iso) return '—';
    const s = (Date.now() - new Date(iso).getTime()) / 1000;
    if (s < 3600) return Math.max(1, Math.round(s / 60)) + 'm';
    if (s < 86400) return Math.round(s / 3600) + 'h';
    if (s < 86400 * 60) return Math.round(s / 86400) + 'd';
    return Math.round(s / (86400 * 30)) + 'mo';
  };
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const hue = (s) => { let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) % 360; return h; };
  window.Violet = { usd, price, pct, age, esc, hue, $, $$ };

  /* ---------- intro + first paint ---------- */
  const intro = $('.intro');
  const start = () => {
    root.classList.add('ready');
    if (intro) intro.classList.add('done');
  };
  if (intro && !still && !sessionStorage.getItem('violet-seen')) {
    sessionStorage.setItem('violet-seen', '1');
    setTimeout(start, 1150);
  } else {
    if (intro) intro.remove();
    requestAnimationFrame(() => requestAnimationFrame(start));
  }

  /* ---------- nav ---------- */
  const nav = $('.nav');
  if (nav) {
    const onScroll = () => nav.classList.toggle('stuck', scrollY > 24);
    onScroll();
    addEventListener('scroll', onScroll, { passive: true });
    const burger = $('.burger', nav);
    burger?.addEventListener('click', () => {
      const open = nav.classList.toggle('open');
      burger.setAttribute('aria-expanded', String(open));
    });
    $$('nav a', nav).forEach((a) => a.addEventListener('click', () => nav.classList.remove('open')));
  }

  /* ---------- page change fallback where view transitions are missing ---------- */
  // A cross-page transition the browser abandons (a redirect, a quick second click) rejects its promises; that is not an error.
  for (const ev of ['pageswap', 'pagereveal']) addEventListener(ev, (e) => { const vt = e.viewTransition; if (vt) { vt.ready.catch(() => {}); vt.finished.catch(() => {}); if (vt.updateCallbackDone) vt.updateCallbackDone.catch(() => {}); } });

  if (!('CSSViewTransitionRule' in window) && !still) {
    const veil = document.createElement('div');
    veil.className = 'veil';
    document.body.append(veil);
    document.addEventListener('click', (e) => {
      const a = e.target.closest('a[href]');
      if (!a || e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || a.target) return;
      const to = new URL(a.href, location.href);
      if (to.origin !== location.origin || to.pathname === location.pathname) return;
      e.preventDefault();
      veil.classList.add('on');
      setTimeout(() => { location.href = a.href; }, 260);
    });
    addEventListener('pageshow', () => veil.classList.remove('on'));
  }

  /* ---------- reveals ---------- */
  const io = new IntersectionObserver((entries) => {
    for (const en of entries) if (en.isIntersecting) { en.target.classList.add('in'); io.unobserve(en.target); }
  }, { threshold: 0.14, rootMargin: '0px 0px -6% 0px' });
  $$('.reveal').forEach((el) => io.observe(el));

  /* ---------- section headings rise word by word ---------- */
  if (!still) {
    const wio = new IntersectionObserver((entries) => {
      for (const en of entries) if (en.isIntersecting) { en.target.classList.add('go'); wio.unobserve(en.target); }
    }, { threshold: 0.3 });
    $$('section.block h2, .closing h2, .page-head h1').forEach((h) => {
      if (h.children.length) return;                       // plain text headings only
      const words = h.textContent.trim().split(/\s+/);
      h.setAttribute('aria-label', h.textContent.trim());
      h.textContent = '';
      words.forEach((w, i) => {
        const o = document.createElement('span'); o.className = 'w'; o.setAttribute('aria-hidden', 'true');
        const inner = document.createElement('i'); inner.textContent = w; inner.style.transitionDelay = (i * 0.045).toFixed(3) + 's';
        o.appendChild(inner); h.appendChild(o); h.appendChild(document.createTextNode(' '));
      });
      h.classList.add('words');
      const p = h.closest('.reveal'); if (p) p.classList.add('plain');
      wio.observe(h);
    });
  }

  /* ---------- section rules draw in ---------- */
  if (!still) {
    const rio = new IntersectionObserver((entries) => {
      for (const en of entries) if (en.isIntersecting) { en.target.classList.add('seen'); rio.unobserve(en.target); }
    }, { threshold: 0.05 });
    $$('section.block').forEach((sct) => rio.observe(sct));
  } else $$('section.block').forEach((sct) => sct.classList.add('seen'));

  /* ---------- cards lean a little toward the pointer ---------- */
  if (!still && matchMedia('(hover: hover)').matches) {
    $$('.card.step, .bento .card').forEach((c) => {
      c.addEventListener('pointermove', (e) => {
        const r = c.getBoundingClientRect();
        const x = (e.clientX - r.left) / r.width - 0.5, y = (e.clientY - r.top) / r.height - 0.5;
        c.style.setProperty('--rx', (-y * 5).toFixed(2) + 'deg');
        c.style.setProperty('--ry', (x * 6).toFixed(2) + 'deg');
      }, { passive: true });
      c.addEventListener('pointerleave', () => { c.style.setProperty('--rx', '0deg'); c.style.setProperty('--ry', '0deg'); });
    });
  }

  /* ---------- pointer light on cards ---------- */
  document.addEventListener('pointermove', (e) => {
    const c = e.target.closest?.('.card');
    if (!c) return;
    const r = c.getBoundingClientRect();
    c.style.setProperty('--mx', e.clientX - r.left + 'px');
    c.style.setProperty('--my', e.clientY - r.top + 'px');
  }, { passive: true });

  /* ---------- hero: one WebGL scene — flowing chrome plate + refracting glass star ---------- */
  const hero = $('.hero');
  const canvas = $('.hero-bg canvas');
  const stage = $('.stage');
  const pointer = { x: 0.5, y: 0.5, tx: 0.5, ty: 0.5 };
  if (hero) {
    hero.addEventListener('pointermove', (e) => {
      const r = hero.getBoundingClientRect();
      pointer.tx = (e.clientX - r.left) / r.width;
      pointer.ty = (e.clientY - r.top) / r.height;
    }, { passive: true });
    hero.addEventListener('pointerleave', () => { pointer.tx = 0.5; pointer.ty = 0.5; });
  }

  const tilt = $('.stage .tilt');
  const copy = $('.hero .wrap > div');
  let heroVisible = true;
  if (hero) new IntersectionObserver(([en]) => { heroVisible = en.isIntersecting; }, { threshold: 0 }).observe(hero);

  let draw = null;
  if (canvas && stage && !still) {
    const gl = canvas.getContext('webgl', { antialias: false, alpha: false, powerPreference: 'high-performance' });
    if (gl) {
      const vs = 'attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}';
      const fs = `
precision highp float;
uniform sampler2D tex; uniform sampler2D star;
uniform vec2 res; uniform vec2 img; uniform float t; uniform vec2 m;
uniform vec3 st;      // star centre x, y (px from top-left) and half size (px)
uniform vec3 rot;     // star rotation x, y, z (radians)
uniform float ap;     // 0..1 entrance
uniform float mob;    // 1 on narrow screens

float lum(vec3 c){ return dot(c, vec3(.299,.587,.114)); }

vec3 plate(vec2 uv){
  float ra = res.x / res.y, ia = img.x / img.y;
  vec2 p = uv;
  if (ra > ia) p.y = (uv.y - .5) * (ia / ra) + .5;       // wide screen: crop top/bottom
  else p.x = 1. - (1. - uv.x) * (ra / ia);                 // tall screen: keep the chrome side
  p = (p - .5) * .955 + .5;
  p += (m - .5) * vec2(-.012, -.008);
  float w = lum(texture2D(tex, p).rgb);                    // only the metal moves, black stays black
  vec2 d = vec2(
    sin(p.y * 7.0 + t * .42) + .6 * sin(p.x * 11.0 - t * .31 + p.y * 3.0),
    cos(p.x * 6.0 + t * .36) + .6 * cos(p.y * 9.0 + t * .27 - p.x * 2.0));
  vec2 q = p + d * (.0035 + .010 * w);
  vec3 c = texture2D(tex, q).rgb;
  float l = lum(c);
  float sh = max(sin((q.x * 1.3 + q.y * .9) * 3.2 - t * .55), 0.);
  sh *= sh; sh *= sh; sh *= sh; sh *= sh;
  c += sh * l * vec3(.62, .48, 1.) * .55;                  // travelling sheen
  float near = 1. - smoothstep(0., .55, distance(uv, m));
  c += near * l * vec3(.30, .20, .55) * .35;               // light follows the pointer
  return c;
}

float shade(vec2 uv){                                       // how far the plate sinks into the page colour
  if (mob > .5) {
    if (uv.y < .34) return mix(.50, .25, uv.y / .34);
    if (uv.y < .62) return mix(.25, .82, (uv.y - .34) / .28);
    return mix(.82, 1., (uv.y - .62) / .38);
  }
  float a1 = uv.y < .22 ? mix(.55, 0., uv.y / .22) : (uv.y > .62 ? (uv.y - .62) / .38 : 0.);
  float a2 = uv.x < .42 ? mix(.86, .40, uv.x / .42) : (uv.x < .70 ? mix(.40, 0., (uv.x - .42) / .28) : 0.);
  return 1. - (1. - a1) * (1. - a2);
}

vec3 turn(vec3 p){
  float cx = cos(rot.x), sx = sin(rot.x), cy = cos(rot.y), sy = sin(rot.y), cz = cos(rot.z), sz = sin(rot.z);
  p = vec3(p.x * cz - p.y * sz, p.x * sz + p.y * cz, p.z);
  p = vec3(p.x, p.y * cx - p.z * sx, p.y * sx + p.z * cx);
  p = vec3(p.x * cy + p.z * sy, p.y, -p.x * sy + p.z * cy);
  return p;
}

float sa(vec2 uv){ vec3 c = texture2D(star, uv).rgb; return max(c.r, max(c.g, c.b)); }

void main(){
  vec2 px = vec2(gl_FragCoord.x, res.y - gl_FragCoord.y);
  vec2 uv = px / res;
  const vec3 PAGE = vec3(.0275, .0235, .0431);

  // where this pixel lands on the star's plane (ray through a tilted quad, with perspective)
  vec2 s = (px - st.xy) / st.z; s.y = -s.y;
  const float D = 3.6;
  vec3 O = vec3(0., 0., D), R = normalize(vec3(s, -D));
  vec3 U = turn(vec3(1., 0., 0.)), V = turn(vec3(0., 1., 0.)), N = turn(vec3(0., 0., 1.));
  vec3 P = O - R * (dot(O, N) / dot(R, N));
  float grow = mix(.72, 1., ap);
  vec2 q = vec2(dot(P, U), dot(P, V)) / grow;
  vec2 suv = vec2(q.x, -q.y) * .5 + .5;
  float inside = step(0., suv.x) * step(suv.x, 1.) * step(0., suv.y) * step(suv.y, 1.) * step(.0005, ap);

  vec3 light = vec3(0.); float a = 0.; vec2 g = vec2(0.);
  if (inside > .5) {
    light = texture2D(star, suv).rgb;
    a = max(light.r, max(light.g, light.b));
    float e = .0042;
    g = vec2(sa(suv + vec2(e, 0.)) - sa(suv - vec2(e, 0.)), sa(suv + vec2(0., e)) - sa(suv - vec2(0., e)));
  }
  float body = smoothstep(.03, .26, a) * ap;

  vec3 base = plate(uv);
  if (body > .01) {                                         // the glass bends the plate behind it, a little more for blue
    vec2 off = g * .075;
    vec3 rf = vec3(plate(uv + off).r, plate(uv + off * 1.22).g, plate(uv + off * 1.45).b);
    base = mix(base, rf * vec3(.74, .64, .98), body * .92);
  }
  base = mix(base, PAGE, shade(uv) * (1. - body * .55));

  float halo = exp(-dot(q, q) * 2.1) * ap;                 // soft violet air around the star
  halo *= .82 + .18 * sin(t * .95);
  vec3 col = base + vec3(.36, .20, .92) * halo * .30 * (1. - body * .6);

  col += light * ap;                                        // the glass's own light

  vec3 n3 = normalize(vec3(-g * 5.5, 1.));                 // highlight that answers the pointer
  vec3 L = normalize(vec3((m.x - .5) * 1.9, (m.y - .5) * 1.9, .62));
  float sp = max(dot(n3, L), .0001);
  sp = pow(sp, 26.);
  col += sp * body * vec3(.92, .86, 1.) * .42;

  float ph = fract(t * .115);                               // a slow glint crossing the glass
  float bx = (q.x * .78 + q.y * .32) * .5 + .5;
  float sw = smoothstep(.10, 0., abs(bx - (ph * 2.4 - .7)));
  col += sw * a * ap * vec3(1., .96, 1.) * .38;

  gl_FragColor = vec4(col, 1.);
}`;
      const sh = (type, src) => {
        const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) console.warn('violet shader:', gl.getShaderInfoLog(s));
        return s;
      };
      const prog = gl.createProgram();
      gl.attachShader(prog, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(prog);
      if (gl.getProgramParameter(prog, gl.LINK_STATUS)) {
        gl.useProgram(prog);
        gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
        const loc = gl.getAttribLocation(prog, 'p');
        gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
        const U = (n) => gl.getUniformLocation(prog, n);
        const uRes = U('res'), uImg = U('img'), uT = U('t'), uM = U('m'), uSt = U('st'), uRot = U('rot'), uAp = U('ap'), uMob = U('mob');
        gl.uniform1i(U('tex'), 0); gl.uniform1i(U('star'), 1);

        let dpr = 1, cap = 2;
        const fit = () => {
          dpr = Math.min(devicePixelRatio || 1, cap);
          const w = Math.round(canvas.clientWidth * dpr), h = Math.round(canvas.clientHeight * dpr);
          if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; gl.viewport(0, 0, w, h); }
          gl.uniform2f(uRes, w, h);
          gl.uniform1f(uMob, innerWidth <= 1000 ? 1 : 0);
        };
        const texture = (unit, im) => {
          const tx = gl.createTexture();
          gl.activeTexture(gl.TEXTURE0 + unit);
          gl.bindTexture(gl.TEXTURE_2D, tx);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, im);
        };
        const get = (src) => new Promise((ok, no) => { const im = new Image(); im.onload = () => ok(im); im.onerror = no; im.src = src; });

        Promise.all([get(canvas.dataset.src), get(canvas.dataset.star)]).then(([plate, starIm]) => {
          texture(0, plate); texture(1, starIm);
          gl.uniform2f(uImg, plate.naturalWidth, plate.naturalHeight);
          fit();
          addEventListener('resize', fit);
          let born = 0, last = 0, slow = 0, frames = 0;
          draw = (time) => {
            const sec = time / 1000;
            // slow device: step the render resolution down instead of dropping frames
            if (last && frames < 240) {
              frames++;
              if (time - last > 34) slow++;
              if (frames % 40 === 0) { if (slow > 16 && cap > 0.75) { cap = cap > 1 ? 1 : 0.75; fit(); } slow = 0; }
            }
            last = time;
            if (!born && root.classList.contains('ready')) born = time + 180;
            const k = born ? Math.min(1, Math.max(0, (time - born) / 1900)) : 0;
            const ap = 1 - Math.pow(1 - k, 4);                       // ease-out
            const c = canvas.getBoundingClientRect(), s = stage.getBoundingClientRect();
            const bob = Math.sin(sec * 0.7);
            const cx = (s.left - c.left + s.width / 2) * dpr;
            const cy = (s.top - c.top + s.height / 2 + bob * s.width * 0.016 - scrollY * 0.06) * dpr;
            const rx = (0.5 - pointer.y) * 0.30, ry = (pointer.x - 0.5) * 0.38;
            gl.uniform1f(uT, sec);
            gl.uniform2f(uM, pointer.x, pointer.y);
            gl.uniform3f(uSt, cx, cy, (s.width / 2) * dpr);
            gl.uniform3f(uRot, rx + Math.sin(sec * 0.43) * 0.035, ry + Math.cos(sec * 0.37) * 0.045, bob * 0.028 - (1 - ap) * 0.42);
            gl.uniform1f(uAp, ap);
            gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
          };
          draw(performance.now());
          canvas.classList.add('live');
          hero.classList.add('gl');
        }).catch(() => {});
      }
    }
  }

  if (hero && !still) {
    const loop = (time) => {
      pointer.x += (pointer.tx - pointer.x) * 0.06;
      pointer.y += (pointer.ty - pointer.y) * 0.06;
      if (heroVisible && !document.hidden) {
        if (draw) draw(time);
        if (tilt) {
          const rx = (0.5 - pointer.y) * 16, ry = (pointer.x - 0.5) * 20;
          tilt.style.transform = `rotateX(${rx.toFixed(2)}deg) rotateY(${ry.toFixed(2)}deg) translateY(${(-scrollY * 0.06).toFixed(1)}px)`;
        }
        if (copy) {                                             // the headline eases away as the page scrolls
          const k = Math.min(1, scrollY / (innerHeight * 0.75));
          copy.style.opacity = (1 - k * 0.9).toFixed(3);
          copy.style.transform = `translateY(${(k * -46).toFixed(1)}px)`;
        }
      }
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  /* ---------- reading progress under the nav ---------- */
  const bar = $('.progress');
  if (bar) {
    const onProg = () => {
      const max = document.documentElement.scrollHeight - innerHeight;
      bar.style.transform = `scaleX(${max > 0 ? Math.min(1, scrollY / max) : 0})`;
    };
    onProg();
    addEventListener('scroll', onProg, { passive: true });
    addEventListener('resize', onProg);
  }

  /* ---------- numbers count up once when they come into view ---------- */
  const counters = $$('[data-count]');
  if (counters.length) {
    const cio = new IntersectionObserver((entries) => {
      for (const en of entries) {
        if (!en.isIntersecting) continue;
        cio.unobserve(en.target);
        const el = en.target, to = Number(el.dataset.count), dec = Number(el.dataset.dec || 0), suf = el.dataset.suffix || '';
        if (still) { el.textContent = to.toFixed(dec) + suf; continue; }
        const t0 = performance.now(), dur = 1300;
        const step = (now) => {
          const k = Math.min(1, (now - t0) / dur), e = 1 - Math.pow(1 - k, 3);
          el.textContent = (to * e).toFixed(dec) + suf;
          if (k < 1) requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      }
    }, { threshold: 0.6 });
    counters.forEach((el) => cio.observe(el));
  }

  /* ---------- live Ink tape ---------- */
  const tape = $('.tape .run');
  if (tape) {
    fetch('/api/ink/pools').then((r) => r.json()).then((d) => {
      const seen = new Set();
      const rows = (d.pools || []).filter((p) => p.fdv && !seen.has(p.symbol) && seen.add(p.symbol)).slice(0, 14);
      if (!rows.length) { tape.closest('.tape').hidden = true; return; }
      const html = rows.map((p) => `<a class="item" href="/board"><b>${esc(p.symbol)}</b><span class="mono">${usd(p.fdv)}</span><span class="mono ${p.change24 >= 0 ? 'up' : 'down'}">${pct(p.change24)}</span></a>`).join('');
      tape.innerHTML = html + html;
    }).catch(() => { tape.closest('.tape').hidden = true; });
  }

  /* ---------- engine: fee split calculator ---------- */
  const vol = $('#vol');
  if (vol) {
    const SPLIT = { creator: 0.5, holders: 0.25, burn: 0.15, protocol: 0.1 };
    const steps = [1e3, 2.5e3, 5e3, 1e4, 2.5e4, 5e4, 1e5, 2.5e5, 5e5, 1e6, 2.5e6, 5e6, 1e7];
    const paint = () => {
      const v = steps[+vol.value];
      const fee = v * 0.01;
      $('#volv').textContent = usd(v, 0);
      $('#feev').textContent = usd(fee);
      for (const [k, s] of Object.entries(SPLIT)) $(`[data-amt="${k}"]`).textContent = usd(fee * s);
      vol.style.setProperty('--p', (vol.value / (steps.length - 1)) * 100 + '%');
    };
    vol.max = steps.length - 1;
    vol.addEventListener('input', paint);
    paint();
  }

  /* ---------- engine: bloom window chart ---------- */
  const bloom = $('#bloom');
  if (bloom) {
    const dot = $('#bloomdot'), sec = $('#bloomsec'), tax = $('#bloomtax'), replay = $('#bloomreplay');
    const X0 = 44, X1 = 484, Y0 = 26, Y1 = 196;       // plot box inside the 500x230 viewBox
    let raf = 0;
    const set = (k) => {                              // k: 0..1 across the 10 second window
      const t = k * 10, pct = Math.max(0, 90 * (1 - k));
      dot.setAttribute('cx', X0 + (X1 - X0) * k);
      dot.setAttribute('cy', Y1 - (Y1 - Y0) * (pct / 100));
      sec.textContent = t.toFixed(1) + 's';
      tax.textContent = pct.toFixed(0) + '%';
    };
    const run = () => {
      cancelAnimationFrame(raf);
      if (still) { set(1); return; }
      const t0 = performance.now(), dur = 5200;
      const tick = (now) => { const k = Math.min(1, (now - t0) / dur); set(k); if (k < 1) raf = requestAnimationFrame(tick); };
      raf = requestAnimationFrame(tick);
    };
    set(0);
    new IntersectionObserver(([en], o) => { if (en.isIntersecting) { run(); o.disconnect(); } }, { threshold: 0.5 }).observe(bloom);
    replay?.addEventListener('click', run);
  }
})();
