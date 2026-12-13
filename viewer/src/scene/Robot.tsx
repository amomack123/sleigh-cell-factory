"use client";

// One robot in the cell. Reads the shared clock imperatively in useFrame,
// interpolates joint angles linearly between waypoints, and drives the
// renderer. No React state updates per frame.
import { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import type { SimRobot } from "@/data/adapt";
import { interpolateJoints } from "@/kinematics/interpolate";
import { opwChain } from "@/kinematics/opw";
import { useClock } from "@/sim/clock";
import { ProceduralRobot } from "./ProceduralRobot";
import type { RobotRendererHandle } from "./robotRenderer";
import { HMI, robotTone } from "@/panels/theme";

export function Robot({ robot }: { robot: SimRobot }) {
  const rendererRef = useRef<RobotRendererHandle>(null);
  const chain = useMemo(() => opwChain(robot.model.kinematics), [robot.model]);
  const buf = useRef<number[]>(new Array(6).fill(0));

  useFrame(() => {
    const t = useClock.getState().t_s;
    const wps = robot.result?.waypoints;
    const q = wps ? interpolateJoints(wps, t, buf.current) : robot.instance.home_q_rad;
    rendererRef.current?.setJointAngles(q);
  });

  return (
    <group>
      <ProceduralRobot
        ref={rendererRef}
        chain={chain}
        base={robot.instance.base}
        homeQ={robot.instance.home_q_rad}
        radii={robot.model.link_radii_m}
        tool={robot.instance.tool}
        color={robotTone(robot.color)}
        kinematics={robot.model.kinematics}
      />
      {/* red ring marks a robot whose cycle exceeds takt */}
      {robot.overTakt && (
        <mesh position={[robot.instance.base.p_m[0], robot.instance.base.p_m[1], 0.02]}>
          <torusGeometry args={[0.6, 0.012, 8, 64]} />
          <meshBasicMaterial color={HMI.fail} />
        </mesh>
      )}
    </group>
  );
}
