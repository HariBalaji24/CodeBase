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
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.28, ease: [0.23, 1, 0.32, 1] }}
      className="w-full"
    >
      <div className="mb-6">
        <h1 className="h-page">{title}</h1>
        {subtitle && <p className="mt-1.5 text-[14px] text-dim">{subtitle}</p>}
      </div>

      <div>{children}</div>

      {footer && <p className="mt-6 border-t border-line pt-5 text-[13.5px] text-dim">{footer}</p>}
    </motion.div>
  );
}
