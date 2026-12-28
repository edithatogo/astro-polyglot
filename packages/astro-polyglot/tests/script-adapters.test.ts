import { execFileSync, execSync } from "node:child_process";
import { describe, expect, it, vi } from "vitest";
import { juliaHandler } from "../handlers/julia";
import { pythonHandler } from "../handlers/python";
import { rHandler } from "../handlers/r";

vi.mock("node:child_process", () => ({ execSync: vi.fn(), execFileSync: vi.fn() }));

describe.each([juliaHandler, pythonHandler, rHandler])("$name extraction", (handler) => {
  const options = { output: "api", entryPoints: ["src/example"] };
  it("renders a module and passes the requested entry point to the extractor", async () => {
    expect(await handler.validate?.(".")).toMatchObject({ valid: true });
    vi.mocked(execFileSync).mockReturnValue(JSON.stringify({ modules: [{ name: "Example", docstring: "Demo" }] }));
    const result = await handler.generate({ ...options, pagination: true, basePath: "/docs/" });
    expect(result.pages[0]?.frontmatter).toMatchObject({ title: "Example", language: handler.name });
    expect(vi.mocked(execFileSync).mock.calls[0]?.[1]).toContain("src/example");
  });
  it("distinguishes executable failure, missing input and an extractor diagnostic", async () => {
    vi.mocked(execSync).mockImplementation(() => {
      throw new Error("unavailable");
    });
    expect(await handler.validate?.(".")).toMatchObject({ valid: false });
    await expect(handler.generate({ output: "api" })).rejects.toThrow(/entryPoint/);
    await expect(handler.generate({ ...options, entryPoints: [] })).rejects.toThrow(/entryPoint/);
    vi.mocked(execFileSync).mockReturnValue(JSON.stringify({ errors: [{ error: "missing source" }] }));
    await expect(handler.generate(options)).rejects.toThrow("missing source");
    vi.mocked(execFileSync).mockReturnValue("{}");
    expect((await handler.generate(options)).pages).toEqual([]);
  });
});
