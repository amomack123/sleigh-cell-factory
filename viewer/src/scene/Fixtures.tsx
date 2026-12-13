"use client";

// Cell fixtures (grey) and shared zones (translucent, toggleable).
import type { Box, Zone } from "@/contract/types";

export function Fixtures({ fixtures }: { fixtures: Box[] }) {
  return (
    <group>
      {fixtures.map((b) => {
        const size: [number, number, number] = [
          b.max_m[0] - b.min_m[0],
          b.max_m[1] - b.min_m[1],
          b.max_m[2] - b.min_m[2],
        ];
        const center: [number, number, number] = [
          (b.min_m[0] + b.max_m[0]) / 2,
          (b.min_m[1] + b.max_m[1]) / 2,
          (b.min_m[2] + b.max_m[2]) / 2,
        ];
        return (
          <mesh key={b.id} position={center}>
            <boxGeometry args={size} />
            <meshStandardMaterial color="#374151" metalness={0.2} roughness={0.8} />
          </mesh>
        );
      })}
    </group>
  );
}

export function Zones({ zones }: { zones: Zone[] }) {
  return (
    <group>
      {zones.map((z) => {
        const size: [number, number, number] = [
          z.box.max_m[0] - z.box.min_m[0],
          z.box.max_m[1] - z.box.min_m[1],
          z.box.max_m[2] - z.box.min_m[2],
        ];
        const center: [number, number, number] = [
          (z.box.min_m[0] + z.box.max_m[0]) / 2,
          (z.box.min_m[1] + z.box.max_m[1]) / 2,
          (z.box.min_m[2] + z.box.max_m[2]) / 2,
        ];
        return (
          <mesh key={z.id} position={center}>
            <boxGeometry args={size} />
            <meshStandardMaterial color="#38bdf8" transparent opacity={0.12} depthWrite={false} />
          </mesh>
        );
      })}
    </group>
  );
}
