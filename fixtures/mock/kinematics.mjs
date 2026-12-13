// MOCK TOOLING. Forward kinematics, a small damped-least-squares IK and trapezoid timing,
// used only by the mock fixture generator. This is not the solver.
// OPW convention (opw_kinematics): theta_i = q_rad[i] * sign_corrections[i] - offsets_rad[i].

export const deg = (d) => (d * Math.PI) / 180;

export function rpyToR([r, p, y]) {
  const cr = Math.cos(r), sr = Math.sin(r), cp = Math.cos(p), sp = Math.sin(p), cy = Math.cos(y), sy = Math.sin(y);
  // R = Rz(yaw) * Ry(pitch) * Rx(roll)
  return [
    [cy * cp, cy * sp * sr - sy * cr, cy * sp * cr + sy * sr],
    [sy * cp, sy * sp * sr + cy * cr, sy * sp * cr - cy * sr],
    [-sp, cp * sr, cp * cr],
  ];
}

export const matMul = (A, B) => A.map((row) => [0, 1, 2].map((j) => row[0] * B[0][j] + row[1] * B[1][j] + row[2] * B[2][j]));
export const matVec = (A, v) => A.map((row) => row[0] * v[0] + row[1] * v[1] + row[2] * v[2]);
export const transpose = (A) => [0, 1, 2].map((i) => [0, 1, 2].map((j) => A[j][i]));
export const add = (a, b) => a.map((x, i) => x + b[i]);
export const sub = (a, b) => a.map((x, i) => x - b[i]);
export const scale = (a, s) => a.map((x) => x * s);
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const norm = (a) => Math.hypot(a[0], a[1], a[2]);
export const unit = (a) => scale(a, 1 / norm(a));
export const compose = (T1, T2) => ({ p: add(T1.p, matVec(T1.R, T2.p)), R: matMul(T1.R, T2.R) });
export const poseFromSpec = (s) => ({ p: s.p_m.slice(), R: rpyToR(s.rpy_rad) });

/** OPW forward kinematics: pose of the OPW end frame (URDF tool0) in the robot base_link frame. */
export function opwFk(k, q) {
  const t = q.map((qi, i) => qi * k.sign_corrections[i] - k.offsets_rad[i]);
  const psi3 = Math.atan2(k.a2_m, k.c3_m);
  const kk = Math.hypot(k.a2_m, k.c3_m);
  const cx1 = k.c2_m * Math.sin(t[1]) + kk * Math.sin(t[1] + t[2] + psi3) + k.a1_m;
  const cy1 = k.b_m;
  const cz1 = k.c2_m * Math.cos(t[1]) + kk * Math.cos(t[1] + t[2] + psi3);
  const c0 = [cx1 * Math.cos(t[0]) - cy1 * Math.sin(t[0]), cx1 * Math.sin(t[0]) + cy1 * Math.cos(t[0]), cz1 + k.c1_m];
  const [s1, s2, s3, s4, s5, s6] = t.map(Math.sin);
  const [c1, c2, c3, c4, c5, c6] = t.map(Math.cos);
  const r0c = [
    [c1 * c2 * c3 - c1 * s2 * s3, -s1, c1 * c2 * s3 + c1 * s2 * c3],
    [s1 * c2 * c3 - s1 * s2 * s3, c1, s1 * c2 * s3 + s1 * s2 * c3],
    [-s2 * c3 - c2 * s3, 0, -s2 * s3 + c2 * c3],
  ];
  const rce = [
    [c4 * c5 * c6 - s4 * s6, -c4 * c5 * s6 - s4 * c6, c4 * s5],
    [s4 * c5 * c6 + c4 * s6, -s4 * c5 * s6 + c4 * c6, s4 * s5],
    [-s5 * c6, s5 * s6, c5],
  ];
  const R = matMul(r0c, rce);
  const p = add(c0, scale([R[0][2], R[1][2], R[2][2]], k.c4_m));
  return { p, R };
}

/** World pose of the TCP: base * FK(q) * tool.tcp (D4). */
export function tcpWorld(robot, model, q) {
  return compose(compose(poseFromSpec(robot.base), opwFk(model.kinematics, q)), poseFromSpec(robot.tool.tcp));
}

/** Rotation-vector error between two rotation matrices (world frame), rad. */
export function rotErr(Rt, R) {
  const E = matMul(Rt, transpose(R));
  const c = Math.min(1, Math.max(-1, (E[0][0] + E[1][1] + E[2][2] - 1) / 2));
  const ang = Math.acos(c);
  const v = [E[2][1] - E[1][2], E[0][2] - E[2][0], E[1][0] - E[0][1]];
  const s = norm(v);
  if (s < 1e-12) return ang < 1e-6 ? [0, 0, 0] : null;
  return scale(v, ang / s);
}

function solve6(A, b) {
  const n = 6, M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let piv = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
    [M[c], M[piv]] = [M[piv], M[c]];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c] / M[c][c];
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((r, i) => r[n] / r[i]);
}

/** Damped least squares IK on the TCP pose. Returns q or null. */
export function ik(robot, model, target, seed, { iters = 300, tol = 1e-10 } = {}) {
  const lim = model.joints.map((j) => [j.min_rad, j.max_rad]);
  let q = seed.slice();
  const err = (qq) => {
    const T = tcpWorld(robot, model, qq);
    const r = rotErr(target.R, T.R) ?? [Math.PI, 0, 0];
    return [...sub(target.p, T.p), ...r];
  };
  for (let it = 0; it < iters; it++) {
    const e = err(q);
    if (Math.hypot(...e) < tol) return q.every((v, i) => v >= lim[i][0] && v <= lim[i][1]) ? q : null;
    const h = 1e-7, J = [];
    for (let j = 0; j < 6; j++) {
      const qp = q.slice(); qp[j] += h;
      const ep = err(qp);
      J.push(ep.map((v, i) => (e[i] - v) / h));
    }
    // J is column-major here: J[j][i] = d e_i / d q_j (negated error derivative)
    const lambda = Math.hypot(...e) > 1e-3 ? 1e-2 : 1e-8;
    const A = [0, 1, 2, 3, 4, 5].map((a) => [0, 1, 2, 3, 4, 5].map((b) => J[a].reduce((s, _, i) => s + J[a][i] * J[b][i], 0) + (a === b ? lambda : 0)));
    const g = [0, 1, 2, 3, 4, 5].map((a) => J[a].reduce((s, _, i) => s + J[a][i] * e[i], 0));
    let dq = solve6(A, g);
    const m = Math.max(...dq.map(Math.abs));
    if (m > 0.2) dq = dq.map((v) => (v * 0.2) / m);
    q = q.map((v, i) => Math.min(lim[i][1] + 0.5, Math.max(lim[i][0] - 0.5, v + dq[i])));
  }
  return null;
}

/** Trapezoid duration for distance d at vmax with accel time tAcc (a = vmax / tAcc). */
export function trapTime(d, vmax, tAcc) {
  const a = vmax / tAcc;
  return d >= vmax * tAcc ? d / vmax + tAcc : 2 * Math.sqrt(d / a);
}

/** Normalized position s(t) in [0,1] for a trapezoid of total time T and ratio r = d/v (lead joint). */
export function trapProfile(T, tAcc, r) {
  // lead joint: distance 1 (normalized), vmax' = 1/r, a' = vmax'/tAcc
  const v = 1 / r, a = v / tAcc;
  const ta = Math.min(tAcc, T / 2);
  const vp = a * ta;
  return (t) => {
    if (t <= ta) return 0.5 * a * t * t;
    if (t >= T - ta) { const u = T - t; return 1 - 0.5 * a * u * u; }
    return 0.5 * a * ta * ta + vp * (t - ta);
  };
}
