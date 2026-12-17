import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { findRoute } from "@/services/server";

const ok = () => new Response(JSON.stringify({ status: "ok" }));
const direct = (url: unknown) => String(url).startsWith("https://");
/** A network that swallows requests without ever answering. */
const hangs = (init?: RequestInit) =>
  new Promise<Response>((_, fail) => init?.signal?.addEventListener("abort", () => fail(new Error("aborted"))));

describe("findRoute", () => {
  beforeEach(() => {
    sessionStorage.clear();
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("uses the server directly when it answers, without trying the website", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async () => ok());
    expect(await findRoute()).toContain("onrender.com");
    await vi.runAllTimersAsync();
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("goes through the website when the network can't reach the server", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation((url, init) => (direct(url) ? hangs(init) : Promise.resolve(ok())));
    const route = findRoute();
    await vi.advanceTimersByTimeAsync(2_500);
    expect(await route).toBe("");
  });

  it("does not mistake the website's home page for the server", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
      if (direct(url)) throw new TypeError("Failed to fetch");
      return new Response("<!doctype html>");
    });
    expect(await findRoute()).toContain("onrender.com");
    expect(sessionStorage.getItem("serverRoute")).toBeNull();
  });
});
