import { Logo } from "@/components/home/Logo";
import { ThemeToggle } from "@/components/theme/ThemeToggle";

// Shell shared by /auth/login, /auth/signup and /auth/error.
export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-bg">
      <header className="mx-auto flex h-16 max-w-6xl items-center justify-between px-5 sm:px-8">
        <Logo />
        <ThemeToggle />
      </header>

      <main className="mx-auto flex min-h-[calc(100vh-4rem)] max-w-md flex-col justify-center px-5 pb-16 pt-4">
        {children}
      </main>
    </div>
  );
}
