"use client";

// Procedural articulated geometry built from the joint chain, link radii and
// tool capsule in the robot model JSON. No mesh assets.
import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef } from "react";
import * as THREE from "three";
import type { RobotRendererHandle, RobotRendererProps } from "./robotRenderer";
import { internalAngles } from "@/kinematics/opw";
import { rpyToR } from "@/kinematics/math";
import type { OpwParams } from "@/contract/types";

function CylinderBetween({
  from,
  to,
  radius,
  color,
}: {
  from: [number, number, number];
  to: [number, number, number];
  radius: number;
  color: string;
}) {
  const { position, quaternion, length } = useMemo(() => {
    const a = new THREE.Vector3(...from);
    const b = new THREE.Vector3(...to);
    const dir = b.clone().sub(a);
    const length = dir.length();
    const mid = a.clone().add(b).multiplyScalar(0.5);
    const quaternion = new THREE.Quaternion().setFromUnitVectors(
      new THREE.Vector3(0, 1, 0),
      dir.clone().normalize()
    );
    return { position: mid.toArray() as [number, number, number], quaternion, length };
  }, [from, to]);
  return (
    <mesh position={position} quaternion={quaternion}>
      <cylinderGeometry args={[radius, radius, length, 20]} />
      <meshStandardMaterial color={color} metalness={0.25} roughness={0.55} />
    </mesh>
  );
}

const AXIS_VECTORS: Record<string, THREE.Vector3> = {
  x: new THREE.Vector3(1, 0, 0),
  y: new THREE.Vector3(0, 1, 0),
  z: new THREE.Vector3(0, 0, 1),
};

export const ProceduralRobot = forwardRef<RobotRendererHandle, RobotRendererProps & { kinematics: OpwParams }>(
  function ProceduralRobot({ chain, base, homeQ, radii, tool, color, kinematics }, ref) {
    const jointRefs = useRef<(THREE.Group | null)[]>([]);

    const basePose = useMemo(() => {
      const R = rpyToR(base.rpy_rad);
      const q = new THREE.Quaternion().setFromRotationMatrix(
        new THREE.Matrix4().set(
          R[0][0], R[0][1], R[0][2], 0,
          R[1][0], R[1][1], R[1][2], 0,
          R[2][0], R[2][1], R[2][2], 0,
          0, 0, 0, 1
        )
      );
      return { position: base.p_m, quaternion: q };
    }, [base]);

    const applyAngles = (q: number[]) => {
      const t = internalAngles(kinematics, q);
      for (let i = 0; i < 6; i++) {
        const g = jointRefs.current[i];
        if (!g) continue;
        const j = chain.joints[i];
        g.quaternion.setFromAxisAngle(AXIS_VECTORS[axisKey(j.axis)], t[i]);
      }
    };

    useImperativeHandle(ref, () => ({ setJointAngles: applyAngles }));

    // initial pose until the first frame update
    // eslint-disable-next-line react-hooks/exhaustive-deps
    useEffect(() => applyAngles(homeQ), []);

    const [j1, j2, j3, j4] = chain.joints;

    return (
      <group position={basePose.position} quaternion={basePose.quaternion}>
        {/* pedestal: base_link at z=0, joint 1 at (0,0,c1) */}
        <mesh position={[0, 0, j1.offset[2] / 2]}>
          <cylinderGeometry args={[radii.base, radii.base * 1.1, j1.offset[2], 24]} />
          <meshStandardMaterial color="#565d66" metalness={0.45} roughness={0.5} />
        </mesh>
        <group ref={(g) => { jointRefs.current[0] = g; }} position={j1.offset}>
          {/* joint 1 housing */}
          <mesh>
            <sphereGeometry args={[radii.base * 0.75, 20, 16]} />
            <meshStandardMaterial color={color} metalness={0.25} roughness={0.55} />
          </mesh>
          {/* shoulder link out to joint 2 at (a1,0,0) */}
          {j2.offset[0] !== 0 && (
            <CylinderBetween from={[0, 0, 0]} to={j2.offset} radius={radii.upper_arm * 0.8} color={color} />
          )}
          <group ref={(g) => { jointRefs.current[1] = g; }} position={j2.offset}>
            {/* upper arm: joint 2 to joint 3 at (0,0,c2) */}
            <mesh>
              <sphereGeometry args={[radii.upper_arm, 20, 16]} />
              <meshStandardMaterial color={color} metalness={0.25} roughness={0.55} />
            </mesh>
            <CylinderBetween from={[0, 0, 0]} to={j3.offset} radius={radii.upper_arm} color={color} />
            <group ref={(g) => { jointRefs.current[2] = g; }} position={j3.offset}>
              {/* forearm: joint 3 to the wrist centre at (a2,0,c3) */}
              <mesh>
                <sphereGeometry args={[radii.forearm, 20, 16]} />
                <meshStandardMaterial color={color} metalness={0.25} roughness={0.55} />
              </mesh>
              <CylinderBetween from={[0, 0, 0]} to={j4.offset} radius={radii.forearm} color={color} />
              <group ref={(g) => { jointRefs.current[3] = g; }} position={j4.offset}>
                {/* wrist centre */}
                <mesh>
                  <sphereGeometry args={[radii.wrist, 18, 14]} />
                  <meshStandardMaterial color={color} metalness={0.25} roughness={0.55} />
                </mesh>
                <group ref={(g) => { jointRefs.current[4] = g; }}>
                  <group ref={(g) => { jointRefs.current[5] = g; }}>
                    {/* flange at (0,0,c4) */}
                    <CylinderBetween from={[0, 0, 0]} to={chain.end} radius={radii.wrist * 0.7} color={color} />
                    <group position={chain.end}>
                      <mesh>
                        <cylinderGeometry args={[radii.wrist * 0.9, radii.wrist * 0.9, 0.05, 20]} />
                        <meshStandardMaterial color="#8d959e" metalness={0.6} roughness={0.35} />
                      </mesh>
                      {/* gun capsule from the flange toward the TCP (labelled assumption) */}
                      <CylinderBetween
                        from={[0, 0, 0]}
                        to={[tool.tcp.p_m[0], tool.tcp.p_m[1], Math.max(0, tool.tcp.p_m[2] - tool.throat_m)]}
                        radius={tool.radius_m * 0.5}
                        color="#3e444b"
                      />
                      <CylinderBetween
                        from={[tool.tcp.p_m[0], tool.tcp.p_m[1], Math.max(0, tool.tcp.p_m[2] - tool.throat_m)]}
                        to={tool.tcp.p_m}
                        radius={tool.radius_m * 0.18}
                        color="#cfd4d9"
                      />
                      {/* TCP tip */}
                      <mesh position={tool.tcp.p_m}>
                        <sphereGeometry args={[0.02, 12, 10]} />
                        <meshStandardMaterial color="#f2f4f6" emissive="#f2f4f6" emissiveIntensity={0.4} />
                      </mesh>
                    </group>
                  </group>
                </group>
              </group>
            </group>
          </group>
        </group>
      </group>
    );
  }
);

function axisKey(axis: [number, number, number] | number[]): string {
  if (axis[0] === 1) return "x";
  if (axis[1] === 1) return "y";
  return "z";
}
