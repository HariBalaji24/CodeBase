"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useAuth } from "@/components/auth/AuthProvider";
import { AnimatePresence, motion } from "framer-motion";
import { ChevronDown, LayoutDashboard, LogOut, Plus, User } from "lucide-react";

// Avatar button + dropdown for signed-in users. Renders nothing while signed out.
export function UserMenu() {
  const { user, logout } = useAuth();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;

    const onPointerDown = (event: PointerEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };

    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  if (!user) return null;

  const initial = (user.name ?? user.email ?? "?").charAt(0).toUpperCase();

  const itemClass =
    "flex min-h-10 items-center gap-2.5 px-3 py-2 text-sm text-dim transition-colors duration-150 hover:bg-surface-2 hover:text-fg focus-visible:bg-surface-2 focus-visible:outline-none";

  return (
    <div className="relative" ref={ref}>
      <button
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-haspopup="menu"
        aria-label="Account menu"
        className="press flex h-10 items-center gap-1.5 rounded-sm px-1.5 hover:bg-surface-2"
      >
        <span className="grid h-7 w-7 place-items-center overflow-hidden rounded-full bg-surface-2 text-[13px] font-medium text-fg ring-1 ring-line">
          {user.image ? (
            // Provider avatars (GitHub/Google) are already resized; skip the image proxy.
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={user.image}
              alt=""
              width={32}
              height={32}
              referrerPolicy="no-referrer"
              className="h-7 w-7 object-cover"
            />
          ) : (
            initial || <User className="h-4 w-4" aria-hidden />
          )}
        </span>
        <ChevronDown
          className={`h-4 w-4 text-faint transition-transform duration-200 ${open ? "rotate-180" : ""}`}
          aria-hidden
        />
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            role="menu"
            initial={{ opacity: 0, y: -4, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -4, scale: 0.97, transition: { duration: 0.1 } }}
            transition={{ duration: 0.15, ease: [0.23, 1, 0.32, 1] }}
            style={{ transformOrigin: "top right" }}
            className="absolute right-0 z-50 mt-2 w-60 overflow-hidden rounded-md border border-line bg-surface py-1.5 shadow-[0_12px_32px_-8px_rgb(0_0_0/0.45)]"
          >
            <div className="border-b border-line px-3 pb-3 pt-1">
              <p className="truncate text-sm font-medium text-fg">{user.name ?? "Signed in"}</p>
              <p className="truncate text-xs text-dim">{user.email}</p>
            </div>

            <Link href="/dashboard" role="menuitem" onClick={() => setOpen(false)} className={itemClass}>
              <LayoutDashboard className="h-4 w-4" aria-hidden />
              Dashboard
            </Link>
            <Link href="/" role="menuitem" onClick={() => setOpen(false)} className={itemClass}>
              <Plus className="h-4 w-4" aria-hidden />
              Analyze repository
            </Link>

            <div className="my-2 border-t border-line" />

            <button
              role="menuitem"
              onClick={() => void logout()}
              className="flex min-h-10 w-full items-center gap-2.5 px-3 py-2 text-left text-sm text-err transition-colors hover:bg-err/10 focus-visible:bg-err/10 focus-visible:outline-none"
            >
              <LogOut className="h-4 w-4" aria-hidden />
              Sign out
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
