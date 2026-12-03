import { betterAuth } from "better-auth";

const TRUSTED_ORIGINS = [
  "http://localhost:4173",
  "http://127.0.0.1:4173",
  "http://localhost:8787",
  "http://127.0.0.1:8787",
  "https://artisania.fr",
  "https://www.artisania.fr",
  "https://app.artisania.fr",
  "https://admin.artisania.fr"
];

/**
 * Build the auth instance per request: Workers must not retain a D1-backed
 * connection/client across requests. No secret is hard-coded or committed.
 */
export function createAuth(env) {
  if (!env.DB || !env.BETTER_AUTH_SECRET || env.BETTER_AUTH_SECRET.length < 32) {
    throw new Error("AUTH_NOT_CONFIGURED");
  }

  return betterAuth({
    database: env.DB,
    secret: env.BETTER_AUTH_SECRET,
    baseURL: env.BETTER_AUTH_URL || "http://localhost:8787",
    trustedOrigins: TRUSTED_ORIGINS,
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: true,
      autoSignIn: false
    },
    advanced: {
      database: {
        generateId: "uuid"
      },
      ipAddress: {
        ipAddressHeaders: ["cf-connecting-ip"]
      }
    }
  });
}

export { TRUSTED_ORIGINS };
