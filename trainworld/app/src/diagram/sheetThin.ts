// The rubber sheet's map, before its coasts are traced (sheetLines.ts `sheetMap`; T-2580; docs/ui-diagram.md "The
// rubber sheet"; the narrow rivers are riverRoute.ts'). Every thin piece of water or land (a river, a strait, a creek, a spit, a pier) is drawn again as a band: one width along a middle
// fitted with runs at 0, 45 and 90 degrees. Two shores fitted apart can only follow a thin piece's own wiggles, so its
// edges came out as stair steps (Anita, 2026-11-06: "these peninsulas are very wiggly"); a band's edges are straight, and
// the coast's fit then follows them. Pure: no DOM, no fetch.

import { fitOcti } from "./borders";
import { chamfer } from "./waterReal";

/** the drawn grid: per cell its label (0 water, OUT off the carried map, NOZ land in no zone, else a zone), `cell`
 * pitches a side from (x0, y0); `pill` cells are a station's own land, `band` cells drawn as a band */
export interface MapGrid {
  D: Uint8Array | Uint16Array; w: number; h: number; cell: number; x0: number; y0: number; OUT: number; NOZ: number; pill: Uint8Array; band: Uint8Array;
  /** cells under a routed river's band (1), and the grid's own water its routing took out (2) (riverRoute.ts) */
  routed?: Uint8Array;
}

export interface ThinOptions {
  /** water or land narrower than this, pitches, is drawn as a band */
  thinW: number;
  /** a band's middle may move this far at most from the piece's own, pitches */
  tolMax: number;
  /** the least width of a band, pitches */
  minW: number;
  /** the coast's and a band's least tolerance, cells (a straight edge drawn on the grid steps a cell) */
  tolCell: number;
}

export const THIN: ThinOptions = { thinW: 8, tolMax: 6, minW: 1.5, tolCell: 0.85 };

export interface ThinStats { pieces: number; bands: number; skipped: number; ms: number; kept?: number }

/** water (or land) as a mask of the grid */
const classMask = (G: MapGrid, water: boolean) => {
  const M = new Uint8Array(G.w * G.h);
  for (let c = 0; c < M.length; c++) M[c] = +((G.D[c] === 0 || G.D[c] === G.OUT) === water);
  return M;
};
const isZone = (G: MapGrid, v: number) => v > 0 && v < G.OUT && v !== G.NOZ;

/** One pass over the thin pieces of water (or land): each drawn again as bands, its middle straying at most 0.4 of the
 * way to the next piece of its kind (and on the water pass clear of the pills). */
export function thinPass(G: MapGrid, water: boolean, o: ThinOptions, stats: ThinStats): void {
  const t0 = performance.now();
  const { w: W, h: H, cell } = G, N = W * H, CAP = 60000;
  const M = classMask(G, water);
  const dIn = chamfer(M, W, H, false, CAP);
  const r3 = Math.round((3 * o.thinW) / 2 / cell);
  const core = new Uint8Array(N);
  for (let c = 0; c < N; c++) core[c] = +(M[c] === 1 && dIn[c] > r3);
  const dCore = chamfer(core, W, H, true, CAP);
  const thin = new Uint8Array(N);
  for (let c = 0; c < N; c++) thin[c] = +(M[c] === 1 && dCore[c] > r3);
  const dPill = water ? chamfer(G.pill, W, H, true, CAP) : null;
  const can = (c: number) => G.D[c] !== G.OUT && !G.pill[c];
  const comp = new Int32Array(N).fill(-1);
  interface Band { segs: number[]; w: number; label: number; me: number; ox: number; oy: number; ow: number; oh: number; dOther: Uint16Array }
  interface PiecePlan { me: number; cells: number[]; cleared: number[]; bands: Band[]; i0: number; j0: number; i1: number; j1: number }
  const plans: PiecePlan[] = [];
  const stack: number[] = [];
  let id = 0;
  for (let s0 = 0; s0 < N; s0++) {
    if (!thin[s0] || comp[s0] >= 0) continue;
    // the piece: thin cells joined by sides or corners
    const cells: number[] = [];
    let i0 = W, i1 = -1, j0 = H, j1 = -1, out = false, onPill = false;
    stack.length = 0;
    stack.push(s0), (comp[s0] = id);
    while (stack.length) {
      const c = stack.pop()!, i = c % W, j = (c - i) / W;
      cells.push(c);
      (i0 = Math.min(i0, i)), (i1 = Math.max(i1, i)), (j0 = Math.min(j0, j)), (j1 = Math.max(j1, j));
      if (G.D[c] === G.OUT) out = true;
      if (G.pill[c]) onPill = true;
      for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) {
        const ii = i + a, jj = j + b;
        if (ii < 0 || jj < 0 || ii >= W || jj >= H) continue;
        const u = jj * W + ii;
        if (thin[u] && comp[u] < 0) (comp[u] = id), stack.push(u);
      }
    }
    const me = id++;
    stats.pieces++;
    // a piece off the map's edge, and (on the land pass) one with a station on it, stay as they are
    if (out || onPill) {
      stats.skipped++;
      if (onPill) for (const c of cells) G.band[c] = 1;
      continue;
    }
    // a piece under 3 pitches every way (a corner the opening cut off) stays as it is
    if (Math.max(i1 - i0 + 1, j1 - j0 + 1) * cell < 3) { stats.skipped++; continue; }
    // the piece's middle: its cells thinned to lines one cell wide
    const bw = i1 - i0 + 3, bh = j1 - j0 + 3, img = new Uint8Array(bw * bh);
    for (const c of cells) { const i = c % W, j = (c - i) / W; img[(j - j0 + 1) * bw + (i - i0 + 1)] = 1; }
    skeleton(img, bw, bh);
    const chains = chainsOf(img, bw, bh);
    const toG = (p: number) => { const i = (p % bw) - 1 + i0, j = Math.floor(p / bw) - 1 + j0; return j * W + i; };
    const wOf = (c: number) => Math.max(0.5, (2 * dIn[c]) / 3 - 0.5) * cell;
    let len = 0;
    const allW: number[] = [];
    for (const ch of chains) { len += ch.px.length; for (const p of ch.px) allW.push(wOf(toG(p))); }
    allW.sort((a, b) => a - b);
    const wMed = allW.length ? allW[allW.length >> 1] : 0;
    // pieces short against their width (a corner the opening cut off) stay as they are
    if (len * cell < Math.max(3, 1.5 * wMed)) { stats.skipped++; continue; }
    // what else of this kind is near: distances from it, on the piece's box and a margin
    const pad = Math.ceil((o.tolMax + o.thinW) / cell) + 2;
    const ox = Math.max(0, i0 - pad), oy = Math.max(0, j0 - pad), ow = Math.min(W - 1, i1 + pad) - ox + 1, oh = Math.min(H - 1, j1 + pad) - oy + 1;
    const other = new Uint8Array(ow * oh);
    for (let j = 0; j < oh; j++) for (let i = 0; i < ow; i++) { const c = (j + oy) * W + i + ox; other[j * ow + i] = +(M[c] === 1 && comp[c] !== me); }
    const dOther = chamfer(other, ow, oh, true, CAP);
    // its label, where land: the zone most of its cells are in
    let label = 0;
    if (!water) {
      const cnt = new Map<number, number>();
      for (const c of cells) if (isZone(G, G.D[c])) cnt.set(G.D[c], (cnt.get(G.D[c]) ?? 0) + 1);
      let best = -1;
      label = G.NOZ;
      for (const [v, k] of cnt) if (k > best) (best = k), (label = v);
    }
    // spurs (a chain from a free end to a junction, short against the width) go
    const near = (p: number, r: number) => {
      const c = toG(p), i = c % W, j = (c - i) / W;
      for (let b = -r; b <= r; b++) for (let a = -r; a <= r; a++) { const ii = i + a, jj = j + b; if (ii < 0 || jj < 0 || ii >= W || jj >= H) continue; const u = jj * W + ii; if (M[u] === 1 && comp[u] !== me) return true; }
      return false;
    };
    const pBands: Band[] = [];
    // where a band meets the body it leaves from: the piece is kept there as it was, so no notch opens at the joint
    const joints: number[] = [];
    for (const ch of chains) {
      const n = ch.px.length;
      const ws = ch.px.map((p) => wOf(toG(p))).sort((a, b) => a - b);
      const wc = Math.round(Math.max(o.minW, ws[ws.length >> 1]) * 4) / 4;
      // Zhang-Suen erodes ends inward by ~half the width; scale body-search radius so wide necks still see their body
      const rBody = Math.max(2, Math.ceil(wc / (2 * cell)) + 1);
      const endA = ch.a === 1 ? (near(ch.px[0], rBody) ? "body" : "free") : ch.a === 0 ? "loop" : "join"; // i18n-ignore: end kinds
      const endB = ch.b === 1 ? (near(ch.px[n - 1], rBody) ? "body" : "free") : ch.b === 0 ? "loop" : "join"; // i18n-ignore: end kinds
      if (((endA === "free" && endB === "join") || (endB === "free" && endA === "join")) && n * cell < Math.max(3, 2 * wc)) continue;
      const px: number[] = [], py: number[] = [], tol: number[] = [];
      for (const p of ch.px) {
        const c = toG(p), i = c % W, j = (c - i) / W;
        px.push(G.x0 + (i + 0.5) * cell), py.push(G.y0 + (j + 0.5) * cell);
        let t = Math.min(o.tolMax, Math.max(o.tolCell * cell, 0.4 * ((dOther[(j - oy) * ow + i - ox] / 3) * cell - wc / 2)));
        if (dPill) t = Math.min(t, Math.max(0.3 * cell, (dPill[c] / 3) * cell - wc / 2 - 0.5));
        tol.push(t);
      }
      if (ch.a === 0) (px.push(px[0]), py.push(py[0]), tol.push(tol[0]));
      const fit = px.length > 1 ? fitOcti(px, py, tol) : Float64Array.of(px[0], py[0], px[0] + 1e-6, py[0]);
      const ext = (e: string) => (e === "body" ? wc / 2 + 2 * cell : e === "join" ? wc / 2 + cell : e === "loop" ? wc / 2 : wc / 2);
      pBands.push({ segs: [...fit, ext(endA), ext(endB)], w: wc, label, me, ox, oy, ow, oh, dOther });
      if (endA === "body") joints.push(px[0], py[0], wc / 2 + 2 * cell);
      if (endB === "body") joints.push(px[px.length - 1], py[py.length - 1], wc / 2 + 2 * cell);
    }
    if (!pBands.length && chains.length) { stats.skipped++; continue; }
    stats.bands += pBands.length;
    const pCleared: number[] = [];
    for (const c of cells) {
      if (!can(c)) continue;
      const x = G.x0 + ((c % W) + 0.5) * cell, y = G.y0 + (Math.floor(c / W) + 0.5) * cell;
      let atJoint = false;
      for (let q = 0; q < joints.length && !atJoint; q += 3) atJoint = Math.hypot(x - joints[q], y - joints[q + 1]) <= joints[q + 2];
      if (!atJoint) pCleared.push(c);
    }
    plans.push({ me, cells, cleared: pCleared, bands: pBands, i0, j0, i1, j1 });
  }
  // Apply each piece atomically with a LIVE owner guard (so opposing bands cannot both encroach into a 2-cell isthmus
  // from opposite sides) and a DUAL connectivity rollback check (never splitting same-kind OR opposite-kind land/water).
  const owner = new Int32Array(N).fill(-1);
  for (let c = 0; c < N; c++) if (M[c] === 1) owner[c] = comp[c] >= 0 ? comp[c] : -2;
  const preKind = Uint8Array.from(M);
  const fresh = new Uint8Array(N);
  const now = (c: number) => (G.D[c] === 0 || G.D[c] === G.OUT) === water;
  const lab0 = new Int32Array(N).fill(-1), lab1 = new Int32Array(N).fill(-1), savedMark = new Int32Array(N);
  let mark = 0, saveId = 0;
  const fill = (lab: Int32Array, is: (c: number) => boolean, c0: number, bi0: number, bj0: number, bi1: number, bj1: number) => {
    stack.length = 0;
    stack.push(c0), (lab[c0] = mark);
    let cells = 0, edge = false, hasPill = false;
    while (stack.length) {
      const c = stack.pop()!, i = c % W, j = (c - i) / W;
      cells++;
      if (i === bi0 || i === bi1 || j === bj0 || j === bj1) edge = true;
      if (G.pill[c]) hasPill = true;
      for (const [a, b] of SIDES) { const ii = i + a, jj = j + b, u = jj * W + ii; if (ii >= bi0 && jj >= bj0 && ii <= bi1 && jj <= bj1 && lab[u] !== mark && is(u)) (lab[u] = mark), stack.push(u); }
    }
    return { cells, edge, hasPill };
  };
  const oppMinCells = Math.max(4, Math.floor((water ? 25 : 35) / (cell * cell)));
  const isSplit = (touch: number[], checkSame: boolean, bi0: number, bj0: number, bi1: number, bj1: number): boolean => {
    if (touch.length < 2) return false;
    const wasFn = checkSame ? (c: number) => preKind[c] === 1 : (c: number) => preKind[c] === 0;
    const nowFn = checkSame ? now : (c: number) => !now(c);
    const first = mark + 1;
    for (const c0 of touch) if (lab0[c0] < first && wasFn(c0)) { mark++; fill(lab0, wasFn, c0, bi0, bj0, bi1, bj1); }
    for (let g = first, last = mark; g <= last; g++) {
      const at = touch.filter((c) => lab0[c] === g && nowFn(c));
      if (at.length < 2) continue;
      if (checkSame) {
        const m1 = ++mark;
        fill(lab1, nowFn, at[0], bi0, bj0, bi1, bj1);
        if (at.some((c) => lab1[c] !== m1)) return true;
      } else {
        // For opposite-kind checks (e.g. a water band straightening a shore), ignore tiny coastal nibs/bumps
        // clipped off: only roll back if 2+ substantial pieces (reaching the box boundary, >= oppMinCells, or a pill) split.
        const subFirst = mark + 1;
        let big = 0;
        for (const c of at) {
          if (lab1[c] >= subFirst) continue;
          mark++;
          const info = fill(lab1, nowFn, c, bi0, bj0, bi1, bj1);
          if (info.edge || info.hasPill || info.cells >= oppMinCells) {
            big++;
            if (big >= 2) return true;
          }
        }
      }
    }
    return false;
  };
  /** live chamfer < GUARD (5) check: any of the 8 immediate neighbors owned by another piece of this kind blocks painting */
  const nearOtherLive = (i: number, j: number, me: number) => {
    for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) {
      if (!a && !b) continue;
      const ii = i + a, jj = j + b;
      if (ii < 0 || jj < 0 || ii >= W || jj >= H) continue;
      const ow = owner[jj * W + ii];
      if (ow !== -1 && ow !== me) return true;
    }
    return false;
  };
  const savedC: number[] = [], savedD: number[] = [], savedBand: number[] = [], savedOwn: number[] = [], savedFresh: number[] = [];
  const padBox = Math.ceil(o.thinW / cell) + 2;
  for (const p of plans) {
    const sid = ++saveId;
    savedC.length = savedD.length = savedBand.length = savedOwn.length = savedFresh.length = 0;
    const save = (c: number) => {
      if (savedMark[c] === sid) return;
      savedMark[c] = sid;
      savedC.push(c); savedD.push(G.D[c]); savedBand.push(G.band[c]); savedOwn.push(owner[c]); savedFresh.push(fresh[c]);
    };
    let bi0 = p.i0, bj0 = p.j0, bi1 = p.i1, bj1 = p.j1;
    for (const c of p.cleared) {
      save(c);
      G.D[c] = water ? G.NOZ : 0;
      owner[c] = -1;
      if (water) fresh[c] = 1;
    }
    for (const b of p.bands) {
      const v = b.segs, m = (v.length - 2) / 2, eA = v[v.length - 2], eB = v[v.length - 1], hw = b.w / 2;
      for (let k = 0; k + 1 < m; k++) {
        const ax = v[k * 2], ay = v[k * 2 + 1], bx = v[k * 2 + 2], by = v[k * 2 + 3], l = Math.hypot(bx - ax, by - ay);
        const ux = l > 1e-9 ? (bx - ax) / l : 1, uy = l > 1e-9 ? (by - ay) / l : 0;
        const s0 = -(k === 0 ? eA : hw), s1 = l + (k + 2 === m ? eB : hw);
        const xs = [ax + ux * s0 - uy * hw, ax + ux * s0 + uy * hw, ax + ux * s1 - uy * hw, ax + ux * s1 + uy * hw], ys = [ay + uy * s0 + ux * hw, ay + uy * s0 - ux * hw, ay + uy * s1 + ux * hw, ay + uy * s1 - ux * hw];
        const ci0 = Math.max(0, Math.floor((Math.min(...xs) - G.x0) / cell)), ci1 = Math.min(W - 1, Math.floor((Math.max(...xs) - G.x0) / cell));
        const cj0 = Math.max(0, Math.floor((Math.min(...ys) - G.y0) / cell)), cj1 = Math.min(H - 1, Math.floor((Math.max(...ys) - G.y0) / cell));
        (bi0 = Math.min(bi0, ci0)), (bi1 = Math.max(bi1, ci1)), (bj0 = Math.min(bj0, cj0)), (bj1 = Math.max(bj1, cj1));
        for (let j = cj0; j <= cj1; j++) for (let i = ci0; i <= ci1; i++) {
          const x = G.x0 + (i + 0.5) * cell - ax, y = G.y0 + (j + 0.5) * cell - ay, al = x * ux + y * uy, ac = -x * uy + y * ux;
          if (al < s0 || al > s1 || Math.abs(ac) > hw) continue;
          const c = j * W + i;
          if (!can(c)) continue;
          if (comp[c] !== b.me) {
            const li = i - b.ox, lj = j - b.oy;
            if (li >= 0 && lj >= 0 && li < b.ow && lj < b.oh && b.dOther[lj * b.ow + li] < GUARD) continue;
            if (nearOtherLive(i, j, b.me)) continue;
          }
          save(c);
          G.D[c] = water ? 0 : b.label;
          fresh[c] = 0;
          G.band[c] = 1;
          owner[c] = b.me;
        }
      }
    }
    const xb0 = Math.max(0, bi0 - padBox), yb0 = Math.max(0, bj0 - padBox), xb1 = Math.min(W - 1, bi1 + padBox), yb1 = Math.min(H - 1, bj1 + padBox);
    // Collect boundary neighbors of cells whose kind actually flipped
    const sameTouch: number[] = [], oppTouch: number[] = [];
    for (let q = 0; q < savedC.length; q++) {
      const c = savedC[q], wasS = preKind[c] === 1, nowS = now(c);
      if (wasS === nowS) continue;
      const i = c % W, j = (c - i) / W;
      for (const [a, b] of SIDES) {
        const ii = i + a, jj = j + b;
        if (ii < xb0 || jj < yb0 || ii > xb1 || jj > yb1) continue;
        const u = jj * W + ii;
        if (wasS && !nowS && preKind[u] === 1 && now(u)) sameTouch.push(u);
        else if (!wasS && nowS && preKind[u] === 0 && !now(u)) oppTouch.push(u);
      }
    }
    if (isSplit(sameTouch, true, xb0, yb0, xb1, yb1) || isSplit(oppTouch, false, xb0, yb0, xb1, yb1)) {
      for (let q = 0; q < savedC.length; q++) {
        const c = savedC[q];
        (G.D[c] = savedD[q]), (G.band[c] = savedBand[q]), (owner[c] = savedOwn[q]), (fresh[c] = savedFresh[q]);
      }
      stats.kept = (stats.kept ?? 0) + 1;
    } else {
      for (let q = 0; q < savedC.length; q++) { const c = savedC[q]; preKind[c] = now(c) ? 1 : 0; }
    }
  }
  // land given back by the water's bands takes the zone beside it
  if (water) fillZones(G, fresh);
  stats.ms += performance.now() - t0;
}

/** Nibs and notches a cell or two across, left where bands meet what they leave from and on the grid's own edges, go:
 * land opened by a 3 by 3 square (what does not hold one goes to water), then water likewise; never a pill's or a
 * band's cells, and only a cell whose eight neighbours hold one run of each kind, so no shape is cut in two or joined to
 * another. A straight edge at 0, 45 or 90 degrees is kept as it is. */
export function smoothEdges(G: MapGrid) {
  const { w: W, h: H } = G, N = W * H;
  // a 3 by 3 square's min (or max) as a row pass then a column pass
  const box3 = (A: Uint8Array, max: boolean) => {
    const R = new Uint8Array(N), O = new Uint8Array(N);
    for (let j = 0; j < H; j++) for (let i = 0, c = j * W; i < W; i++, c++) {
      const l = i > 0 ? A[c - 1] : A[c], r = i + 1 < W ? A[c + 1] : A[c];
      R[c] = max ? l | A[c] | r : l & A[c] & r;
    }
    for (let c = 0; c < N; c++) {
      const u = c >= W ? R[c - W] : R[c], d = c + W < N ? R[c + W] : R[c];
      O[c] = max ? u | R[c] | d : u & R[c] & d;
    }
    return O;
  };
  for (const water of [false, true]) {
    const M = classMask(G, water), held = box3(box3(M, false), true);
    const fresh = new Uint8Array(N), wet = (c: number) => G.D[c] === 0 || G.D[c] === G.OUT, RING = [-W - 1, -W, -W + 1, 1, W + 1, W, W - 1, -1];
    for (let j = 1; j + 1 < H; j++) for (let i = 1; i + 1 < W; i++) {
      const c = j * W + i;
      if (!M[c] || held[c] || G.D[c] === G.OUT || G.pill[c] || G.band[c]) continue;
      // only where it changes no shape's connections: round its eight neighbours, one run of each kind
      let runs = 0;
      for (let q = 0; q < 8; q++) if (wet(c + RING[q]) !== wet(c + RING[(q + 1) % 8])) runs++;
      if (runs !== 2) continue;
      if (water) (G.D[c] = G.NOZ), (fresh[c] = 1);
      else G.D[c] = 0;
    }
    if (water) fillZones(G, fresh);
  }
}

/** cells marked `fresh` (land with no zone yet) take the zone of the nearest zoned land, by steps of a side */
export function fillZones(G: MapGrid, fresh: Uint8Array) {
  const { w: W, h: H } = G, N = W * H, q: number[] = [];
  // the first of c's side neighbours (left, right, up, down) that is zoned and not fresh, -1 none
  const zonedBy = (c: number) => {
    const i = c % W, ok = (u: number) => !fresh[u] && isZone(G, G.D[u]);
    return i > 0 && ok(c - 1) ? c - 1 : i < W - 1 && ok(c + 1) ? c + 1 : c >= W && ok(c - W) ? c - W : c + W < N && ok(c + W) ? c + W : -1;
  };
  for (let c = 0; c < N; c++) if (fresh[c] && G.D[c] === G.NOZ && zonedBy(c) >= 0) q.push(c);
  for (let k = 0; k < q.length; k++) {
    const c = q[k];
    if (!fresh[c]) continue;
    const u0 = zonedBy(c);
    if (u0 < 0) continue;
    (G.D[c] = G.D[u0]), (fresh[c] = 0);
    const i = c % W, add = (u: number) => { if (fresh[u] && G.D[u] === G.NOZ) q.push(u); };
    if (i > 0) add(c - 1);
    if (i < W - 1) add(c + 1);
    if (c >= W) add(c - W);
    if (c + W < N) add(c + W);
  }
}

/** Zhang and Suen's thinning (1984) of a 0/1 image with a blank border, in place */
function skeleton(img: Uint8Array, bw: number, bh: number) {
  const del: number[] = [];
  for (let changed = true; changed; ) {
    changed = false;
    for (let step = 0; step < 2; step++) {
      del.length = 0;
      for (let j = 1; j < bh - 1; j++) for (let i = 1; i < bw - 1; i++) {
        const c = j * bw + i;
        if (!img[c]) continue;
        const p2 = img[c - bw], p3 = img[c - bw + 1], p4 = img[c + 1], p5 = img[c + bw + 1], p6 = img[c + bw], p7 = img[c + bw - 1], p8 = img[c - 1], p9 = img[c - bw - 1];
        const B = p2 + p3 + p4 + p5 + p6 + p7 + p8 + p9;
        if (B < 2 || B > 6) continue;
        const A = +(!p2 && !!p3) + +(!p3 && !!p4) + +(!p4 && !!p5) + +(!p5 && !!p6) + +(!p6 && !!p7) + +(!p7 && !!p8) + +(!p8 && !!p9) + +(!p9 && !!p2);
        if (A !== 1) continue;
        if (step === 0 ? (p2 && p4 && p6) || (p4 && p6 && p8) : (p2 && p4 && p8) || (p2 && p6 && p8)) continue;
        del.push(c);
      }
      for (const c of del) img[c] = 0;
      if (del.length) changed = true;
    }
  }
}

/** a skeleton's lines between its ends and junctions: per chain its pixels and what each end is (1 an end, 3 a
 * junction, 0 a closed loop) */
function chainsOf(img: Uint8Array, bw: number, bh: number): { px: number[]; a: number; b: number }[] {
  // neighbours: by sides, and by corners where neither side between is set (so a step is not a junction)
  const nb = (c: number) => {
    const out: number[] = [];
    const up = img[c - bw], dn = img[c + bw], lf = img[c - 1], rt = img[c + 1];
    if (up) out.push(c - bw);
    if (dn) out.push(c + bw);
    if (lf) out.push(c - 1);
    if (rt) out.push(c + 1);
    if (img[c - bw - 1] && !up && !lf) out.push(c - bw - 1);
    if (img[c - bw + 1] && !up && !rt) out.push(c - bw + 1);
    if (img[c + bw - 1] && !dn && !lf) out.push(c + bw - 1);
    if (img[c + bw + 1] && !dn && !rt) out.push(c + bw + 1);
    return out;
  };
  const deg = new Map<number, number[]>();
  for (let c = 0; c < bw * bh; c++) if (img[c]) deg.set(c, nb(c));
  const used = new Set<string>(), ek = (a: number, b: number) => (a < b ? `${a},${b}` : `${b},${a}`);
  const chains: { px: number[]; a: number; b: number }[] = [];
  const walk = (s: number, nx: number) => {
    const px = [s];
    let a = s, b = nx;
    for (;;) {
      used.add(ek(a, b)), px.push(b);
      const ns = deg.get(b)!;
      if (ns.length !== 2 || b === s) break;
      const c = ns[0] === a ? ns[1] : ns[0];
      if (used.has(ek(b, c))) break;
      (a = b), (b = c);
    }
    return px;
  };
  const kind = (c: number) => { const k = deg.get(c)!.length; return k === 2 ? 2 : k <= 1 ? 1 : 3; };
  for (const [c, ns] of deg) {
    if (ns.length === 2) continue;
    if (!ns.length) { chains.push({ px: [c], a: 1, b: 1 }); continue; }
    for (const u of ns) if (!used.has(ek(c, u))) { const px = walk(c, u); chains.push({ px, a: kind(c), b: kind(px[px.length - 1]) }); }
  }
  for (const [c, ns] of deg) for (const u of ns) if (!used.has(ek(c, u))) { const px = walk(c, u); chains.push({ px: px[0] === px[px.length - 1] ? px.slice(0, -1) : px, a: 0, b: 0 }); }
  return chains;
}

/** the carried map (sheetLines.ts `Carry`'s lattice) at a place on the ground, pitches */
export interface CarryMap { at(x: number, y: number): [number, number] }

/** a band drawn outside its own piece keeps this far (chamfer units, 3 a cell) from another piece of its kind */
const GUARD = 5;
const SIDES = [[1, 0], [-1, 0], [0, 1], [0, -1]];

/** a rejoining's way: water carried there costs a step a cell, other land LAND_STEP (round a pill); it looks within
 * REJOIN_PAD pitches of the gap */
const LAND_STEP = 6, REJOIN_PAD = 12;

/**
 * T-3839: water as carried onto the grid (`wet0`) that the pills and the cleaning took out where it joined two pieces of
 * water (a pill's land across a narrow river, the majority, a thin piece's band falling short) is a gap: where the water
 * round a gap, within REJOIN_PAD of it, is in two pieces or more of at least `minCells`, they are joined again by the
 * cheapest way by sides through the gap (land round a pill dearer, never a pill or what a routed river took out), carved
 * `rad` pitches round. A routed river's band counts as water. Returns the ways carved.
 */
export function rejoinWater(G: MapGrid, wet0: Uint8Array, minCells: number, rad: number): number {
  const { w: W, h: H, D, OUT } = G, N = W * H, R = G.routed;
  // per cell: 1 water now, 2 a gap (water as carried, taken out), 0 other
  const kind = new Uint8Array(N);
  for (let c = 0; c < N; c++) kind[c] = D[c] === 0 || D[c] === OUT || (R && R[c] === 1) ? 1 : wet0[c] === 1 && !(R && R[c] === 2) ? 2 : 0;
  const wet = (c: number) => kind[c] === 1, gapAt = (c: number) => kind[c] === 2;
  /** c's neighbour by side k (0 left, 1 right, 2 up, 3 down), -1 off the grid */
  const side = (c: number, k: number) => { const i = c % W; return k === 0 ? (i > 0 ? c - 1 : -1) : k === 1 ? (i < W - 1 ? c + 1 : -1) : k === 2 ? c - W : c + W < N ? c + W : -1; };
  // whether the water now at a cell is a piece of at least minCells by sides: found once per piece, stopping at minCells
  let big: Uint8Array | null = null, seen: Int32Array | null = null;
  const st: number[] = [], st2: number[] = [];
  let walks = 1;
  const bigAt = (c0: number) => {
    const B: Uint8Array = (big ??= new Uint8Array(N)), S: Int32Array = (seen ??= new Int32Array(N));
    if (B[c0]) return B[c0] === 1;
    const id = walks++, got: number[] = [c0];
    (S[c0] = id), st2.push(c0);
    while (st2.length && got.length < minCells) {
      const c = st2.pop()!;
      for (let e = 0; e < 4; e++) { const u = side(c, e); if (u >= 0 && S[u] !== id && kind[u] === 1) (S[u] = id), st2.push(u), got.push(u); }
    }
    const v = got.length >= minCells ? 1 : 2;
    for (const c of got) B[c] = v;
    st2.length = 0;
    return v === 1;
  };
  const pad = Math.ceil(REJOIN_PAD / G.cell) + 1, r = Math.max(0, Math.ceil(rad / G.cell - 0.5));
  // ids and marks count from 1 (0 none); the way's costs and steps made the first time one is looked for
  const gap = new Int32Array(N), onTouch = new Int32Array(N), loc = new Int32Array(N);
  let cost: Float64Array | null = null, from: Int32Array | null = null, dryLoc: Int32Array | null = null;
  let dryMark = 0;
  const hc: number[] = [], hk: number[] = [], touched: number[] = [];
  const push = (c: number, k: number) => {
    let i = hc.length;
    hc.push(c), hk.push(k);
    while (i > 0) { const p = (i - 1) >> 1; if (hk[p] <= k) break; (hc[i] = hc[p]), (hk[i] = hk[p]), (i = p); }
    (hc[i] = c), (hk[i] = k);
  };
  const pop = () => {
    const c = hc[0], lc = hc.pop()!, lk = hk.pop()!;
    if (hc.length) {
      let i = 0;
      for (;;) { let m = 2 * i + 1; if (m >= hc.length) break; if (m + 1 < hc.length && hk[m + 1] < hk[m]) m++; if (hk[m] >= lk) break; (hc[i] = hc[m]), (hk[i] = hk[m]), (i = m); }
      (hc[i] = lc), (hk[i] = lk);
    }
    return c;
  };
  let carved = 0, gaps = 1, mark = 0;
  for (let s0 = 0; s0 < N; s0++) {
    if (!gapAt(s0) || gap[s0]) continue;
    // the gap: cells by sides or corners, and the water now touching it by sides
    const g = gaps++, cells: number[] = [], touch: number[] = [];
    let i0 = W, j0 = H, i1 = -1, j1 = -1;
    (gap[s0] = g), st.push(s0);
    while (st.length) {
      const c = st.pop()!, i = c % W, j = (c - i) / W;
      cells.push(c);
      (i0 = Math.min(i0, i)), (i1 = Math.max(i1, i)), (j0 = Math.min(j0, j)), (j1 = Math.max(j1, j));
      for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) {
        const ii = i + a, jj = j + b, u = jj * W + ii;
        if (ii < 0 || jj < 0 || ii >= W || jj >= H) continue;
        if (gapAt(u)) { if (!gap[u]) (gap[u] = g), st.push(u); }
        else if (!(a && b) && wet(u) && bigAt(u)) touch.push(u);
      }
    }
    if (touch.length < 2) continue;
    let nt = 0;
    for (const c of touch) if (onTouch[c] !== g + 1) (onTouch[c] = g + 1), (touch[nt++] = c);
    touch.length = nt;
    if (nt < 2) continue;
    const bi0 = Math.max(0, i0 - pad), bj0 = Math.max(0, j0 - pad), bi1 = Math.min(W - 1, i1 + pad), bj1 = Math.min(H - 1, j1 + pad);
    const inBox = (u: number) => { const i = u % W, j = (u - i) / W; return i >= bi0 && i <= bi1 && j >= bj0 && j <= bj1; };
    // the water round it as pieces within the box, breadth first from each touching cell, stopping once every touching
    // cell is found (most gaps are a nib of a coast, its touching cells joined a few cells away)
    const first = mark + 1;
    let left = touch.length;
    for (const c of touch) {
      if (loc[c] >= first) continue;
      const m = ++mark;
      (loc[c] = m), left--;
      st.length = 0;
      st.push(c);
      for (let q = 0; q < st.length && left > 0; q++) {
        const v = st[q];
        for (let e = 0; e < 4; e++) {
          const u = side(v, e);
          if (u < 0 || loc[u] >= first || kind[u] !== 1 || !inBox(u)) continue;
          (loc[u] = m), st.push(u);
          if (onTouch[u] === g + 1) left--;
        }
      }
      st.length = 0;
      if (m === first && left === 0) break;
    }
    if (mark === first) continue;
    // Complete each D-water piece's flood-fill in the local box and label 4-connected wet0 components in the box.
    // Only join D-water pieces that actually shared a wet0 component here: if thinPass shifted a narrow peninsula
    // (e.g. Sandy Hook) sideways over wet0 water, the bay on its west and ocean on its east were NEVER connected
    // in wet0 inside this box, so rejoinWater must not dig a canal through the shifted peninsula!
    const bw = bi1 - bi0 + 1, bh = bj1 - bj0 + 1;
    const doneM = new Set<number>();
    for (const c of touch) {
      const m = loc[c];
      if (doneM.has(m)) continue;
      doneM.add(m);
      st.length = 0;
      for (let j = bj0; j <= bj1; j++) for (let i = bi0; i <= bi1; i++) {
        const u = j * W + i;
        if (loc[u] === m) st.push(u);
      }
      for (let q = 0; q < st.length; q++) {
        const v = st[q];
        for (let e = 0; e < 4; e++) {
          const u = side(v, e);
          if (u < 0 || loc[u] >= first || kind[u] !== 1 || !inBox(u)) continue;
          (loc[u] = m), st.push(u);
        }
      }
      st.length = 0;
    }
    const w0Lab = new Int32Array(bw * bh);
    let nW0 = 0;
    for (let bj = 0; bj < bh; bj++) for (let bi = 0; bi < bw; bi++) {
      const li = bj * bw + bi, g0 = (bj0 + bj) * W + (bi0 + bi);
      if (w0Lab[li] || wet0[g0] !== 1 || (R && R[g0] === 2)) continue;
      const wid = ++nW0;
      w0Lab[li] = wid;
      st.length = 0;
      st.push(li);
      while (st.length) {
        const p = st.pop()!, pi = p % bw, pj = (p - pi) / bw;
        for (const [a, b] of SIDES) {
          const ni = pi + a, nj = pj + b;
          if (ni < 0 || nj < 0 || ni >= bw || nj >= bh) continue;
          const np = nj * bw + ni, ng = (bj0 + nj) * W + (bi0 + ni);
          if (!w0Lab[np] && wet0[ng] === 1 && !(R && R[ng] === 2)) (w0Lab[np] = wid), st.push(np);
        }
      }
    }
    // Union-find D-water pieces (0..nP-1 for first..mark) that share a wet0 component inside the local box
    const nP = mark - first + 1;
    const uf = Int32Array.from({ length: nP }, (_, i) => i);
    const ufFind = (x: number): number => { while (uf[x] !== x) (uf[x] = uf[uf[x]]), (x = uf[x]); return x; };
    const w0Owner = new Int32Array(nW0 + 1).fill(-1);
    for (let bj = 0; bj < bh; bj++) for (let bi = 0; bi < bw; bi++) {
      const wid = w0Lab[bj * bw + bi];
      if (!wid) continue;
      const m = loc[(bj0 + bj) * W + (bi0 + bi)];
      if (m < first) continue;
      const pid = m - first;
      if (w0Owner[wid] < 0) w0Owner[wid] = pid;
      else { const ra = ufFind(w0Owner[wid]), rb = ufFind(pid); if (ra !== rb) uf[ra] = rb; }
    }
    const wetGroups = new Map<number, number[]>();
    for (const c of touch) {
      const r0 = ufFind(loc[c] - first);
      let l = wetGroups.get(r0);
      if (!l) wetGroups.set(r0, (l = []));
      l.push(c);
    }
    // join only pieces within each group that shared a wet0 component
    const K: Float64Array = (cost ??= new Float64Array(N).fill(Infinity)), F: Int32Array = (from ??= new Int32Array(N).fill(-1));
    for (const gTouch of wetGroups.values()) {
      const firstPiece = loc[gTouch[0]];
      if (gTouch.every((c) => loc[c] === firstPiece)) continue;
      const joinedTo = new Map<number, number>();
      const rootOf = (m: number): number => { let v = m; while (joinedTo.has(v)) v = joinedTo.get(v)!; return v; };
      const groupSet = new Set(gTouch.map((c) => loc[c]));
      for (let guard = 0; guard < groupSet.size - 1; guard++) {
        const base = rootOf(loc[gTouch[0]]);
        if (gTouch.every((c) => rootOf(loc[c]) === base)) break;
        (hc.length = 0), (hk.length = 0);
        for (const c of gTouch) if (rootOf(loc[c]) === base) { K[c] = 0; touched.push(c); push(c, 0); }
        let hit = -1;
        while (hc.length) {
          const k0 = hk[0], c = pop();
          if (k0 > K[c]) continue;
          if (groupSet.has(loc[c]) && rootOf(loc[c]) !== base) { hit = c; break; }
          for (let e = 0; e < 4; e++) {
            const u = side(c, e);
            if (u < 0 || !inBox(u) || G.pill[u] || (R && R[u] === 2)) continue;
            const own = groupSet.has(loc[u]) && rootOf(loc[u]) === base;
            const k = K[c] + (own ? 0 : gap[u] === g || groupSet.has(loc[u]) ? 1 : LAND_STEP);
            if (k >= K[u]) continue;
            (K[u] = k), (F[u] = c), touched.push(u), push(u, k);
          }
        }
        if (hit < 0) {
          for (const c of touched) (K[c] = Infinity), (F[c] = -1);
          touched.length = 0;
          break;
        }
        // Carve the bridge, but never by severing land that was connected across non-gap (LAND_STEP) cells:
        // try full radius r first, fall back to r = 0 if needed, and skip if even r = 0 splits land across non-gap cells.
        const carve = (radTry: number): boolean => {
          const undoC: number[] = [], undoD: number[] = [], undoK: number[] = [];
          let touchedLand = false;
          for (let v = F[hit]; v >= 0 && !(groupSet.has(loc[v]) && rootOf(loc[v]) === base); v = F[v]) {
            const i = v % W, j = (v - i) / W;
            for (let b = -radTry; b <= radTry; b++) for (let a = -radTry; a <= radTry; a++) {
              const ii = i + a, jj = j + b, u = jj * W + ii;
              if (ii < 0 || jj < 0 || ii >= W || jj >= H || ((a || b) && radTry > 0 && (a * a + b * b) * G.cell * G.cell > rad * rad + 1e-9)) continue;
              if (G.pill[u] || (R && R[u] === 2) || D[u] === 0 || D[u] === OUT) continue;
              if (gap[u] !== g) touchedLand = true;
              undoC.push(u); undoD.push(D[u]); undoK.push(kind[u]);
              (D[u] = 0), (kind[u] = 1);
            }
          }
          if (!touchedLand || !undoC.length) return true;
          // Check if carving disconnected adjacent dry cells in the local box (bi0..bi1, bj0..bj1)
          const dryTouch: number[] = [];
          for (const u of undoC) for (let e = 0; e < 4; e++) {
            const nb = side(u, e);
            if (nb >= 0 && inBox(nb) && kind[nb] !== 1) dryTouch.push(nb);
          }
          if (dryTouch.length >= 2) {
            const DL: Int32Array = (dryLoc ??= new Int32Array(N));
            const undoSet = new Set(undoC), drySet = new Set(dryTouch);
            const preDry = (c: number) => kind[c] !== 1 || undoSet.has(c);
            const nowDry = (c: number) => kind[c] !== 1;
            const m0 = ++dryMark;
            st.length = 0;
            const groups = new Map<number, number[]>();
            for (const c0 of dryTouch) {
              if (DL[c0] >= m0) continue;
              const mg = ++dryMark;
              const members: number[] = [];
              (DL[c0] = mg), st.push(c0);
              while (st.length) {
                const c = st.pop()!;
                if (nowDry(c) && drySet.has(c)) members.push(c);
                for (let e = 0; e < 4; e++) { const nb = side(c, e); if (nb >= 0 && inBox(nb) && DL[nb] < m0 && preDry(nb)) (DL[nb] = mg), st.push(nb); }
              }
              if (members.length >= 2) groups.set(mg, members);
            }
            let split = false;
            for (const members of groups.values()) {
              const m1 = ++dryMark;
              (DL[members[0]] = m1), st.push(members[0]);
              while (st.length) {
                const c = st.pop()!;
                for (let e = 0; e < 4; e++) { const nb = side(c, e); if (nb >= 0 && inBox(nb) && DL[nb] !== m1 && nowDry(nb)) (DL[nb] = m1), st.push(nb); }
              }
              if (members.some((c) => DL[c] !== m1)) { split = true; break; }
            }
            if (split) {
              for (let q = 0; q < undoC.length; q++) (D[undoC[q]] = undoD[q]), (kind[undoC[q]] = undoK[q]);
              return false;
            }
          }
          return true;
        };
        const didCarve = carve(r) || (r > 0 && carve(0));
        for (const c of touched) (K[c] = Infinity), (F[c] = -1);
        touched.length = 0;
        joinedTo.set(rootOf(loc[hit]), base);
        if (didCarve) carved++;
      }
    }
  }
  return carved;
}
