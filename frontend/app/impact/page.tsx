"use client";

import dynamic from "next/dynamic";

const ImpactContent = dynamic(() => import("./ImpactContent").then((module) => module.ImpactContent), {
  ssr: false,
  loading: () => <div className="h-screen w-full bg-bg" />,
});

export default function ImpactPage() {
  return <ImpactContent />;
}
