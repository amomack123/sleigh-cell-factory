"use client";

// The body: Person A's collision boxes drawn as matte primer grey with hairline edges
// (originally red with gold edges, D5; restyled for the plant-floor look), plus the optional
// cosmetic sleigh trim (runners, curled prow, seat back), which is toggleable and labelled
// "cosmetic, not collision geometry".
import { useMemo } from "react";
import * as THREE from "three";
import type { Box } from "@/contract/types";
import { HMI } from "@/panels/theme";

const BODY_RED = HMI.body; // primer grey (name kept from the original palette)
const GOLD = HMI.steel;    // brushed steel trim

function RedBox({ box }: { box: Box }) {
  const { size, center } = useMemo(() => {
    const size: [number, number, number] = [
      Math.max(box.max_m[0] - box.min_m[0], 0.005),
      Math.max(box.max_m[1] - box.min_m[1], 0.005),
      Math.max(box.max_m[2] - box.min_m[2], 0.005),
    ];
    const center: [number, number, number] = [
      (box.min_m[0] + box.max_m[0]) / 2,
      (box.min_m[1] + box.max_m[1]) / 2,
      (box.min_m[2] + box.max_m[2]) / 2,
    ];
    return { size, center };
  }, [box]);
  const edges = useMemo(() => new THREE.EdgesGeometry(new THREE.BoxGeometry(...size)), [size]);
  return (
    <group position={center}>
      <mesh>
        <boxGeometry args={size} />
        <meshStandardMaterial color={BODY_RED} metalness={0.15} roughness={0.75} transparent opacity={0.92} />
      </mesh>
      <lineSegments geometry={edges}>
        <lineBasicMaterial color={HMI.bodyEdge} transparent opacity={0.5} />
      </lineSegments>
    </group>
  );
}

/** Decorative only: runners, a curled prow and a seat back around the body. */
function SleighTrim() {
  const runnerCurve = useMemo(() => {
    // curled prow at the front (+x), flat runner along y=0? runners run along x
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= 20; i++) {
      const t = i / 20;
      pts.push(new THREE.Vector3(-2.1 + t * 3.9, 0, 0.12));
    }
    // curl up at the front
    for (let i = 1; i <= 12; i++) {
      const a = (i / 12) * Math.PI * 0.9;
      pts.push(new THREE.Vector3(1.8 + 0.35 * Math.sin(a), 0, 0.12 + 0.35 * (1 - Math.cos(a))));
    }
    return new THREE.CatmullRomCurve3(pts);
  }, []);
  const runnerGeom = useMemo(() => new THREE.TubeGeometry(runnerCurve, 64, 0.035, 10, false), [runnerCurve]);
  return (
    <group>
      {[0.62, -0.62].map((y) => (
        <mesh key={y} geometry={runnerGeom} position={[0, y, 0]}>
          <meshStandardMaterial color={GOLD} metalness={0.6} roughness={0.3} />
        </mesh>
      ))}
      {/* seat back at the rear (-x) */}
      <mesh position={[-2.05, 0, 1.25]} rotation={[0, Math.PI / 12, 0]}>
        <boxGeometry args={[0.06, 1.1, 0.6]} />
        <meshStandardMaterial color={BODY_RED} metalness={0.25} roughness={0.5} />
      </mesh>
      <mesh position={[-2.05, 0, 1.56]} rotation={[0, Math.PI / 12, 0]}>
        <boxGeometry args={[0.08, 1.14, 0.06]} />
        <meshStandardMaterial color={GOLD} metalness={0.6} roughness={0.3} />
      </mesh>
      {/* runner struts down to the floor line */}
      {[-1.6, 0, 1.4].map((x) =>
        [0.62, -0.62].map((y) => (
          <mesh key={`${x}:${y}`} position={[x, y, 0.47]}>
            <boxGeometry args={[0.05, 0.05, 0.7]} />
            <meshStandardMaterial color={GOLD} metalness={0.6} roughness={0.3} />
          </mesh>
        ))
      )}
    </group>
  );
}

export function BodyMesh({ obstacles, showTrim }: { obstacles: Box[]; showTrim: boolean }) {
  return (
    <group>
      {obstacles.map((b) => (
        <RedBox key={b.id} box={b} />
      ))}
      {showTrim && <SleighTrim />}
    </group>
  );
}
