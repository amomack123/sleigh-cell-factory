// Distance queries for capsule collision checks against axis-aligned boxes and other capsules.

import { add, dot, scale, sub } from "./math";
import type { Box, Vec3 } from "./types";

/** Euclidean distance from a point to an axis-aligned box (0 if inside). */
export function distPointBox(p: Vec3, b: Box): number {
  let s = 0;
  for (let k = 0; k < 3; k++) {
    const d = Math.max(b.min_m[k] - p[k], 0, p[k] - b.max_m[k]);
    s += d * d;
  }
  return Math.sqrt(s);
}

/**
 * Distance from a segment to a box. The point-to-box distance is convex along the segment,
 * so a golden-section search finds the minimum exactly (to ~1e-9 of the segment length).
 * Unlike fixed sampling, this cannot step over a thin plate.
 */
export function distSegmentBox(a: Vec3, b: Vec3, box: Box): number {
  const ab = sub(b, a);
  const f = (t: number) => distPointBox(add(a, scale(ab, t)), box);
  // fast exits: an endpoint inside, or the segment's bounding box clear of the box by more than 0
  const fa = f(0), fb = f(1);
  if (fa === 0 || fb === 0) return 0;
  const g = (Math.sqrt(5) - 1) / 2;
  let lo = 0, hi = 1;
  let x1 = hi - g * (hi - lo), x2 = lo + g * (hi - lo);
  let f1 = f(x1), f2 = f(x2);
  for (let i = 0; i < 48; i++) {
    if (f1 === 0 || f2 === 0) return 0;
    if (f1 < f2) { hi = x2; x2 = x1; f2 = f1; x1 = hi - g * (hi - lo); f1 = f(x1); }
    else { lo = x1; x1 = x2; f1 = f2; x2 = lo + g * (hi - lo); f2 = f(x2); }
  }
  return Math.min(fa, fb, f1, f2);
}

/** Exact closest distance between segments p1-q1 and p2-q2 (Ericson, Real-Time Collision Detection 5.1.9). */
export function distSegmentSegment(p1: Vec3, q1: Vec3, p2: Vec3, q2: Vec3): number {
  const d1 = sub(q1, p1), d2 = sub(q2, p2), r = sub(p1, p2);
  const a = dot(d1, d1), e = dot(d2, d2), f = dot(d2, r);
  const EPS = 1e-15;
  let s: number, t: number;
  if (a <= EPS && e <= EPS) return Math.sqrt(dot(r, r));
  if (a <= EPS) { s = 0; t = clamp01(f / e); }
  else {
    const c = dot(d1, r);
    if (e <= EPS) { t = 0; s = clamp01(-c / a); }
    else {
      const b = dot(d1, d2), denom = a * e - b * b;
      s = denom > EPS ? clamp01((b * f - c * e) / denom) : 0;
      t = (b * s + f) / e;
      if (t < 0) { t = 0; s = clamp01(-c / a); }
      else if (t > 1) { t = 1; s = clamp01((b - c) / a); }
    }
  }
  const c1 = add(p1, scale(d1, s)), c2 = add(p2, scale(d2, t));
  const d = sub(c1, c2);
  return Math.sqrt(dot(d, d));
}

const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);

/** Does a capsule (segment + radius) intersect a box? */
export const capsuleHitsBox = (a: Vec3, b: Vec3, r: number, box: Box) => distSegmentBox(a, b, box) < r;
