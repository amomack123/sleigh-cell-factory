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
import { HMI } from "@/panels/theme";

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
      style={{ background: HMI.bg }}
      dpr={[1, 2]}
    >
      <ClockDriver />
      <fog attach="fog" args={[HMI.bg, 11, 26]} />
      {/* cool key from high front-right, neutral fill, faint warm-free rim */}
      <ambientLight intensity={0.35} color="#c9d6e3" />
      <hemisphereLight args={["#c9d6e3", "#1a1e23", 0.6]} />
      <directionalLight position={[5, 7, 4]} intensity={1.5} color="#dfe8f2" />
      <directionalLight position={[-6, 3, -4]} intensity={0.5} color="#9fb2c6" />
      {/* z-up world -> y-up three.js */}
      <group rotation={[-Math.PI / 2, 0, 0]}>
        <Floor />
        <Fixtures fixtures={model.cell.fixtures ?? []} />
        {toggles.zones && <Zones zones={model.cell.zones ?? []} />}
        <BodyMesh obstacles={model.body.obstacles ?? []} showTrim={toggles.sleighTrim} />
        <WeldSpots spots={model.spots} robots={model.robots} onSelect={onSelectSpot} />
        {model.robots.map((r) => (
          <Robot key={r.id} robot={r} />
        ))}
        <Trajectories robots={model.robots} visible={toggles.trajectories} />
      </group>
      <OrbitControls makeDefault target={[0, 0.85, 0]} enableDamping dampingFactor={0.12} />
    </Canvas>
  );
}
