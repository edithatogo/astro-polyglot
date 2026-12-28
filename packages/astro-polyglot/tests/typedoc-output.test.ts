import { afterEach, describe, expect, it, vi } from "vitest";
import { javascriptHandler } from "../handlers/javascript";
import { typescriptHandler } from "../handlers/typescript";

const convert = vi.fn();
const bootstrap = vi.fn(async () => ({
  options: { addReader: vi.fn() },
  convert,
  serializer: { projectToObject: (project: unknown) => project },
}));

afterEach(() => {
  vi.doUnmock("typedoc");
});

describe.each([typescriptHandler, javascriptHandler])("$name TypeDoc conversion", (handler) => {
  const options = { output: "api", entryPoints: ["example"] };
  it("renders nested and top-level declarations from serialized reflections", async () => {
    vi.doMock("typedoc", () => ({
      Application: { bootstrap },
      TSConfigReader: class {},
      normalizePath: (p: string) => p,
    }));
    const comment = { summary: [{ text: "A small " }, { text: "counter." }] };
    const type = { name: "number" };
    const signatures = [
      { parameters: [{ name: "x", type, comment }, { name: "y", type: { type: "literal" } }, { name: "z" }], type },
    ];
    const children = [
      {
        kind: 128,
        name: "Counter",
        comment,
        children: [
          { kind: 512, name: "add", signatures, comment },
          { kind: 256, name: "reset", signatures: [{}] },
          { kind: 1024, name: "value", type },
          { kind: 1024, name: "status", type: { type: "literal" } },
          { kind: 1024, name: "other" },
        ],
      },
      { kind: 128, name: "Empty" },
      { kind: 64, name: "increment", signatures },
      { kind: 64, name: "overload", signatures: [] },
      { kind: 64, name: "zero", signatures: [{ parameters: [], type: { type: "intrinsic" } }] },
      { kind: 64, name: "idle" },
      { kind: 32, name: "total", type },
      { kind: 256, name: "unnamed" },
      { kind: 1024, name: "label", type: { type: "literal" } },
      { kind: 0, name: "unknown" },
    ];
    convert.mockResolvedValue({
      children: [
        { kind: 1, name: "Numbers", comment, children },
        { kind: 2, name: "Empty", comment: { summary: [] } },
        ...children,
      ],
    });
    expect(await handler.validate?.(".")).toMatchObject({ valid: true });
    const result = await handler.generate({ ...options, pagination: true, tsconfig: "tsconfig.json" });
    expect(bootstrap).toHaveBeenCalledWith(
      expect.objectContaining({ tsconfig: "tsconfig.json", entryPoints: ["example"] }),
    );
    expect(result.pages[0]?.frontmatter).toMatchObject({ title: "Numbers", description: "A small counter." });
    expect(result.pages.map((p) => p.path)).toEqual(
      expect.arrayContaining(["api/numbers-counter.mdx", "api/empty.mdx", "api/api.mdx"]),
    );
    expect(result.pages.map((p) => p.body).join(" ")).toContain("increment");
    convert.mockResolvedValue({ children: [{ kind: 2, name: "Only" }] });
    expect((await handler.generate(options)).pages).toHaveLength(1);
  });
  it("surfaces invalid inputs, missing projects and empty conversions", async () => {
    vi.doMock("typedoc", () => ({
      Application: { bootstrap },
      TSConfigReader: class {},
      normalizePath: (p: string) => p,
    }));
    await expect(handler.generate({ output: "api" })).rejects.toThrow(/entryPoint/);
    await expect(handler.generate({ ...options, entryPoints: [] })).rejects.toThrow(/entryPoint/);
    convert.mockResolvedValue(undefined);
    await expect(handler.generate(options)).rejects.toThrow(/no project/);
    convert.mockResolvedValue({});
    await expect(handler.generate(options)).rejects.toThrow(/no modules/);
  });
  it("identifies a missing TypeDoc application", async () => {
    vi.doMock("typedoc", () => ({ Application: undefined }));
    expect(await handler.validate?.(".")).toMatchObject({ valid: false });
  });
});
