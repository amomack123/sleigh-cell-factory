"use client";

// Factory floor at z=0: a dark graphite plane with a 0.5 m minor / 2 m major grid.
import { HMI } from "@/panels/theme";

export function Floor() {
  return (
    <group>
      <mesh position={[0, 0, -0.005]}>
        <planeGeometry args={[40, 40]} />
        <meshStandardMaterial color={HMI.floor} roughness={0.92} metalness={0.05} />
      </mesh>
      <gridHelper args={[16, 32, HMI.gridMinor, HMI.gridMinor]} rotation={[Math.PI / 2, 0, 0]} position={[0, 0, 0.001]} />
      <gridHelper args={[16, 8, HMI.gridMajor, HMI.gridMajor]} rotation={[Math.PI / 2, 0, 0]} position={[0, 0, 0.002]} />
    </group>
  );
}
