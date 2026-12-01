import { randomUUID } from "node:crypto";
import axios from "axios";
import { AuthError, type PublicUser } from "./auth.service.ts";
import { connect } from "./db.service.ts";

export type OAuthProvider = "google" | "github";

export const isOAuthProvider = (value: string): value is OAuthProvider => value === "google" || value === "github";

type ProviderConfig = {
  clientId: string | undefined;
  clientSecret: string | undefined;
  authorizeUrl: string;
  scope: string;
};

const providers: Record<OAuthProvider, ProviderConfig> = {
  google: {
    clientId: process.env.GOOGLE_CLIENT_ID,
    clientSecret: process.env.GOOGLE_CLIENT_SECRET,
    authorizeUrl: "https://accounts.google.com/o/oauth2/v2/auth",
    scope: "openid email profile",
  },
  github: {
    clientId: process.env.GITHUB_CLIENT_ID,
    clientSecret: process.env.GITHUB_CLIENT_SECRET,
    authorizeUrl: "https://github.com/login/oauth/authorize",
    scope: "read:user user:email",
  },
};

export const isConfigured = (provider: OAuthProvider) =>
  Boolean(providers[provider].clientId && providers[provider].clientSecret);

export const buildAuthorizeUrl = (provider: OAuthProvider, redirectUri: string, state: string) => {
  const { clientId, authorizeUrl, scope } = providers[provider];
  const params = new URLSearchParams({ client_id: clientId!, redirect_uri: redirectUri, scope, state });
  if (provider === "google") {
    params.set("response_type", "code");
    params.set("prompt", "select_account");
  }
  return `${authorizeUrl}?${params}`;
};

type Profile = {
  providerAccountId: string;
  email: string;
  name: string | null;
  image: string | null;
};

const TIMEOUT = 15_000;

const fetchGoogleProfile = async (code: string, redirectUri: string): Promise<Profile> => {
  const { clientId, clientSecret } = providers.google;
  const token = await axios.post<{ access_token: string }>(
    "https://oauth2.googleapis.com/token",
    new URLSearchParams({
      code,
      client_id: clientId!,
      client_secret: clientSecret!,
      redirect_uri: redirectUri,
      grant_type: "authorization_code",
    }),
    { timeout: TIMEOUT },
  );
  const { data } = await axios.get<{
    sub: string;
    email?: string;
    email_verified?: boolean;
    name?: string;
    picture?: string;
  }>("https://openidconnect.googleapis.com/v1/userinfo", {
    headers: { Authorization: `Bearer ${token.data.access_token}` },
    timeout: TIMEOUT,
  });
  if (!data.email || !data.email_verified) {
    throw new AuthError("Your Google account has no verified email address.", 403, "OAUTH_EMAIL_UNVERIFIED");
  }
  return {
    providerAccountId: data.sub,
    email: data.email.toLowerCase(),
    name: data.name ?? null,
    image: data.picture ?? null,
  };
};

const fetchGitHubProfile = async (code: string, redirectUri: string): Promise<Profile> => {
  const { clientId, clientSecret } = providers.github;
  const token = await axios.post<{ access_token?: string; error_description?: string }>(
    "https://github.com/login/oauth/access_token",
    { client_id: clientId, client_secret: clientSecret, code, redirect_uri: redirectUri },
    { headers: { Accept: "application/json" }, timeout: TIMEOUT },
  );
  const accessToken = token.data.access_token;
  if (!accessToken) {
    throw new AuthError(token.data.error_description ?? "GitHub did not return an access token.", 502, "OAUTH_FAILED");
  }

  const headers = { Authorization: `Bearer ${accessToken}`, Accept: "application/vnd.github+json" };
  const [user, emails] = await Promise.all([
    axios.get<{ id: number; login: string; name: string | null; avatar_url: string | null }>(
      "https://api.github.com/user",
      { headers, timeout: TIMEOUT },
    ),
    axios.get<{ email: string; primary: boolean; verified: boolean }[]>("https://api.github.com/user/emails", {
      headers,
      timeout: TIMEOUT,
    }),
  ]);
  // The public profile email is not verified, so only a verified address counts.
  const email =
    emails.data.find((item) => item.primary && item.verified)?.email ??
    emails.data.find((item) => item.verified)?.email;
  if (!email) throw new AuthError("Your GitHub account has no verified email address.", 403, "OAUTH_EMAIL_UNVERIFIED");
  return {
    providerAccountId: String(user.data.id),
    email: email.toLowerCase(),
    name: user.data.name ?? user.data.login,
    image: user.data.avatar_url,
  };
};

export const fetchProfile = async (provider: OAuthProvider, code: string, redirectUri: string): Promise<Profile> => {
  try {
    return provider === "google"
      ? await fetchGoogleProfile(code, redirectUri)
      : await fetchGitHubProfile(code, redirectUri);
  } catch (error) {
    if (error instanceof AuthError) throw error;
    throw new AuthError(`Could not sign in with ${provider === "google" ? "Google" : "GitHub"}.`, 502, "OAUTH_FAILED");
  }
};

// Signs in the account already linked to this provider identity. Otherwise the user with the
// same verified email gets it linked (the provider vouched for the address), or a new
// password-less account is created.
export const findOrCreateOAuthUser = async (provider: OAuthProvider, profile: Profile): Promise<PublicUser> => {
  const client = await connect();
  try {
    await client.query("BEGIN");

    const linked = await client.query<PublicUser>(
      `SELECT u."id", u."email", u."name", u."image" FROM "OAuthAccount" a
       JOIN "User" u ON u."id" = a."userId"
       WHERE a."provider" = $1 AND a."providerAccountId" = $2`,
      [provider, profile.providerAccountId],
    );
    if (linked.rows[0]) {
      await client.query("COMMIT");
      return linked.rows[0];
    }

    const existing = await client.query<PublicUser>(
      `SELECT "id", "email", "name", "image" FROM "User" WHERE "email" = $1`,
      [profile.email],
    );
    let user = existing.rows[0];
    if (user) {
      await client.query(
        `UPDATE "User" SET "emailVerified" = COALESCE("emailVerified", now()),
                           "image" = COALESCE("image", $2), "updatedAt" = now()
         WHERE "id" = $1`,
        [user.id, profile.image],
      );
    } else {
      const created = await client.query<PublicUser>(
        `INSERT INTO "User" ("id", "email", "name", "image", "emailVerified", "updatedAt")
         VALUES ($1, $2, $3, $4, now(), now()) RETURNING "id", "email", "name", "image"`,
        [randomUUID(), profile.email, profile.name, profile.image],
      );
      user = created.rows[0]!;
    }

    await client.query(
      `INSERT INTO "OAuthAccount" ("provider", "providerAccountId", "userId") VALUES ($1, $2, $3)
       ON CONFLICT DO NOTHING`,
      [provider, profile.providerAccountId, user.id],
    );
    await client.query("COMMIT");
    return user;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
};
