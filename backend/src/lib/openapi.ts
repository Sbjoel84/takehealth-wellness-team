import { z } from "zod";
import { documented, type Access } from "./http.js";

/** The endpoints that were here before, which are not declared through `apiGroup`. */
const EXISTING: [method: string, path: string, tag: string, summary: string, access: Access][] = [
  ["post", "/api/auth/sign-in/email", "Accounts", "Sign in. Returns a session token.", "public"],
  ["post", "/api/auth/sign-out", "Accounts", "Sign out", "user"],
  ["get", "/api/auth/get-session", "Accounts", "The current session", "user"],
  ["post", "/api/registrations", "Client registrations", "Register as a client on the website", "public"],
  ["post", "/api/registrations/{id}/receipt", "Client registrations", "Upload proof of payment", "public"],
  ["get", "/api/registrations/{id}/receipt", "Client registrations", "Open a receipt", "admin"],
  ["get", "/api/registrations", "Client registrations", "List registrations", "admin"],
  ["post", "/api/registrations/{id}/approve", "Client registrations", "Approve", "admin"],
  ["post", "/api/registrations/{id}/reject", "Client registrations", "Reject", "admin"],
  ["get", "/api/me", "Client portal", "My profile, membership and registration", "user"],
  ["get", "/api/me/appointments", "Client portal", "All my appointments", "user"],
  ["get", "/api/me/activity", "Client portal", "My notifications", "user"],
  ["post", "/api/app/register", "Mobile app", "Create an account in the app", "public"],
  ["get", "/api/app/state", "Mobile app", "Everything the app shows", "user"],
  ["post", "/api/app/sync", "Mobile app", "Send what was recorded on the phone", "user"],
  ["get", "/api/app-submissions", "App inbox", "Items sent from the app", "admin"],
  ["post", "/api/app-submissions/{id}/review", "App inbox", "Mark as reviewed", "admin"],
  ["post", "/api/app-submissions/{id}/apply-profile", "App inbox", "Copy a profile to the client record", "admin"],
  ["post", "/api/app-submissions/{id}/confirm", "App inbox", "Confirm a visit request", "admin"],
  ["post", "/api/app-submissions/{id}/decline", "App inbox", "Decline a visit request", "admin"],
  ["get", "/api/patients", "Clients", "List clients", "admin"],
  ["get", "/api/appointments", "Appointments", "List appointments, including facility bookings", "admin"],
  ["post", "/api/appointments", "Appointments", "Add an appointment", "admin"],
  ["get", "/api/appointments/{id}", "Appointments", "One appointment", "admin"],
  ["delete", "/api/appointments/{id}", "Appointments", "Delete an appointment", "admin"],
  ["patch", "/api/appointments/{id}/confirm", "Appointments", "Confirm", "admin"],
  ["patch", "/api/appointments/{id}/complete", "Appointments", "Complete", "admin"],
  ["patch", "/api/appointments/{id}/cancel", "Appointments", "Cancel", "admin"],
  ["patch", "/api/appointments/{id}/reschedule", "Appointments", "Reschedule", "admin"],
  ["get", "/api/health-service-providers", "Providers", "List providers", "user"],
  ["get", "/api/health-service-providers/{id}", "Providers", "One provider", "user"],
  ["post", "/api/health-service-providers", "Providers", "Add a provider", "admin"],
  ["patch", "/api/health-service-providers/{id}", "Providers", "Change a provider", "admin"],
  ["delete", "/api/health-service-providers/{id}", "Providers", "Delete a provider", "admin"],
  ["get", "/api/dashboard/overview", "Dashboard", "Admin figures", "admin"],
  ["post", "/api/webhooks/paystack", "Payments", "Called by the payment provider, with a signature", "public"],
];

const WHO: Record<Access, string> = {
  public: "Open to everyone.",
  user: "Needs a signed-in account.",
  admin: "Needs the ADMIN or STAFF_ADMIN role.",
  "money-admin": "Needs the ADMIN role.",
};

const schemaOf = (schema: z.ZodType) => {
  const { $schema: _, ...json } = z.toJSONSchema(schema, { io: "input", unrepresentable: "any" });
  return json;
};

export function openapi() {
  const paths: Record<string, Record<string, unknown>> = {};
  const add = (
    method: string,
    path: string,
    tag: string,
    summary: string,
    access: Access,
    body?: z.ZodType,
    query?: z.ZodType,
  ) => {
    const inPath = [...path.matchAll(/\{(\w+)\}/g)].map((m) => ({
      name: m[1],
      in: "path",
      required: true,
      schema: { type: "string" },
    }));
    const q = query ? (schemaOf(query) as { properties?: Record<string, object>; required?: string[] }) : {};
    const inQuery = Object.entries(q.properties ?? {}).map(([name, schema]) => ({
      name,
      in: "query",
      required: q.required?.includes(name) ?? false,
      schema,
    }));
    (paths[path] ??= {})[method] = {
      tags: [tag],
      summary,
      description: WHO[access],
      parameters: [...inPath, ...inQuery],
      ...(access === "public" ? {} : { security: [{ session: [] }] }),
      ...(body ? { requestBody: { required: true, content: { "application/json": { schema: schemaOf(body) } } } } : {}),
      responses: {
        "2XX": { description: "Done" },
        ...(body || query ? { 400: { description: "Something in the request is not valid" } } : {}),
        ...(access === "public" ? {} : { 401: { description: "Not signed in" }, 403: { description: "Not allowed" } }),
      },
    };
  };
  for (const [method, path, tag, summary, access] of EXISTING) add(method, path, tag, summary, access);
  for (const d of documented) {
    add(d.method, d.path.replace(/:(\w+)/g, "{$1}"), d.tag, d.summary, d.access, d.body, d.query);
  }
  return {
    openapi: "3.1.0",
    info: {
      title: "TakeHealth API",
      version: "1.1.0",
      description:
        "Amounts are in kobo. Errors are JSON with a `message` fit to show to people and, where useful, a `code`.",
    },
    components: {
      securitySchemes: { session: { type: "http", scheme: "bearer", description: "The token from signing in" } },
    },
    paths,
  };
}
