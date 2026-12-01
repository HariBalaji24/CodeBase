import type { CookieOptions, Request, Response, NextFunction } from "express";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { frontendUrl, isAllowedOrigin } from "../config/origins.ts";
import { authRoute } from "../middleware/auth.middleware.ts";
import {
  AuthError,
  endSession,
  getUserById,
  registerUser,
  rotateSession,
  startSession,
  verifyCredentials,
  type Session,
} from "../services/auth.service.ts";
import {
  buildAuthorizeUrl,
  fetchProfile,
  findOrCreateOAuthUser,
  isConfigured,
  isOAuthProvider,
} from "../services/oauth.service.ts";

// The refresh token lives in an httpOnly cookie that is only ever sent to /auth/*, so page
// scripts (XSS) can't read it and it never rides along on normal API calls. The short-lived
// access token is returned in the JSON body and kept in memory by the frontend.
const REFRESH_COOKIE = "refresh_token";
const isProduction = process.env.NODE_ENV === "production" || Boolean(process.env.RENDER);

const cookieOptions = (): CookieOptions => ({
  httpOnly: true,
  secure: isProduction,
  // Frontend and API live on different sites in production, so the cookie must be allowed
  // cross-site there (SameSite=None requires Secure). Locally both are on localhost.
  sameSite: isProduction ? "none" : "lax",
  path: "/auth",
});

const readCookie = (req: Request, name: string) => {
  const match = req.headers.cookie?.split(";").map((part) => part.trim()).find((part) => part.startsWith(`${name}=`));
  if (!match) return undefined;
  try {
    return decodeURIComponent(match.slice(name.length + 1));
  } catch {
    return undefined;
  }
};

const readRefreshCookie = (req: Request) => readCookie(req, REFRESH_COOKIE);

const sendSession = (res: Response, session: Session, status = 200) => {
  res.cookie(REFRESH_COOKIE, session.refreshToken, { ...cookieOptions(), expires: session.refreshTokenExpiresAt });
  res.status(status).json({
    user: session.user,
    accessToken: session.accessToken,
    expiresIn: session.accessTokenExpiresIn,
  });
};

// Cookie-authenticated endpoints must not be triggerable from other sites.
export const requireTrustedOrigin = (req: Request, res: Response, next: NextFunction): void => {
  const origin = req.headers.origin;
  if (origin && !isAllowedOrigin(origin)) {
    res.status(403).json({ message: "Origin not allowed", code: "FORBIDDEN_ORIGIN" });
    return;
  }
  next();
};

const userAgent = (req: Request) => req.headers["user-agent"] ?? null;

export const register = authRoute(async (req, res) => {
  const user = await registerUser(req.body);
  // Sign the new user straight in.
  sendSession(res, await startSession(user, userAgent(req)), 201);
});

export const login = authRoute(async (req, res) => {
  const user = await verifyCredentials(req.body);
  sendSession(res, await startSession(user, userAgent(req)));
});

export const refresh = authRoute(async (req, res) => {
  try {
    sendSession(res, await rotateSession(readRefreshCookie(req), userAgent(req)));
  } catch (error) {
    // A dead cookie is useless; clear it so the browser stops sending it. A superseded token
    // is the exception: the browser already holds its replacement, which clearing would delete.
    if (error instanceof AuthError && error.status === 401 && error.code !== "REFRESH_TOKEN_SUPERSEDED") {
      res.clearCookie(REFRESH_COOKIE, cookieOptions());
    }
    throw error;
  }
});

export const logout = authRoute(async (req, res) => {
  try {
    await endSession(readRefreshCookie(req));
  } finally {
    res.clearCookie(REFRESH_COOKIE, cookieOptions());
  }
  res.status(204).end();
});

// Requires the `authenticate` middleware.
export const me = authRoute(async (req, res) => {
  const user = req.user ? await getUserById(req.user.id) : null;
  if (!user) throw new AuthError("Account not found", 401, "UNAUTHENTICATED");
  res.json({ user });
});

// OAuth (Google, GitHub): authorization-code flow handled on the server. The browser leaves
// for the provider and returns to the callback, which sets the same refresh cookie as a
// password login and sends the user to the frontend, where AuthProvider restores the session.
const OAUTH_COOKIE = "oauth_state";

const sameSiteTarget = (value: unknown) =>
  typeof value === "string" && value.startsWith("/") && !value.startsWith("//") && !value.startsWith("/\\")
    ? value
    : "/dashboard";

const redirectUriFor = (req: Request, provider: string) => {
  const base = process.env.BACKEND_URL?.replace(/\/$/, "") ?? `${req.protocol}://${req.get("host")}`;
  return `${base}/auth/oauth/${provider}/callback`;
};

const loginRedirect = (res: Response, code: string) =>
  res.redirect(`${frontendUrl}/auth/login?error=${encodeURIComponent(code)}`);

const sameValue = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export const oauthStart = (req: Request, res: Response) => {
  const provider = String(req.params.provider);
  if (!isOAuthProvider(provider)) {
    return res.status(404).json({ message: "Unknown sign-in provider.", code: "UNKNOWN_PROVIDER" });
  }
  if (!isConfigured(provider)) return loginRedirect(res, "OAUTH_NOT_CONFIGURED");

  const state = randomBytes(24).toString("base64url");
  res.cookie(OAUTH_COOKIE, JSON.stringify({ state, provider, callbackUrl: sameSiteTarget(req.query.callbackUrl) }), {
    ...cookieOptions(),
    maxAge: 10 * 60 * 1000,
  });
  return res.redirect(buildAuthorizeUrl(provider, redirectUriFor(req, provider), state));
};

export const oauthCallback = async (req: Request, res: Response) => {
  const provider = String(req.params.provider);
  if (!isOAuthProvider(provider)) {
    return res.status(404).json({ message: "Unknown sign-in provider.", code: "UNKNOWN_PROVIDER" });
  }

  let saved: { state?: string; provider?: string; callbackUrl?: string } = {};
  try {
    saved = JSON.parse(readCookie(req, OAUTH_COOKIE) ?? "{}");
  } catch {
    // Treated as a missing cookie below.
  }
  res.clearCookie(OAUTH_COOKIE, cookieOptions());

  const { code, state, error } = req.query;
  if (error) return loginRedirect(res, "OAUTH_DENIED");
  if (
    typeof code !== "string" ||
    typeof state !== "string" ||
    !saved.state ||
    saved.provider !== provider ||
    !sameValue(state, saved.state)
  ) {
    return loginRedirect(res, "OAUTH_STATE_INVALID");
  }

  try {
    const profile = await fetchProfile(provider, code, redirectUriFor(req, provider));
    const user = await findOrCreateOAuthUser(provider, profile);
    const session = await startSession(user, userAgent(req));
    res.cookie(REFRESH_COOKIE, session.refreshToken, { ...cookieOptions(), expires: session.refreshTokenExpiresAt });
    return res.redirect(`${frontendUrl}${sameSiteTarget(saved.callbackUrl)}`);
  } catch (err) {
    console.error(`[auth] ${provider} sign-in failed:`, err instanceof Error ? err.message : err);
    return loginRedirect(res, err instanceof AuthError ? err.code : "OAUTH_FAILED");
  }
};
