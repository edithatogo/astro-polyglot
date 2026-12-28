import { afterEach, expect, it, vi } from "vitest";
import pkg from "../package.json";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.doUnmock("node:module");
  vi.resetModules();
});

it("prefers the version injected by the bundle", async () => {
  vi.stubGlobal("POLYGLOT_VERSION", "5.1.2-test");
  expect((await import("../core/version")).VERSION).toBe("5.1.2-test");
});

it("reports the version of the package in an unbundled checkout", async () => {
  vi.stubGlobal("POLYGLOT_VERSION", "");
  expect((await import("../core/version")).VERSION).toBe(pkg.version);
});

it("uses a development version if the package has no version field", async () => {
  vi.doMock("node:module", () => ({ createRequire: () => () => ({}) }));
  expect((await import("../core/version")).VERSION).toBe("0.0.0-dev");
});

it("uses a development version if package metadata cannot be read", async () => {
  vi.doMock("node:module", () => ({
    createRequire: () => () => {
      throw new Error("Missing package metadata");
    },
  }));
  expect((await import("../core/version")).VERSION).toBe("0.0.0-dev");
});
