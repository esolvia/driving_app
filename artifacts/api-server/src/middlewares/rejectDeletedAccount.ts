import type { NextFunction, Request, Response } from "express";
import jwt, { type JwtPayload } from "jsonwebtoken";
import { Pool } from "pg";

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const JWT_SECRET = process.env.SESSION_SECRET!;

type AuthClaims = JwtPayload & {
  userId?: unknown;
};

/**
 * Public routes remain public, but any request that presents a bearer token
 * must belong to a user that still exists. This makes account deletion revoke
 * long-lived JWTs across the API without changing anonymous rage endpoints.
 */
export default async function rejectDeletedAccount(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  const authorization = req.headers.authorization;
  if (!authorization) return next();

  if (!authorization.startsWith("Bearer ")) {
    return next();
  }

  let claims: AuthClaims;
  try {
    const verified = jwt.verify(authorization.slice(7), JWT_SECRET);
    if (typeof verified === "string") return next();
    claims = verified;
  } catch {
    // Preserve each route's existing invalid-token behavior. This middleware
    // only revokes valid account-user tokens after their rr_users row is gone.
    return next();
  }

  if (!Object.prototype.hasOwnProperty.call(claims, "userId")) {
    // Operations JWTs (for example { sub: "ops" }) are valid non-user tokens
    // and are authorized by their destination routes.
    return next();
  }

  if (
    typeof claims.userId !== "number" ||
    !Number.isSafeInteger(claims.userId) ||
    claims.userId <= 0
  ) {
    return res.status(401).json({ error: "Invalid user token" });
  }
  const userId = claims.userId;

  try {
    const result = await pool.query(
      "SELECT 1 FROM rr_users WHERE id = $1",
      [userId],
    );
    if (!result.rows.length) {
      return res.status(401).json({ error: "Account no longer exists" });
    }

    (req as Request & { userId?: number }).userId = userId;
    next();
  } catch (err) {
    console.error("account existence check error:", err);
    res.status(503).json({ error: "Authentication unavailable" });
  }
}