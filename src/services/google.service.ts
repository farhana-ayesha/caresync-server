import { OAuth2Client } from "google-auth-library";
import { env } from "../config/env.js";

export interface GoogleProfile {
  sub: string;
  email: string;
  emailVerified: boolean;
  name?: string;
  picture?: string;
}

export function isGoogleAuthConfigured(): boolean {
  return env.GOOGLE_CLIENT_ID.trim().length > 0;
}

/**
 * Verifies a Google ID token (credential from Google Identity Services)
 * server-side and returns the basic profile, or null if the token is invalid.
 */
export async function verifyGoogleCredential(
  credential: string
): Promise<GoogleProfile | null> {
  try {
    const client = new OAuth2Client(env.GOOGLE_CLIENT_ID);
    const ticket = await client.verifyIdToken({
      idToken: credential,
      audience: env.GOOGLE_CLIENT_ID,
    });
    const payload = ticket.getPayload();
    if (!payload?.sub || !payload.email) return null;

    return {
      sub: payload.sub,
      email: payload.email.toLowerCase(),
      emailVerified: Boolean(payload.email_verified),
      name: payload.name,
      picture: payload.picture,
    };
  } catch {
    return null;
  }
}
