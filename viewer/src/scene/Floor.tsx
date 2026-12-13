"use client";

// Factory floor at z=0: a dark plane and a metre grid.
export function Floor() {
  return (
    <group>
      <mesh position={[0, 0, -0.005]}>
        <planeGeometry args={[16, 16]} />
        <meshStandardMaterial color="#111318" roughness={0.95} metalness={0} />
      </mesh>
      <gridHelper args={[16, 32, "#2a2f3a", "#1c2029"]} rotation={[Math.PI / 2, 0, 0]} position={[0, 0, 0.001]} />
    </group>
  );
}
