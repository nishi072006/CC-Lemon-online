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
  if (r.opts.timer) r.to = setTimeout(() => { r.ch = r.ch.map(c => c || 'L'); resolveTurn(r); }, 4500);
}
function resolveTurn(r) {
  clearTimeout(r.to);
  const [a, b] = r.ch, s = r.st;
  s[0].l -= COST[a]; s[1].l -= COST[b];
  const o = resolve(a, b);
  if (a === 'L') s[0].l++; if (b === 'L') s[1].l++;
  if (o[0]) s[0].hp--; if (o[1]) s[1].hp--;
  const show = r.opts.showOpp;
  r.players.forEach((ws, i) => send(ws, { t:'res', a:r.ch[i], b:r.ch[1-i],
    you:{ l:s[i].l, hp:s[i].hp }, opp:{ l:show ? s[1-i].l : null, hp:s[1-i].hp } }));
  if (s[0].hp <= 0 || s[1].hp <= 0) { r.started = false; return; }
  startTurn(r);
}

const wss = new WebSocketServer({ server });
wss.on('connection', ws => {
  ws.on('message', raw => {
    let m; try { m = JSON.parse(raw); } catch { return; }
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
      const r = ws.room, a = m.a;
      if (!(a in COST) || r.ch[ws.idx] || COST[a] > r.st[ws.idx].l) return;
      r.ch[ws.idx] = a;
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
    clearTimeout(r.to); rooms.delete(r.code);
    r.players.forEach(p => { if (p !== ws) send(p, { t:'left' }); });
  });
  ws.isAlive = true; ws.on('pong', () => ws.isAlive = true);
});
setInterval(() => wss.clients.forEach(ws => { if (!ws.isAlive) return ws.terminate(); ws.isAlive = false; ws.ping(); }), 30000);

server.listen(process.env.PORT || 3000, () => console.log('listening'));
