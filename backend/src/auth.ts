import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { bearer } from "better-auth/plugins/bearer";
import { prisma } from "./db.js";

export const auth = betterAuth({
  database: prismaAdapter(prisma, { provider: "postgresql" }),
  // The mobile app sends its session token in an Authorization header, not a cookie,
  // and so does the website when third-party cookies are blocked.
  plugins: [bearer()],

  emailAndPassword: { enabled: true },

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

  trustedOrigins: [
    process.env.FRONTEND_URL || "http://localhost:8080",
    "https://take-health-wellness.vercel.app",
    // The mobile app, which has no web address of its own.
    "takehealth://",
  ],
});
