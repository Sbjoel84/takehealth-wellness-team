import { betterAuth } from "better-auth";
import { APIError } from "better-auth/api";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { bearer } from "better-auth/plugins/bearer";
import { twoFactor } from "better-auth/plugins/two-factor";
import { prisma } from "./db.js";
import { allowedOrigins, MOBILE_APP_ORIGIN } from "./lib/origins.js";
import { CLIENT_IP_HEADERS } from "./lib/rateLimit.js";
import { awaitingApproval } from "./lib/staffRequests.js";

export const auth = betterAuth({
  database: prismaAdapter(prisma, { provider: "postgresql" }),
  // The mobile app sends its session token in an Authorization header, not a cookie,
  // and so does the website when third-party cookies are blocked.
  // twoFactor first: it withdraws the session before bearer hands out its token.
  plugins: [twoFactor({ issuer: "TakeHealth" }), bearer()],
  appName: "TakeHealth",

  // Google sign-in skips the code step, so people with two-step sign-in on must use their password.
  databaseHooks: {
    session: {
      create: {
        before: async (session, ctx) => {
          // Staff who signed up themselves cannot sign in until an administrator approves them.
          if (await awaitingApproval(session.userId)) {
            throw new APIError("FORBIDDEN", { code: "AWAITING_APPROVAL", message: "Your staff account is waiting for an administrator to approve it." });
          }
          if (!ctx?.path?.startsWith("/callback")) return;
          const user = await prisma.user.findUnique({ where: { id: session.userId }, select: { twoFactorEnabled: true } });
          if (user?.twoFactorEnabled) return false;
        },
      },
    },
  },

  emailAndPassword: { enabled: true },

  // Google sign-in is off until both values are set. It only signs in people who already have an
  // account: it never creates one, so it cannot be used to claim someone else's records.
  ...(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET && {
    socialProviders: {
      google: { clientId: process.env.GOOGLE_CLIENT_ID, clientSecret: process.env.GOOGLE_CLIENT_SECRET, disableSignUp: true, disableImplicitSignUp: true },
    },
    account: { accountLinking: { enabled: true, trustedProviders: ["google"] } },
  }),

  user: {
    additionalFields: {
      role: {
        type: "string",
        defaultValue: "CLIENT",
        required: false,
        // Never accept a role from the client, or anyone could sign up as an admin.
        input: false,
      },
    },
  },

  secret: process.env.BETTER_AUTH_SECRET!,
  baseURL: process.env.BETTER_AUTH_URL || "http://localhost:5000",
  basePath: "/api/auth",

  trustedOrigins: [...allowedOrigins, MOBILE_APP_ORIGIN],

  // Without this every visitor shares one sign-in limit, so one person's failed
  // attempts would lock out everybody.
  advanced: { ipAddress: { ipAddressHeaders: CLIENT_IP_HEADERS } },
});
