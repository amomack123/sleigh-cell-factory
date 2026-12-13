// Checks that the OPW forward kinematics in fixtures/robots/r2000ic210f.json matches the URDF
// joint chain of ROS-Industrial fanuc_r2000ic_support urdf/r2000ic210f_macro.xacro at the tool0
// frame, for random joint vectors within limits. Run: node fixtures/mock/verify-fk.mjs
import { readFileSync } from 'node:fs';
import { opwFk, rpyToR, matMul, matVec, add, sub, norm, rotErr, deg } from './kinematics.mjs';

const here = new URL('.', import.meta.url);
const model = JSON.parse(readFileSync(new URL('../robots/r2000ic210f.json', here)));

// Transcribed from urdf/r2000ic210f_macro.xacro at ros-industrial/fanuc@d8f42bd73584b255df87098395512538882caea1
const URDF = [
  { xyz: [0, 0, 0.670], axis: [0, 0, 1] },
  { xyz: [0.312, 0, 0], axis: [0, 1, 0] },
  { xyz: [0, 0, 1.075], axis: [0, -1, 0] },
  { xyz: [0, 0, 0.225], axis: [-1, 0, 0] },
  { xyz: [1.280, 0, 0], axis: [0, -1, 0] },
  { xyz: [0.215, 0, 0], axis: [-1, 0, 0] },
];
const TOOL0_RPY = [Math.PI, -Math.PI / 2, 0];

function axisAngle([x, y, z], a) {
  const c = Math.cos(a), s = Math.sin(a), C = 1 - c;
  return [
    [c + x * x * C, x * y * C - z * s, x * z * C + y * s],
    [y * x * C + z * s, c + y * y * C, y * z * C - x * s],
    [z * x * C - y * s, z * y * C + x * s, c + z * z * C],
  ];
}

function urdfFk(q) {
  let p = [0, 0, 0], R = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  URDF.forEach((j, i) => {
    p = add(p, matVec(R, j.xyz));
    R = matMul(R, axisAngle(j.axis, q[i]));
  });
  return { p, R: matMul(R, rpyToR(TOOL0_RPY)) };
}

let seed = 12345;
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
let maxP = 0, maxR = 0;
const N = 10000;
for (let n = 0; n < N; n++) {
  const q = model.joints.map((j) => j.min_rad + rand() * (j.max_rad - j.min_rad));
  const a = opwFk(model.kinematics, q), b = urdfFk(q);
  maxP = Math.max(maxP, norm(sub(a.p, b.p)));
  maxR = Math.max(maxR, norm(rotErr(b.R, a.R)));
}
const home = urdfFk([0, 0, 0, 0, deg(-90), 0]);
console.log(`OPW vs URDF tool0 over ${N} random joint vectors: max position error ${maxP.toExponential(2)} m, max rotation error ${maxR.toExponential(2)} rad`);
console.log(`home tool0 in base_link: p = [${home.p.map((v) => v.toFixed(4)).join(', ')}]`);
if (!(maxP < 1e-6 && maxR < 1e-6)) { console.error('FAIL: OPW parameters do not match the URDF chain'); process.exit(1); }
console.log('PASS');
