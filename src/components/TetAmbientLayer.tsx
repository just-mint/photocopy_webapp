"use client";

import { usePathname } from "next/navigation";

interface PetalSpec {
  left: string;
  delay: string;
  duration: string;
  size: number;
  variant: "a" | "b";
}

// Sparse, deterministic golden Hoa Mai pixel petals drifting gently in the background
const PETALS: PetalSpec[] = [
  { left: "6%", delay: "0s", duration: "13s", size: 6, variant: "a" },
  { left: "17%", delay: "-4.2s", duration: "15s", size: 4, variant: "b" },
  { left: "29%", delay: "-8.5s", duration: "14s", size: 6, variant: "a" },
  { left: "43%", delay: "-2.1s", duration: "16s", size: 4, variant: "b" },
  { left: "58%", delay: "-10.4s", duration: "13.5s", size: 6, variant: "a" },
  { left: "71%", delay: "-5.7s", duration: "15.5s", size: 4, variant: "b" },
  { left: "84%", delay: "-1.5s", duration: "14.5s", size: 6, variant: "a" },
  { left: "93%", delay: "-7.8s", duration: "12.5s", size: 4, variant: "b" },
];

export function TetAmbientLayer() {
  const pathname = usePathname() ?? "/";
  // Keep counter/staff workflows distraction-free
  if (pathname.startsWith("/counter")) {
    return null;
  }

  return (
    <div
      aria-hidden="true"
      className="tet-ambient-layer pointer-events-none fixed inset-0 z-10 overflow-hidden print:hidden"
    >
      {PETALS.map((petal, idx) => (
        <span
          key={idx}
          className={`tet-petal ${petal.variant === "a" ? "tet-petal-a" : "tet-petal-b"}`}
          style={{
            left: petal.left,
            width: `${petal.size}px`,
            height: `${petal.size}px`,
            animationDelay: petal.delay,
            animationDuration: petal.duration,
          }}
        />
      ))}
    </div>
  );
}
