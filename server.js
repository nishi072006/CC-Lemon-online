// ccレモン オンライン: 静的ファイル配信 + WebSocket対戦サーバー(判定はすべてサーバー側)
const http = require('http'), fs = require('fs'), path = require('path');
const { WebSocketServer } = require('ws');
const PUB = path.join(__dirname, 'public');
const MIME = { '.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css','.png':'image/png','.gif':'image/gif',
  '.webp':'image/webp','.svg':'image/svg+xml','.woff2':'font/woff2','.woff':'font/woff','.ttf':'font/ttf','.otf':'font/otf',
  '.mp3':'audio/mpeg','.ogg':'audio/ogg','.wav':'audio/wav' };

const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]);
  if (p === '/health') { res.end('ok'); return; }
  if (p === '/') p = '/index.html';
  const f = path.join(PUB, path.normalize(p));
  if (!f.startsWith(PUB)) { res.writeHead(403); res.end(); return; }
  fs.readFile(f, (e, d) => {
    if (e) { res.writeHead(404); res.end('not found'); return; }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(f).toLowerCase()] || 'application/octet-stream' });
    res.end(d);
  });
});

/* ---- ゲーム判定 ---- */
const COST = { L:0, P:2, B:1, M:2, K:4 };
function hits(x, y) {
  if (x === 'P') { if (y === 'L') return 'y'; if (y === 'M' || y === 'K') return 'x'; }
  if (x === 'K') { if (y === 'L' || y === 'B' || y === 'P') return 'y'; if (y === 'M') return 'x'; }
  return null;
}
function resolve(a, b) {            // 戻り値: [0番が被弾?, 1番が被弾?]
  const o = [false, false];
  const r1 = hits(a, b); if (r1 === 'y') o[1] = true; if (r1 === 'x') o[0] = true;
  const r2 = hits(b, a); if (r2 === 'y') o[0] = true; if (r2 === 'x') o[1] = true;
  return o;
}

/* ---- ロビー ---- */
const rooms = new Map();
const CH = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const newCode = () => { let c; do { c = Array.from({length:4}, () => CH[Math.floor(Math.random()*CH.length)]).join(''); } while (rooms.has(c)); return c; };
const send = (ws, m) => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(m)); };
const cleanName = x => String(x || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 8) || 'プレイヤー';
const clampLives = n => Math.min(3, Math.max(1, parseInt(n) || 1));

function startGame(r) {
  r.st = [0, 1].map(() => ({ l: 0, hp: r.opts.lives }));
  r.again = [false, false]; r.started = true;
  r.players.forEach((ws, i) => send(ws, { t:'start', opts:r.opts, you:i, names:r.names }));
  startTurn(r);
}
function startTurn(r) {
  r.ch = [null, null]; clearTimeout(r.to);
  if (r.opts.timer) r.to = setTimeout(() => { r.ch = r.ch.map(c => c || { a:'L' }); resolveTurn(r); }, 4500);
}
function resolveTurn(r) {
  clearTimeout(r.to);
  const acts = r.ch.map(c => c || { a:'L' }), s = r.st;
  // 先に各キャラクターの行動コストを引く。譲渡されたレモンはこのターンの行動には使えない。
  acts.forEach((c, i) => { s[i].l -= c.a === 'G' ? c.amount : COST[c.a]; });
  const aa = acts[0].a === 'G' ? 'L' : acts[0].a;
  const bb = acts[1].a === 'G' ? 'L' : acts[1].a;
  const o = resolve(aa, bb);
  if (acts[0].a === 'L') s[0].l++;
  if (acts[1].a === 'L') s[1].l++;
  const gives = [];
  acts.forEach((c, i) => {
    if (c.a !== 'G') return;
    const to = 1 - i;
    s[to].l += c.amount;
    gives.push({ from:r.names[i], to:r.names[to], amount:c.amount });
  });
  if (o[0]) s[0].hp--; if (o[1]) s[1].hp--;
  const show = r.opts.showOpp;
  r.players.forEach((ws, i) => send(ws, { t:'res', a:acts[i].a, b:acts[1-i].a, gives,
    you:{ l:s[i].l, hp:s[i].hp }, opp:{ l:show ? s[1-i].l : null, hp:s[1-i].hp } }));
  if (s[0].hp <= 0 || s[1].hp <= 0) { r.started = false; return; }
  startTurn(r);
}

/* ---- 乱闘(3〜6人): 判定はすべてサーバー側 ---- */
const BMAX = 6, BMIN = 3;
const humans = r => r.mem.filter(m => m.ws);
const uniq = (r, n) => { let x = n, k = 2; while (r.mem.some(m => m.name === x)) x = n.slice(0, 7) + (k++); return x; };
function bLobby(r) {
  const host = r.mem.findIndex(x => x.host);
  r.mem.forEach((m, i) => send(m.ws, { t:'lobby', code:r.code, opts:r.opts, you:i, host,
    members:r.mem.map(x => ({ name:x.name, cpu:x.cpu })) }));
}
function bCreate(ws, m) {
  const o = m.opts || {}, code = newCode();
  const me = { ws, name:cleanName(m.name), cpu:false, host:true };
  const r = { code, mode:'brawl', state:'lobby', phase:'', mem:[me], wait:null,
    opts:{ lives:clampLives(o.lives), showOpp:!!o.showOpp, timer:!!o.timer } };
  rooms.set(code, r); ws.room = r; ws.m = me; bLobby(r);
}
function bJoin(ws, r, m) {
  if (r.state !== 'lobby') return send(ws, { t:'err', msg:'そのロビーは しあいちゅうです' });
  if (r.mem.length >= BMAX) return send(ws, { t:'err', msg:'そのロビーは まんいんです' });
  const me = { ws, name:uniq(r, cleanName(m.name)), cpu:false, host:false };
  r.mem.push(me); ws.room = r; ws.m = me; bLobby(r);
}
function bStart(r) {
  r.state = 'play';
  r.mem.forEach(m => { m.l = 0; m.hp = r.opts.lives; m.alive = true; m.gone = false; });
  const players = r.mem.map(x => ({ name:x.name, cpu:x.cpu }));
  r.mem.forEach((m, i) => send(m.ws, { t:'bstart', opts:r.opts, you:i, players }));
  bWait(r);
}
function bWait(r) {            // 全員の演出が終わる(ready)まで次のターンを始めない
  r.phase = 'wait'; r.wait = new Set(humans(r));
  clearTimeout(r.wt); r.wt = setTimeout(() => bNext(r), 30000);
}
function bNext(r) { clearTimeout(r.wt); r.wait = null; if (r.state === 'play') bTurn(r); }
function cpuAct(r, i) {
  const me = r.mem[i], ok = Object.keys(COST).filter(k => COST[k] <= me.l);
  const w = { L: me.l < 2 ? 4 : 2, P: 2.5, B: 2, M: 2, K: 4 };
  const pool = ok.flatMap(k => Array(Math.round(w[k] * 2)).fill(k));
  return { a:pool[Math.floor(Math.random() * pool.length)], t:-1 };
}
function bTurn(r) {
  r.phase = 'choose'; r.ch = r.mem.map(() => null); clearTimeout(r.to);
  r.mem.forEach(m => send(m.ws, { t:'bturn' }));
  r.mem.forEach((m, i) => { if (m.alive && m.cpu) r.ch[i] = cpuAct(r, i); });
  if (r.opts.timer) r.to = setTimeout(() => {
    r.mem.forEach((m, i) => { if (m.alive && !r.ch[i]) r.ch[i] = { a:'L', t:-1 }; }); bResolve(r);
  }, 4500);
  bTry(r);
}
function bTry(r) { if (r.phase === 'choose' && r.mem.every((m, i) => !m.alive || r.ch[i])) bResolve(r); }
function bResolve(r) {
  clearTimeout(r.to); r.phase = 'calc';
  const alive0 = r.mem.map(m => m.alive), lem0 = r.mem.map(m => m.l);
  const acts = r.ch.map((c, i) => alive0[i] && c ? { a:c.a, t:c.t, amount:c.amount||0 } : null);
  acts.forEach((c, i) => {
    if (!c) return;
    if (c.a === 'G') {
      if (!(Number.isInteger(c.t) && c.t >= 0 && c.t !== i && alive0[c.t])) {
        const cand = alive0.map((a, j) => a && j !== i ? j : -1).filter(j => j >= 0);
        c.t = cand[Math.floor(Math.random() * cand.length)];
      }
      c.amount = Math.max(1, Math.min(r.mem[i].l, Math.floor(c.amount||1)));
      r.mem[i].l -= c.amount;
    } else {
      if ('PK'.includes(c.a)) {
        if (!(c.t >= 0 && c.t !== i && alive0[c.t])) {                 // ランダム対象
          const cand = alive0.map((a, j) => a && j !== i ? j : -1).filter(j => j >= 0);
          c.t = cand[Math.floor(Math.random() * cand.length)];
        }
      } else c.t = -1;
      r.mem[i].l -= COST[c.a];
    }
  });
  const ev = [], hit = new Set();
  // 贈与は各自の行動コストを引いたあとで反映し、受け取った分を同ターン中に使えないようにする。
  acts.forEach((c, i) => {
    if (!c || c.a !== 'G' || c.t < 0) return;
    r.mem[c.t].l += c.amount;
    ev.push({ k:'give', by:i, to:c.t, amount:c.amount });
  });
  acts.forEach((c, x) => {
    if (!c || !'PK'.includes(c.a)) return;
    const y = c.t, d = acts[y];
    if (d.a === 'B') {
      if (c.a === 'P') ev.push({ k:'block', by:x, to:y });
      else { ev.push({ k:'hit', by:x, to:y, a:c.a, v:y }); hit.add(y); }
    } else if (d.a === 'M') { ev.push({ k:'reflect', by:x, to:y, a:c.a, v:x }); hit.add(x); }
    else if ('PK'.includes(d.a) && d.t === x) {                      // 撃ち合い
      if (d.a === c.a) { if (x < y) ev.push({ k:'draw', by:x, to:y, a:c.a }); }
      else if (c.a === 'K') { ev.push({ k:'beat', by:x, to:y, v:y }); hit.add(y); }
    } else { ev.push({ k:'hit', by:x, to:y, a:c.a, v:y }); hit.add(y); }
  });
  acts.forEach((c, i) => { if (c && c.a === 'L') r.mem[i].l++; });
  const dead = [];
  hit.forEach(i => { const m = r.mem[i]; m.hp--; if (m.hp <= 0) { m.alive = false; dead.push(i); } });
  dead.forEach(i => ev.push({ k:'out', to:i }));
  const order = alive0.map((a, i) => a ? [i, Math.random()] : null).filter(Boolean)
    .sort((p, q) => r.opts.showOpp ? (lem0[q[0]] - lem0[p[0]] || p[1] - q[1]) : p[1] - q[1]).map(p => p[0]);
  const live = r.mem.map((m, i) => m.alive ? i : -1).filter(i => i >= 0);
  const over = live.length <= 1 ? { win:live, draw:live.length === 0 } : null;
  r.mem.forEach((m, me) => send(m.ws, { t:'bres', order, acts, ev, over,
    players:r.mem.map((x, i) => ({ l:(r.opts.showOpp || i === me) ? x.l : null, hp:x.hp, alive:x.alive })) }));
  if (over) { r.state = 'over'; return; }
  bWait(r);
}
function bOut(r, me, why) {
  me.alive = false;
  const p = r.mem.indexOf(me);
  r.mem.forEach(m => send(m.ws, { t:'bout', p, why }));
  const live = r.mem.map((m, i) => m.alive ? i : -1).filter(i => i >= 0);
  if (live.length <= 1) {
    r.state = 'over'; clearTimeout(r.to); clearTimeout(r.wt);
    r.mem.forEach(m => send(m.ws, { t:'bover', win:live, draw:live.length === 0 }));
  } else bTry(r);
}
function bClose(ws) {
  const r = ws.room, me = ws.m; if (!r || !me) return;
  ws.room = null; ws.m = null; me.ws = null;
  if (r.state === 'play') {
    me.gone = true;
    if (me.alive) bOut(r, me, 'left');
    if (r.wait) { r.wait.delete(me); if (r.phase === 'wait' && !r.wait.size && r.state === 'play') bNext(r); }
  } else {
    r.mem.splice(r.mem.indexOf(me), 1);
    if (me.host) { const h = r.mem.find(x => !x.cpu); if (h) h.host = true; }
  }
  if (!humans(r).length) { clearTimeout(r.to); clearTimeout(r.wt); rooms.delete(r.code); return; }
  if (r.state === 'lobby') bLobby(r);
}
function bMsg(ws, m) {
  const r = ws.room, me = ws.m, i = r.mem.indexOf(me);
  if (m.t === 'leave') return bClose(ws);
  if (r.state === 'lobby' && me.host) {
    if (m.t === 'addcpu' && r.mem.length < BMAX) {
      let k = 1; while (r.mem.some(x => x.name === 'CPU' + k)) k++;
      r.mem.push({ ws:null, name:'CPU' + k, cpu:true, host:false }); bLobby(r);
    } else if (m.t === 'delcpu') {
      const j = r.mem.map(x => x.cpu).lastIndexOf(true);
      if (j >= 0) { r.mem.splice(j, 1); bLobby(r); }
    } else if (m.t === 'start' && r.mem.length >= BMIN) bStart(r);
  } else if (r.state === 'over' && m.t === 'lobby') {
    r.mem = r.mem.filter(x => !x.gone);
    if (!r.mem.some(x => x.host)) { const h = r.mem.find(x => !x.cpu); if (h) h.host = true; }
    r.state = 'lobby'; bLobby(r);
  } else if (r.state === 'play') {
    if (m.t === 'act') {
      const a = m.a;
      if (!me.alive || r.phase !== 'choose' || r.ch[i]) return;
      if (a === 'G') {
        const t = Number.isInteger(m.target) ? m.target : -1;
        const amount = Number(m.amount);
        if (t < 0 || t === i || !r.mem[t] || !r.mem[t].alive ||
            !Number.isInteger(amount) || amount < 1 || amount > me.l) return;
        r.ch[i] = { a:'G', t, amount };
      } else {
        if (!(a in COST) || COST[a] > me.l) return;
        let t = Number.isInteger(m.target) ? m.target : -1;
        if (!'PK'.includes(a) || t === i || !r.mem[t] || !r.mem[t].alive) t = -1;
        r.ch[i] = { a, t };
      }
      bTry(r);
    } else if (m.t === 'ready' && r.wait) {
      r.wait.delete(me); if (r.phase === 'wait' && !r.wait.size) bNext(r);
    } else if (m.t === 'surrender' && me.alive) bOut(r, me, 'surrender');
  }
}


/* ---- ダブル/トリプル(2陣営): 1人が陣営内の全キャラを操作 ---- */
function teamNames(base, size) {
  return Array.from({ length:size }, (_, i) => i === 0 ? base : `${base}${i + 1}`);
}
function teamSideAlive(r, side) {
  const start = side * r.teamSize;
  return r.fighters.slice(start, start + r.teamSize).filter(x => x.alive).length;
}
function teamCost(r, side, a) {
  if (a === 'G') return 0;
  const cost = COST[a];
  if (!cost || teamSideAlive(r, side) !== 1) return cost;
  return Math.max(1, Math.floor(cost / 2));
}
function teamSend(r, payload) {
  r.players.forEach((ws, side) => {
    const fighters = r.fighters.map((f, i) => ({
      name:f.name, l:(Math.floor(i / r.teamSize) === side || r.opts.showOpp) ? f.l : null,
      hp:f.hp, alive:f.alive
    }));
    send(ws, { ...payload, fighters });
  });
}
function teamStart(r) {
  r.state = 'play'; r.started = true; r.again = [false, false];
  r.fighters = [0, 1].flatMap(side => teamNames(r.names[side], r.teamSize).map(name => ({
    name, l:0, hp:r.opts.lives, alive:true
  })));
  r.players.forEach((ws, side) => send(ws, {
    t:'tstart', opts:r.opts, you:side, teamSize:r.teamSize,
    names:r.fighters.map(f => f.name)
  }));
  teamWait(r);
}
function teamWait(r) {
  r.phase = 'wait'; r.wait = new Set(r.players.filter(Boolean));
  clearTimeout(r.wt);
  r.wt = setTimeout(() => teamNext(r), 30000);
}
function teamNext(r) {
  clearTimeout(r.wt); r.wait = null;
  if (r.state === 'play') teamTurn(r);
}
function teamTurn(r) {
  r.phase = 'choose'; r.ch = r.fighters.map(() => null); r.submitted = [false, false];
  clearTimeout(r.to);
  r.players.forEach(ws => send(ws, { t:'tturn' }));
  if (r.opts.timer) r.to = setTimeout(() => {
    for (let i = 0; i < r.fighters.length; i++) {
      if (r.fighters[i].alive && !r.ch[i]) r.ch[i] = { a:'L', t:-1 };
    }
    r.submitted = [true, true]; teamResolve(r);
  }, 4500 * r.teamSize);
}
function teamTry(r) {
  if (r.phase === 'choose' && r.submitted.every(Boolean)) teamResolve(r);
}
function teamResolve(r) {
  clearTimeout(r.to); r.phase = 'calc';
  const n = r.teamSize, alive0 = r.fighters.map(f => f.alive), lem0 = r.fighters.map(f => f.l);
  const acts = r.ch.map((c, i) => alive0[i] && c ? { a:c.a, t:c.t, amount:c.amount||0 } : null);
  acts.forEach((c, i) => {
    if (!c) return;
    const side = Math.floor(i / n), start = side * n;
    if ('PK'.includes(c.a)) {
      const valid = Number.isInteger(c.t) && c.t >= 0 && c.t < acts.length &&
        Math.floor(c.t / n) !== side && alive0[c.t];
      if (!valid) {
        const enemyStart = (1 - side) * n;
        const cand = Array.from({length:n}, (_, j) => enemyStart + j).filter(j => alive0[j]);
        c.t = cand[Math.floor(Math.random() * cand.length)];
      }
      r.fighters[i].l -= teamCost(r, side, c.a);
    } else if (c.a === 'B' || c.a === 'M') {
      if (!(Number.isInteger(c.t) && c.t >= start && c.t < start + n && alive0[c.t])) c.t = i;
      r.fighters[i].l -= teamCost(r, side, c.a);
    } else if (c.a === 'G') {
      const valid = Number.isInteger(c.t) && c.t >= 0 && c.t < acts.length && c.t !== i && alive0[c.t];
      if (!valid) {
        const cand = alive0.map((v, j) => v && j !== i ? j : -1).filter(j => j >= 0);
        c.t = cand[Math.floor(Math.random() * cand.length)];
      }
      c.amount = Math.max(1, Math.min(r.fighters[i].l, Math.floor(c.amount||1)));
      r.fighters[i].l -= c.amount;
    } else {
      c.t = -1;
      r.fighters[i].l -= teamCost(r, side, c.a);
    }
  });
  const ev = [], hit = new Set();
  // Transfers are credited after all chosen command costs have been deducted.
  acts.forEach((c, i) => {
    if (!c || c.a !== 'G' || c.t < 0) return;
    r.fighters[c.t].l += c.amount;
    ev.push({ k:'give', by:i, to:c.t, amount:c.amount });
  });
  acts.forEach((c, x) => {
    if (!c || !'PK'.includes(c.a)) return;
    const y = c.t, d = acts[y];
    if (!d) return;
    const guards = acts.map((g, i) => g && (g.a === 'B' || g.a === 'M') && g.t === y ? { a:g.a, by:i } : null).filter(Boolean);
    const mirror = guards.find(g => g.a === 'M');
    const barrier = guards.find(g => g.a === 'B');
    if (mirror) {
      ev.push({ k:'reflect', by:x, to:y, a:c.a, v:x, guard:mirror.by }); hit.add(x); return;
    }
    if (barrier) {
      if (c.a === 'P') { ev.push({ k:'block', by:x, to:y, v:y, guard:barrier.by }); return; }
      ev.push({ k:'hit', by:x, to:y, a:c.a, v:y }); hit.add(y); return;
    }
    if ('PK'.includes(d.a) && d.t === x) {
      if (d.a === c.a) { if (x < y) ev.push({ k:'draw', by:x, to:y, a:c.a }); }
      else if (c.a === 'K') { ev.push({ k:'beat', by:x, to:y, v:y }); hit.add(y); }
    } else { ev.push({ k:'hit', by:x, to:y, a:c.a, v:y }); hit.add(y); }
  });
  acts.forEach((c, i) => { if (c && c.a === 'L') r.fighters[i].l++; });
  const dead = [];
  hit.forEach(i => {
    const f = r.fighters[i]; f.hp--;
    if (f.hp <= 0) { f.alive = false; dead.push(i); }
  });
  dead.forEach(i => ev.push({ k:'out', to:i }));
  const backwater = [0, 1].flatMap(side => {
    const start = side * n;
    const before = alive0.slice(start, start + n).filter(Boolean).length;
    const after = teamSideAlive(r, side);
    return before > 1 && after === 1 ? r.fighters.map((f, i) => Math.floor(i / n) === side && f.alive ? i : -1).filter(i => i >= 0) : [];
  });
  const order = alive0.map((a, i) => a ? [i, Math.random()] : null).filter(Boolean)
    .sort((a, b) => r.opts.showOpp ? (lem0[b[0]] - lem0[a[0]] || a[1] - b[1]) : a[1] - b[1])
    .map(x => x[0]);
  const aliveSides = [teamSideAlive(r, 0), teamSideAlive(r, 1)];
  const over = aliveSides[0] === 0 || aliveSides[1] === 0
    ? { win:aliveSides.map((v, i) => v > 0 ? i : -1).filter(i => i >= 0), draw:aliveSides[0] === 0 && aliveSides[1] === 0 }
    : null;
  teamSend(r, { t:'tres', order, acts, ev, over, backwater });
  if (over) {
    r.state = 'over'; r.started = false; r.phase = 'over';
    clearTimeout(r.to); clearTimeout(r.wt); r.wait = null;
  } else teamWait(r);
}
function teamMsg(ws, m) {
  const r = ws.room, side = ws.idx;
  if (m.t === 'ready' && r.state === 'play' && r.wait) {
    r.wait.delete(ws);
    if (r.phase === 'wait' && !r.wait.size) teamNext(r);
  } else if (m.t === 'tact' && r.state === 'play' && r.phase === 'choose' && !r.submitted[side]) {
    if (!Array.isArray(m.actions)) return;
    const n = r.teamSize, start = side * n;
    const expected = Array.from({length:n}, (_, j) => start + j).filter(i => r.fighters[i].alive);
    if (m.actions.length !== expected.length) return;
    const staged = [];
    for (const a of m.actions) {
      const i = a && a.i;
      if (!Number.isInteger(i) || !expected.includes(i) || staged.some(x => x.i === i) ||
          !(a.a === 'G' || a.a in COST)) return;
      let t = Number.isInteger(a.t) ? a.t : -1;
      let amount = 0;
      if (a.a === 'G') {
        amount = Number(a.amount);
        if (!Number.isInteger(amount) || amount < 1 || amount > r.fighters[i].l ||
            t < 0 || t >= r.fighters.length || t === i || !r.fighters[t].alive) return;
      } else {
        const cost = teamCost(r, side, a.a);
        if (cost > r.fighters[i].l) return;
        if ('PK'.includes(a.a)) {
          if (t < 0 || t >= r.fighters.length || Math.floor(t / n) === side || !r.fighters[t].alive) t = -1;
        } else if (a.a === 'B' || a.a === 'M') {
          if (t < side * n || t >= (side + 1) * n || !r.fighters[t].alive) t = i;
        } else t = -1;
      }
      staged.push({ i, c:{ a:a.a, t, amount } });
    }
    staged.forEach(x => { r.ch[x.i] = x.c; });
    r.submitted[side] = true; teamTry(r);
  } else if (m.t === 'surrender' && r.state === 'play') {
    r.state = 'over'; r.started = false; r.phase = 'over';
    clearTimeout(r.to); clearTimeout(r.wt);
    r.players.forEach((p, i) => { if (i !== side) send(p, { t:'tsurrendered' }); });
  } else if (m.t === 'again' && r.state === 'over') {
    r.again[side] = true;
    if (r.again[0] && r.again[1]) teamStart(r);
  }
}

const wss = new WebSocketServer({ server });
wss.on('connection', ws => {
  ws.on('message', raw => {
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (m.t === 'create' && !ws.room && m.mode === 'brawl') return bCreate(ws, m);
    if (m.t === 'create' && !ws.room && m.mode === 'team') {
      const size = Number(m.teamSize);
      if (size !== 2 && size !== 3) return send(ws, { t:'err', msg:'チーム人数の指定が不正です' });
      const o = m.opts || {}, code = newCode();
      const r = { code, mode:'team', teamSize:size, state:'lobby', phase:'', players:[ws],
        names:[cleanName(m.name)], opts:{ lives:clampLives(o.lives), showOpp:!!o.showOpp, timer:!!o.timer }, again:[false,false] };
      rooms.set(code, r); ws.room = r; ws.idx = 0; send(ws, { t:'created', code }); return;
    }
    if (ws.room && ws.room.mode === 'brawl') return bMsg(ws, m);
    if (ws.room && ws.room.mode === 'team') return teamMsg(ws, m);
    if (m.t === 'join' && !ws.room) {
      const rr = rooms.get(String(m.code || '').toUpperCase());
      if (rr && rr.mode === 'brawl') return bJoin(ws, rr, m);
      if (rr && rr.mode === 'team') {
        if (rr.state !== 'lobby') return send(ws, { t:'err', msg:'そのロビーは しあいちゅうです' });
        rr.players.push(ws); ws.room = rr; ws.idx = 1;
        let n = cleanName(m.name); if (n === rr.names[0]) n += '2'; rr.names.push(n);
        teamStart(rr); return;
      }
    }
    if (m.t === 'create' && !ws.room) {
      const o = m.opts || {};
      const code = newCode();
      const r = { code, names:[cleanName(m.name)], players:[ws], opts:{ lives:clampLives(o.lives), showOpp:!!o.showOpp, timer:!!o.timer }, started:false, again:[false,false] };
      rooms.set(code, r); ws.room = r; ws.idx = 0;
      send(ws, { t:'created', code });
    } else if (m.t === 'join' && !ws.room) {
      const r = rooms.get(String(m.code || '').toUpperCase());
      if (!r) return send(ws, { t:'err', msg:'ロビーが みつかりません' });
      if (r.players.length >= 2) return send(ws, { t:'err', msg:'そのロビーは まんいんです' });
      r.players.push(ws); ws.room = r; ws.idx = 1;
      let n = cleanName(m.name); if (n === r.names[0]) n += '2'; r.names.push(n);
      startGame(r);
    } else if (m.t === 'act' && ws.room && ws.room.started) {
      const r = ws.room, a = m.a, i = ws.idx;
      if (r.ch[i]) return;
      if (a === 'G') {
        const target = Number(m.target), amount = Number(m.amount);
        if (target !== 1 - i || !Number.isInteger(amount) || amount < 1 || amount > r.st[i].l) return;
        r.ch[i] = { a:'G', amount };
      } else {
        if (!(a in COST) || COST[a] > r.st[i].l) return;
        r.ch[i] = { a };
      }
      if (r.ch[0] && r.ch[1]) resolveTurn(r);
    } else if (m.t === 'surrender' && ws.room && ws.room.started) {
      const r = ws.room; r.started = false; clearTimeout(r.to);
      r.players.forEach(p => { if (p !== ws) send(p, { t:'surrendered' }); });
    } else if (m.t === 'again' && ws.room && ws.room.players.length === 2 && !ws.room.started) {
      const r = ws.room; r.again[ws.idx] = true;
      if (r.again[0] && r.again[1]) startGame(r);
    }
  });
  ws.on('close', () => {
    const r = ws.room; if (!r) return;
    if (r.mode === 'brawl') return bClose(ws);
    clearTimeout(r.to); clearTimeout(r.wt); rooms.delete(r.code);
    r.players.forEach(p => { if (p !== ws) send(p, { t:'left' }); });
  });
  ws.isAlive = true; ws.on('pong', () => ws.isAlive = true);
});
setInterval(() => wss.clients.forEach(ws => { if (!ws.isAlive) return ws.terminate(); ws.isAlive = false; ws.ping(); }), 30000);

server.listen(process.env.PORT || 3000, () => console.log('listening'));
