"use client";

// Weld spots as one instanced mesh, coloured by assigned robot. Unreachable spots are
// red and slightly larger. A spot glows while its robot is welding it (from the plan's weld
// segments at the clock time). Click selects a spot.
import { useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { useFrame, type ThreeEvent } from "@react-three/fiber";
import type { SimRobot, SimSpot } from "@/data/adapt";
import { HMI, robotTone } from "@/panels/theme";
import { useClock } from "@/sim/clock";

const R = 0.016;
const HOT = new THREE.Color("#fff3d6");
const UNASSIGNED = "#5b636c";

export function WeldSpots({
  spots,
  robots,
  onSelect,
}: {
  spots: SimSpot[];
  robots: SimRobot[];
  onSelect: (spot: SimSpot) => void;
}) {
  const meshRef = useRef<THREE.InstancedMesh>(null);
  const pickRef = useRef<THREE.InstancedMesh>(null);
  const glowRefs = useRef<(THREE.Mesh | null)[]>([]);
  const hot = useRef<Set<number>>(new Set());

  const robotColor = useMemo(() => new Map(robots.map((r) => [r.id, robotTone(r.color)])), [robots]);
  const index = useMemo(() => new Map(spots.map((s, i) => [s.id, i])), [spots]);
  const baseColor = (s: SimSpot) => (s.unreachable ? HMI.fail : s.robot ? robotColor.get(s.robot) ?? UNASSIGNED : UNASSIGNED);
  const welds = useMemo(
    () => robots.map((r) => r.segments.filter((g) => g.op === "weld" && g.spot && index.has(g.spot))),
    [robots, index]
  );

  useLayoutEffect(() => {
    const mesh = meshRef.current;
    const pick = pickRef.current;
    if (!mesh || !pick) return;
    const m = new THREE.Matrix4();
    const p = new THREE.Matrix4();
    const c = new THREE.Color();
    spots.forEach((s, i) => {
      const scale = s.unreachable ? 1.8 : 1;
      m.makeScale(scale, scale, scale);
      m.setPosition(s.p_m[0], s.p_m[1], s.p_m[2]);
      mesh.setMatrixAt(i, m);
      mesh.setColorAt(i, c.set(baseColor(s)));
      pick.setMatrixAt(i, p.identity().setPosition(s.p_m[0], s.p_m[1], s.p_m[2]));
    });
    hot.current.clear();
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    pick.instanceMatrix.needsUpdate = true;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spots, robotColor]);

  // glow: recolour only the instances whose state changed this frame
  useFrame(() => {
    const mesh = meshRef.current;
    if (!mesh) return;
    const t = useClock.getState().t_s;
    const now = new Set<number>();
    welds.forEach((segs, ri) => {
      const g = segs.find((s) => t >= s.t_start_s && t < s.t_end_s);
      const halo = glowRefs.current[ri];
      const i = g ? index.get(g.spot!) : undefined;
      if (i !== undefined) now.add(i);
      if (halo) {
        halo.visible = i !== undefined;
        if (i !== undefined) halo.position.set(...spots[i].p_m);
      }
    });
    let dirty = false;
    const c = new THREE.Color();
    for (const i of hot.current) if (!now.has(i)) { mesh.setColorAt(i, c.set(baseColor(spots[i]))); dirty = true; }
    for (const i of now) if (!hot.current.has(i)) { mesh.setColorAt(i, HOT); dirty = true; }
    hot.current = now;
    if (dirty && mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  });

  const handleClick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    if (e.instanceId !== undefined && spots[e.instanceId]) onSelect(spots[e.instanceId]);
  };

  return (
    <group>
      <instancedMesh ref={meshRef} args={[undefined, undefined, spots.length]}>
        <sphereGeometry args={[R, 12, 10]} />
        <meshStandardMaterial toneMapped={false} />
      </instancedMesh>
      {/* one soft halo per robot, shown on the spot it is welding */}
      {robots.map((r, i) => (
        <mesh key={r.id} ref={(m) => { glowRefs.current[i] = m; }} visible={false}>
          <sphereGeometry args={[0.045, 16, 12]} />
          <meshBasicMaterial color={HMI.amber} transparent opacity={0.35} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
        </mesh>
      ))}
      {/* invisible enlarged targets so 16 mm spots are clickable when zoomed out */}
      <instancedMesh ref={pickRef} args={[undefined, undefined, spots.length]} onClick={handleClick}>
        <sphereGeometry args={[0.06, 8, 6]} />
        <meshBasicMaterial colorWrite={false} depthWrite={false} depthTest={false} transparent opacity={0} />
      </instancedMesh>
    </group>
  );
}
