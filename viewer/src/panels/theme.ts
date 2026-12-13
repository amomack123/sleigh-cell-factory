// Presentation palette for the plant-floor HMI look. Robot colours arrive from the data adapter
// (bright UI hues); `robotTone` maps them, by position in the adapter's palette, to muted
// industrial paint colours so the arms, spots, Gantt and charts all agree.
import { ROBOT_COLORS } from "@/data/adapt";

/** RAL-like industrial tones: signal blue, machine green, violet, light grey, teal, mauve. */
const INDUSTRIAL = ["#5a93c4", "#5aa37f", "#9a8ccf", "#c3c8ce", "#5fa9ad", "#b98aa0"];

export function robotTone(color: string): string {
  const i = ROBOT_COLORS.indexOf(color);
  return i >= 0 ? INDUSTRIAL[i % INDUSTRIAL.length] : color;
}

export const HMI = {
  bg: "#0c0e10",
  floor: "#101316",
  gridMajor: "#252a30",
  gridMinor: "#171b1f",
  fixture: "#3a4048",
  body: "#5b636c",
  bodyEdge: "#8a939c",
  travel: "#4a525c",
  home: "#343a42",
  amber: "#f0a500",
  fail: "#e5484d",
  steel: "#8d959e",
  electrode: "#cfd4d9",
} as const;

/**
 * Non-weld motion is drawn hollow and hatched so it never reads as a weld, whatever the robot's
 * tone (a light-grey robot's welds sit next to grey travel otherwise). Use as a CSS `background`
 * plus `boxShadow`.
 */
export const FILL = {
  travel: { background: "repeating-linear-gradient(135deg, #5d6670 0 1px, transparent 1px 4px)", boxShadow: "inset 0 0 0 1px #4a525c" },
  home: { background: "repeating-linear-gradient(135deg, #3d434b 0 1px, transparent 1px 4px)", boxShadow: "inset 0 0 0 1px #343a42" },
} as const;
