"use client";

// The one loop that advances the shared simulation clock.
import { useFrame } from "@react-three/fiber";
import { useClock } from "@/sim/clock";

export function ClockDriver() {
  useFrame((_, delta) => {
    useClock.getState().tick(delta);
  });
  return null;
}
