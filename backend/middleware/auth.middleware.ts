import type { Request, Response, NextFunction } from "express";
import { AuthError, verifyAccessToken, type AuthUserClaims } from "../services/auth.service.ts";
import { isConnectionError } from "../services/db.service.ts";

declare global {
  namespace Express {
    interface Request {
      user?: AuthUserClaims;
    }
  }
}

const readBearer = (req: Request) => {
  const header = req.headers.authorization;
  if (!header || !header.startsWith("Bearer ")) return null;
  const token = header.slice(7).trim();
  return token.length > 0 ? token : null;
};

const sendAuthError = (res: Response, error: unknown) => {
  if (error instanceof AuthError) {
    res.status(error.status).json({ message: error.message, code: error.code });
  } else if (isConnectionError(error)) {
    // Not the user's fault and usually temporary (database waking up); never a 401, so the
    // client keeps its session and can retry.
    console.error("[auth] database unavailable:", (error as Error).message);
    res.status(503).json({ message: "The database is temporarily unavailable. Please try again.", code: "DB_UNAVAILABLE" });
  } else {
    console.error("[auth] unexpected error:", error);
    res.status(500).json({ message: "Authentication failed", code: "AUTH_ERROR" });
  }
};

// Guard for protected routes: requires `Authorization: Bearer <access token>`.
export const authenticate = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  const token = readBearer(req);
  if (!token) {
    res.status(401).json({ message: "Authentication required", code: "UNAUTHENTICATED" });
    return;
  }
  try {
    req.user = await verifyAccessToken(token);
    next();
  } catch (error) {
    sendAuthError(res, error);
  }
};

// Wraps an async route handler so thrown AuthErrors become JSON responses (Express 5 also
// forwards rejections, but this keeps auth errors in one shape).
export const authRoute =
  (handler: (req: Request, res: Response) => Promise<void>) => async (req: Request, res: Response) => {
    try {
      await handler(req, res);
    } catch (error) {
      sendAuthError(res, error);
    }
  };
