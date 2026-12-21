import type { AuthContext, PublicUser } from "./auth.js";

declare global {
  namespace Express {
    interface Request {
      /** Set by requireAuth after the session cookie and database user are verified. */
      user?: PublicUser;
      /** Set by requireAuth: JWT identity data for the current request. */
      auth?: AuthContext;
    }
  }
}
