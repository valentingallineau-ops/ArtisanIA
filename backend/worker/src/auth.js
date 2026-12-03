import { betterAuth } from "better-auth";

const TRUSTED_ORIGINS = [
  "http://localhost:4173",
  "http://127.0.0.1:4173",
  "http://localhost:8000",
  "http://127.0.0.1:8000",
  "http://localhost:8787",
  "http://127.0.0.1:8787",
  "https://artisania.fr",
  "https://www.artisania.fr",
  "https://app.artisania.fr",
  "https://admin.artisania.fr"
];

async function sendVerificationEmail(env, { user, url }, request) {
  const requestHost = request ? new URL(request.url).hostname : "";
  const isLoopback = requestHost === "localhost" || requestHost === "127.0.0.1";
  // A test inbox exists only inside a loopback-only Wrangler runtime. The
  // environment flag alone is insufficient and cannot enable this remotely.
  if (env.APP_ENV === "local" && env.AUTH_TEST_MODE === "true" && isLoopback) {
    console.log("AUTH_TEST_VERIFICATION " + JSON.stringify({
      email: user.email,
      url
    }));
    return;
  }

  // Do not silently pretend that a real email was sent. Public sign-up stays
  // disabled until a real delivery provider has been configured and tested.
  throw new Error("EMAIL_DELIVERY_NOT_CONFIGURED");
}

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
    emailVerification: {
      sendOnSignUp: true,
      sendOnSignIn: false,
      autoSignInAfterVerification: false,
      expiresIn: 60 * 60,
      sendVerificationEmail: async (data, request) => sendVerificationEmail(env, data, request)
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
