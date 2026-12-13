"use client";

// Each robot's TCP path, computed by forward kinematics over its waypoints in
// the adapter, drawn in the robot's colour.
import { Line } from "@react-three/drei";
import type { SimRobot } from "@/data/adapt";

export function Trajectories({ robots, visible }: { robots: SimRobot[]; visible: boolean }) {
  if (!visible) return null;
  return (
    <group>
      {robots
        .filter((r) => r.trajectory.length > 1)
        .map((r) => (
          <Line key={r.id} points={r.trajectory} color={r.color} lineWidth={1.5} transparent opacity={0.8} />
        ))}
    </group>
  );
}
