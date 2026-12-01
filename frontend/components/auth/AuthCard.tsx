"use client";

import type { ReactNode } from "react";
import { motion } from "framer-motion";

// Heading + form panel + footer line shared by login, signup and the error page.
export function AuthCard({
  title,
  subtitle,
  footer,
  children,
}: {
  title: string;
  subtitle?: string;
  footer?: ReactNode;
  children: ReactNode;
}) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.28, ease: [0.23, 1, 0.32, 1] }}
      className="w-full"
    >
      <div className="mb-7">
        <h1 className="h-page">{title}</h1>
        {subtitle && <p className="mt-2 text-dim">{subtitle}</p>}
      </div>

      <div className="rounded-lg border border-line bg-surface p-6 sm:p-7">{children}</div>

      {footer && <p className="mt-6 text-sm text-dim">{footer}</p>}
    </motion.div>
  );
}
