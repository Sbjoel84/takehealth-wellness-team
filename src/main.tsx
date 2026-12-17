import { createRoot } from "react-dom/client";
import App from "./App.tsx";
import "./index.css";
import { serverBase } from "./services/server";

// A new release replaces the page files, so a tab left open from before it can ask for one
// that is gone. Reload to get the new version, but not repeatedly if that doesn't help.
window.addEventListener("vite:preloadError", (event) => {
  const last = Number(sessionStorage.getItem("reloadedAt") ?? 0);
  if (Date.now() - last < 60_000) return;
  sessionStorage.setItem("reloadedAt", String(Date.now()));
  event.preventDefault();
  window.location.reload();
});

// The server sleeps when nobody is using it. Waking it now means it is ready by the time
// someone has read the page and searches or signs in.
void serverBase();

createRoot(document.getElementById("root")!).render(<App />);
