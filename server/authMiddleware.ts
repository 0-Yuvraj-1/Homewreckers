import fs from "node:fs";
import path from "node:path";
import type { NextFunction, Request, Response } from "express";
import { getApp, getApps, initializeApp, type App } from "firebase-admin/app";
import { getAuth, type DecodedIdToken } from "firebase-admin/auth";

export interface AuthenticatedUser {
  uid: string;
  email: string | null;
  emailVerified: boolean;
  name: string | null;
  claims: DecodedIdToken;
}

export interface AuthenticatedRequest extends Request {
  auth?: AuthenticatedUser;
}

const REMIX_PLACEHOLDER_IDS = new Set([
  "remixed-project-id",
  "your-project-id",
  "",
]);

function resolveFirebaseProjectId(): string {
  const fromEnv = (process.env.FIREBASE_PROJECT_ID || "").trim();
  if (fromEnv && !REMIX_PLACEHOLDER_IDS.has(fromEnv)) {
    return fromEnv;
  }

  const configPath = path.resolve(process.cwd(), "firebase-applet-config.json");
  if (fs.existsSync(configPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(configPath, "utf8")) as {
        projectId?: unknown;
      };
      if (typeof parsed.projectId === "string") {
        const trimmed = parsed.projectId.trim();
        if (trimmed && !REMIX_PLACEHOLDER_IDS.has(trimmed)) {
          return trimmed;
        }
      }
    } catch {
      // Fall through to error below
    }
  }

  throw new Error(
    "Missing Firebase projectId. Set FIREBASE_PROJECT_ID or configure firebase-applet-config.json."
  );
}

let cachedAdminApp: App | null = null;

function getFirebaseAdminApp(): App {
  if (cachedAdminApp) return cachedAdminApp;
  const projectId = resolveFirebaseProjectId();
  cachedAdminApp = getApps().length > 0 ? getApp() : initializeApp({ projectId });
  return cachedAdminApp;
}

function extractBearerToken(headerValue: string | undefined): string | null {
  if (!headerValue) return null;
  const match = /^Bearer\s+([^\s]+)$/i.exec(headerValue.trim());
  return match ? match[1] : null;
}

/**
 * Reusable Express middleware that verifies Firebase ID tokens via the
 * Firebase Admin SDK (signature, expiry, issuer, and audience checks — no
 * IAM role or service-account private key required).
 *
 * Always identifies the caller from the verified `decoded.uid` and never
 * trusts a UID sent in request bodies, query strings, or custom headers.
 */
export async function requireFirebaseAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const token = extractBearerToken(req.headers.authorization);
  if (!token) {
    res.status(401).json({
      error: "Authentication required. Sign in to access this VAULT endpoint.",
      code: "AUTH_REQUIRED",
    });
    return;
  }

  try {
    const app = getFirebaseAdminApp();
    // verifyIdToken(token) without checkRevoked requires no IAM role and works on any project.
    const decoded = await getAuth(app).verifyIdToken(token);
    req.auth = {
      uid: decoded.uid,
      email: typeof decoded.email === "string" ? decoded.email : null,
      emailVerified: Boolean(decoded.email_verified),
      name: typeof decoded.name === "string" ? decoded.name : null,
      claims: decoded,
    };
    next();
  } catch (err) {
    const code =
      typeof err === "object" && err !== null && "code" in err
        ? String((err as { code: unknown }).code)
        : "";
    const message =
      code === "auth/id-token-expired"
        ? "Your session token has expired. Please sign in again."
        : "Invalid or unverified authentication token.";
    res.status(401).json({
      error: message,
      code: code === "auth/id-token-expired" ? "TOKEN_EXPIRED" : "INVALID_TOKEN",
    });
  }
}

export function getVerifiedUid(req: AuthenticatedRequest): string {
  const uid = req.auth?.uid;
  if (!uid) {
    throw new Error("Route accessed without verified Firebase authentication context.");
  }
  return uid;
}
