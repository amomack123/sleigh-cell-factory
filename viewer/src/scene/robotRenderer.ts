// The RobotRenderer interface (plan: viewer architecture). ProceduralRobot is
// the first implementation; a future UrdfRobot implements the same contract.
import type { JointChain } from "@/kinematics/opw";
import type { PoseSpec, RobotModel, Tool } from "@/contract/types";

export interface RobotRendererProps {
  /** Joint chain derived from the robot model's OPW parameters. */
  chain: JointChain;
  /** World pose of the robot base_link. */
  base: PoseSpec;
  /** Home pose, used as the initial joint state. */
  homeQ: number[];
  /** Link radii from the robot model (mock capsule radii). */
  radii: RobotModel["link_radii_m"];
  /** The gun: drawn as a capsule from the wrist to the TCP (labelled assumption). */
  tool: Tool;
  color: string;
}

export interface RobotRendererHandle {
  /** Imperative joint update, called once per frame from the clock. */
  setJointAngles(q: number[]): void;
}
