"use client";

// The 3D view. Contract coordinates are z-up metres; one parent group applies
// the z-up to y-up rotation, and everything inside it uses contract
// coordinates unchanged (plan: viewer architecture).
import { Canvas } from "@react-three/fiber";
import { OrbitControls } from "@react-three/drei";
import type { SimulationModel, SimSpot } from "@/data/adapt";
import { BodyMesh } from "./BodyMesh";
import { ClockDriver } from "./ClockDriver";
import { Floor } from "./Floor";
import { Fixtures, Zones } from "./Fixtures";
import { Robot } from "./Robot";
import { Trajectories } from "./Trajectories";
import { WeldSpots } from "./WeldSpots";

export interface SceneToggles {
  trajectories: boolean;
  zones: boolean;
  sleighTrim: boolean;
}

export function CellScene({
  model,
  toggles,
  onSelectSpot,
}: {
  model: SimulationModel;
  toggles: SceneToggles;
  onSelectSpot: (s: SimSpot) => void;
}) {
  return (
    <Canvas
      camera={{ position: [4.8, 4.2, 5.6], fov: 45, near: 0.05, far: 100 }}
      style={{ background: "#0b0d11" }}
      dpr={[1, 2]}
    >
      <ClockDriver />
      <ambientLight intensity={0.55} />
      <directionalLight position={[6, 4, 8]} intensity={1.1} />
      <directionalLight position={[-5, -3, 6]} intensity={0.4} />
      {/* z-up world -> y-up three.js */}
      <group rotation={[-Math.PI / 2, 0, 0]}>
        <Floor />
        <Fixtures fixtures={model.cell.fixtures ?? []} />
        {toggles.zones && <Zones zones={model.cell.zones ?? []} />}
        <BodyMesh obstacles={model.body.obstacles ?? []} showTrim={toggles.sleighTrim} />
        <WeldSpots spots={model.spots} onSelect={onSelectSpot} />
        {model.robots.map((r) => (
          <Robot key={r.id} robot={r} />
        ))}
        <Trajectories robots={model.robots} visible={toggles.trajectories} />
      </group>
      <OrbitControls makeDefault target={[0, 0.85, 0]} enableDamping dampingFactor={0.12} />
    </Canvas>
  );
}
