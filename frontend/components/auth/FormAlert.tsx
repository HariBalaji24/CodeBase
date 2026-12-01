"use client";

import type { ReactNode } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { AlertCircle, CheckCircle } from "lucide-react";

const TONES = {
  error: {
    box: "border-err/40 bg-err/10 text-err",
    Icon: AlertCircle,
    role: "alert",
  },
  success: {
    box: "border-ok/40 bg-ok/10 text-ok",
    Icon: CheckCircle,
    role: "status",
  },
} as const;

export function FormAlert({
  tone,
  children,
}: {
  tone: keyof typeof TONES;
  children?: ReactNode;
}) {
  const { box, Icon, role } = TONES[tone];

  return (
    <AnimatePresence initial={false}>
      {children && (
        <motion.div
          role={role}
          initial={{ opacity: 0, height: 0, marginBottom: 0 }}
          animate={{ opacity: 1, height: "auto", marginBottom: 20 }}
          exit={{ opacity: 0, height: 0, marginBottom: 0 }}
          className="overflow-hidden"
        >
          <div className={`flex items-start gap-2 rounded-md border p-3 text-sm ${box}`}>
            <Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            <span>{children}</span>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
