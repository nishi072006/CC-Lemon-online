/* ccレモンの共通ルール。サーバー(server.js)とブラウザ(index.html)の両方がこの1ファイルを使います。
   ルールを変えるときは、ここだけ直せば両方に反映されます。 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Rules = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const COST = { L:0, P:2, B:1, M:2, K:4 };       // 行動の消費レモン

  /* ---- タイマン: x の行動が y に対して誰を倒すか 'y'(相手) / 'x'(自分=反射) / null ---- */
  function hits(x, y) {
    if (x === 'P') { if (y === 'L') return 'y'; if (y === 'M' || y === 'K') return 'x'; }
    if (x === 'K') { if (y === 'L' || y === 'B' || y === 'P') return 'y'; if (y === 'M') return 'x'; }
    return null;
  }
  function duel(a, b) {                              // 戻り値: [aが被弾?, bが被弾?]
    const o = [false, false];
    const r1 = hits(a, b); if (r1 === 'y') o[1] = true; if (r1 === 'x') o[0] = true;
    const r2 = hits(b, a); if (r2 === 'y') o[0] = true; if (r2 === 'x') o[1] = true;
    return o;
  }

  /* ---- CPUの行動選び(costOf: 行動→消費レモン) ---- */
  function cpuChoose(l, costOf = k => COST[k], rand = Math.random) {
    const w = { L: l < 2 ? 4 : 2, P: 2.5, B: 2, M: 2, K: 4 };
    const pool = Object.keys(COST).filter(k => costOf(k) <= l).flatMap(k => Array(Math.round(w[k] * 2)).fill(k));
    return pool.length ? pool[Math.floor(rand() * pool.length)] : 'L';
  }
  /* 行動の公開順: レモンの多い順(同数や、レモン非表示の設定ならランダム) */
  function revealOrder(alive0, lem0, showOpp, rand = Math.random) {
    return alive0.map((a, i) => a ? [i, rand()] : null).filter(Boolean)
      .sort((p, q) => showOpp ? (lem0[q[0]] - lem0[p[0]] || p[1] - q[1]) : p[1] - q[1]).map(p => p[0]);
  }

  /* ---- チーム戦(ダブル/トリプル/乱闘チーム) ----
     キャラは「陣営0: 0〜n-1」「陣営1: n〜2n-1」の順。1人しか残っていない陣営は消費レモンが半分(背水の陣) */
  const sideAlive = (F, n, side) => F.slice(side * n, (side + 1) * n).filter(f => f.alive).length;
  const teamCost = (F, n, side, a) => {
    if (a === 'G') return 0;
    const c = COST[a];
    return c > 0 && sideAlive(F, n, side) === 1 ? Math.max(1, Math.floor(c / 2)) : c;
  };
  const range = (start, n) => Array.from({ length:n }, (_, j) => start + j);
  /* CPU陣営(side)の全キャラの行動 → { キャラ番号: {a,t,amount} } */
  function cpuTeam(F, n, side, rand = Math.random) {
    const pickOf = list => list[Math.floor(rand() * list.length)];
    const enemies = range((1 - side) * n, n).filter(j => F[j].alive), allies = range(side * n, n).filter(j => F[j].alive);
    const out = {};
    allies.forEach(i => {
      const a = cpuChoose(F[i].l, k => teamCost(F, n, side, k), rand);
      out[i] = { a, t:'PK'.includes(a) ? pickOf(enemies) : (a === 'B' || a === 'M') ? pickOf(allies) : -1, amount:0 };
    });
    return out;
  }
  /* 1ターンの判定。F=キャラ配列、actions=キャラ番号ごとの {a,t,amount}。Fは書き換えず、結果を返す */
  function resolveTeam(F0, n, actions, showOpp, rand = Math.random) {
    const F = F0.map(f => ({ ...f })), alive0 = F.map(f => f.alive), lem0 = F.map(f => f.l);
    const pickOf = list => list[Math.floor(rand() * list.length)];
    const acts = actions.map((c, i) => alive0[i] && c ? { a:c.a, t:c.t, amount:c.amount || 0 } : null);
    acts.forEach((c, i) => {
      if (!c) return;
      const side = Math.floor(i / n), start = side * n;
      if ('PK'.includes(c.a)) {
        if (!(Number.isInteger(c.t) && c.t >= 0 && c.t < F.length && Math.floor(c.t / n) !== side && alive0[c.t]))
          c.t = pickOf(range((1 - side) * n, n).filter(j => alive0[j]));
        F[i].l -= teamCost(F, n, side, c.a);
      } else if (c.a === 'B' || c.a === 'M') {
        if (!(Number.isInteger(c.t) && c.t >= start && c.t < start + n && alive0[c.t])) c.t = i;
        F[i].l -= teamCost(F, n, side, c.a);
      } else if (c.a === 'G') {
        if (!(Number.isInteger(c.t) && c.t >= 0 && c.t < F.length && c.t !== i && alive0[c.t]))
          c.t = pickOf(alive0.map((v, j) => v && j !== i ? j : -1).filter(j => j >= 0));
        c.amount = Math.max(1, Math.min(F[i].l, Math.floor(c.amount || 1)));
        F[i].l -= c.amount;
      } else { c.t = -1; F[i].l -= teamCost(F, n, side, c.a); }
    });
    const ev = [], hit = new Set();
    acts.forEach((c, i) => {                           // 譲渡は全員のコストを引いたあとに反映(受け取った分は同ターンに使えない)
      if (c && c.a === 'G') { F[c.t].l += c.amount; ev.push({ k:'give', by:i, to:c.t, amount:c.amount }); }
    });
    acts.forEach((c, x) => {
      if (!c || !'PK'.includes(c.a)) return;
      const y = c.t, d = acts[y];
      if (!d) return;
      const guards = acts.map((g, i) => g && (g.a === 'B' || g.a === 'M') && g.t === y ? { a:g.a, by:i } : null).filter(Boolean);
      const mirror = guards.find(g => g.a === 'M'), barrier = guards.find(g => g.a === 'B');
      if (mirror) { ev.push({ k:'reflect', by:x, to:y, a:c.a, v:x, guard:mirror.by }); hit.add(x); return; }
      if (barrier) {
        if (c.a === 'P') { ev.push({ k:'block', by:x, to:y, v:y, guard:barrier.by }); return; }
        ev.push({ k:'hit', by:x, to:y, a:c.a, v:y }); hit.add(y); return;
      }
      if ('PK'.includes(d.a) && d.t === x) {            // 撃ち合い
        if (d.a === c.a) { if (x < y) ev.push({ k:'draw', by:x, to:y, a:c.a }); }
        else if (c.a === 'K') { ev.push({ k:'beat', by:x, to:y, v:y }); hit.add(y); }
      } else { ev.push({ k:'hit', by:x, to:y, a:c.a, v:y }); hit.add(y); }
    });
    acts.forEach((c, i) => { if (c && c.a === 'L') F[i].l++; });
    const dead = [];
    hit.forEach(i => { F[i].hp--; if (F[i].hp <= 0) { F[i].alive = false; dead.push(i); } });
    dead.forEach(i => ev.push({ k:'out', to:i }));
    const backwater = [0, 1].flatMap(side => {
      const before = alive0.slice(side * n, (side + 1) * n).filter(Boolean).length;
      return before > 1 && sideAlive(F, n, side) === 1 ? range(side * n, n).filter(i => F[i].alive) : [];
    });
    const alive = [sideAlive(F, n, 0), sideAlive(F, n, 1)];
    const over = alive[0] === 0 || alive[1] === 0
      ? { win:alive.map((v, i) => v > 0 ? i : -1).filter(i => i >= 0), draw:alive[0] === 0 && alive[1] === 0 } : null;
    return { order:revealOrder(alive0, lem0, showOpp, rand), acts, ev, over, backwater, fighters:F };
  }
  return { COST, hits, duel, cpuChoose, revealOrder, sideAlive, teamCost, cpuTeam, resolveTeam };
});
