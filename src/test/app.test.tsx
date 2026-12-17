import { render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import App from "@/App";

// The whole app, so that a part placed outside what it needs fails here and not on the live site.
describe("the app", () => {
  it("opens without crashing", () => {
    window.matchMedia ??= (() => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })) as never;
    window.IntersectionObserver ??= class { observe() {} unobserve() {} disconnect() {} } as never;
    window.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as never;
    window.scrollTo = () => {};
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("no network in tests"));
    const { container } = render(<App />);
    expect(container.innerHTML).not.toBe("");
  });
});
