"use client";

// Weld spots as one instanced mesh, coloured by assigned robot. Unreachable
// spots are coral red and slightly larger. Click selects a spot.
import { useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import type { ThreeEvent } from "@react-three/fiber";
import { ROBOT_COLORS, UNREACHABLE_COLOR, type SimSpot } from "@/data/adapt";

const R = 0.016;

export function WeldSpots({
  spots,
  onSelect,
}: {
  spots: SimSpot[];
  onSelect: (spot: SimSpot) => void;
}) {
  const meshRef = useRef<THREE.InstancedMesh>(null);

  const robotColor = useMemo(() => {
    const map = new Map<string, string>();
    const order: string[] = [];
    for (const s of spots) {
      if (s.robot && !map.has(s.robot)) {
        map.set(s.robot, ROBOT_COLORS[order.length % ROBOT_COLORS.length]);
        order.push(s.robot);
      }
    }
    return map;
  }, [spots]);

  useLayoutEffect(() => {
    const mesh = meshRef.current;
    if (!mesh) return;
    const m = new THREE.Matrix4();
    const c = new THREE.Color();
    spots.forEach((s, i) => {
      const scale = s.unreachable ? 1.8 : 1;
      m.makeScale(scale, scale, scale);
      m.setPosition(s.p_m[0], s.p_m[1], s.p_m[2]);
      mesh.setMatrixAt(i, m);
      c.set(s.unreachable ? UNREACHABLE_COLOR : s.robot ? robotColor.get(s.robot)! : "#6b7280");
      mesh.setColorAt(i, c);
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }, [spots, robotColor]);

  const handleClick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    if (e.instanceId !== undefined && spots[e.instanceId]) onSelect(spots[e.instanceId]);
  };

  return (
    <instancedMesh ref={meshRef} args={[undefined, undefined, spots.length]} onClick={handleClick}>
      <sphereGeometry args={[R, 12, 10]} />
      <meshStandardMaterial toneMapped={false} />
    </instancedMesh>
  );
}
