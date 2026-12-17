import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { it } from "node:test";
import type { Request, Response } from "express";
import { limitInFlight } from "../src/lib/overload.js";

const fakeResponse = () => {
  const res = Object.assign(new EventEmitter(), {
    code: 200,
    headers: {} as Record<string, string>,
    set(k: string, v: string) { this.headers[k] = v; return this; },
    status(c: number) { this.code = c; return this; },
    json() { return this; },
  });
  return res;
};

it("turns extra requests away, then takes them again when there is room", () => {
  const limit = limitInFlight(1);
  const send = (path = "/api/x") => {
    const res = fakeResponse();
    let ran = false;
    limit({ path } as Request, res as unknown as Response, () => { ran = true; });
    return { res, ran };
  };
  const first = send();
  const second = send();
  assert.equal(first.ran, true);
  assert.equal(second.ran, false);
  assert.equal(second.res.code, 503);
  assert.ok(Number(second.res.headers["Retry-After"]) >= 2);
  assert.equal(send("/health").ran, true); // the host's health check is never turned away
  first.res.emit("close");
  assert.equal(send().ran, true);
});
