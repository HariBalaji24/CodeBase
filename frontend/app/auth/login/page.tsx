import { safeCallbackUrl } from "@/lib/auth/routes";
import { LoginForm } from "./LoginForm";

type SearchParams = Promise<{ callbackUrl?: string; error?: string }>;

export default async function LoginPage({ searchParams }: { searchParams: SearchParams }) {
  const { callbackUrl, error } = await searchParams;

  return <LoginForm callbackUrl={safeCallbackUrl(callbackUrl)} oauthError={error} />;
}
