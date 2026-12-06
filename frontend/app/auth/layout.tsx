import { Logo } from "@/components/home/Logo";
import { ThemeToggle } from "@/components/theme/ThemeToggle";
import { CitationDiagram } from "@/components/illustrations/CitationDiagram";

// Shell shared by /auth/login and /auth/signup: the form on the left, a reminder of what the
// product does on the right (desktop only).
export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid min-h-dvh bg-bg lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)]">
      <div className="flex min-h-dvh flex-col">
        <header className="flex h-14 items-center justify-between px-5 sm:px-8">
          <Logo />
          <ThemeToggle className="!h-8 !w-8" />
        </header>
        <main className="mx-auto flex w-full max-w-[380px] flex-1 flex-col justify-center px-5 pb-16 pt-4">{children}</main>
      </div>

      <aside aria-hidden className="relative hidden flex-col justify-center border-l border-line bg-sidebar px-12 lg:flex">
        <div className="mx-auto w-full max-w-[460px]">
          <CitationDiagram className="w-full" />
          <p className="mt-8 max-w-[52ch] text-[15px] leading-7 text-dim">
            Every answer is built from code retrieved from the repository, and every claim points at the lines it came from.
          </p>
        </div>
      </aside>
    </div>
  );
}
