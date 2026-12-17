// Off until VITE_SENTRY_DSN is set, and then downloaded only after the page is up.
let sentry: Promise<typeof import("@sentry/react")> | null = null;

export function startErrorTracking() {
  const dsn = import.meta.env.VITE_SENTRY_DSN as string | undefined;
  if (!dsn || sentry) return;
  sentry = import("@sentry/react").then((s) => {
    s.init({
      dsn,
      environment: window.location.hostname,
      // What people typed or looked at must not leave their device.
      beforeSend: (event) => {
        delete event.user;
        delete event.breadcrumbs;
        if (event.request) event.request = { url: event.request.url?.split("?")[0] };
        return event;
      },
    });
    return s;
  });
}

export function reportError(error: unknown) {
  console.error(error);
  void sentry?.then((s) => s.captureException(error));
}
