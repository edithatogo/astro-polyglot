import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { polyglotLoader } from "../core/loader";
import {
  detectLanguage,
  extractCommentBlocks,
  naturalDocsToAST,
  parseDirectory,
  parseDocBlock,
  parseFile,
} from "../core/natural-docs-fallback";
import { HandlerCache, resolveHandlers, runHandlers } from "../core/router";
import { powershellHandler } from "../handlers/powershell";

let root: string;
const config = {
  extensions: [".demo"],
  commentSyntaxes: [
    { blockStart: "/**", blockEnd: "*/", isDocSyntax: true },
    { linePrefix: "///", isDocSyntax: true },
  ],
};
const logger = { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() };
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "polyglot-discovery-"));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

it("binds adjacent comment lines to the declaration after the last line", () => {
  const source = [
    "/// Scale an input.",
    "///",
    "/// Multiplies it by two.",
    "/// @param x A number",
    "/// @returns int",
    "function twice(x)",
  ].join("\r\n");
  expect(naturalDocsToAST(source, config)[0]).toMatchObject({
    name: "fallback",
    functions: [
      {
        name: "twice",
        docstring: "Scale an input.\n\nMultiplies it by two.",
        parameters: [{ name: "x", description: "A number" }],
        return_type: "int",
      },
    ],
  });
});

it("keeps the first source line and associates a decorated block with its class", () => {
  const text = "\n/**\n * Counts events.\n */\nclass Counter {}";
  expect(extractCommentBlocks(text, config)).toMatchObject([{ line: 2, text: "Counts events." }]);
  expect(naturalDocsToAST(text, config, "events-api")[0]).toMatchObject({
    name: "events_api",
    classes: [{ name: "Counter", docstring: "Counts events." }],
  });
  expect(extractCommentBlocks("/** unfinished\n * still text", config)[0]?.text).toBe("unfinished\nstill text");
  expect(extractCommentBlocks("/** first */", config)[0]?.text).toBe("first");
  expect(naturalDocsToAST("const ignored=0", config)).toEqual([]);
});

it("uses module and file names when declarations are absent", () => {
  expect(parseDocBlock("@PARAM")).toMatchObject({ tags: [{ name: "param", value: undefined }] });
  expect(
    naturalDocsToAST("/// @module a-b\n/// @param\n/// @returns bool\nconst data=1", config)[0]?.functions?.[0],
  ).toMatchObject({ name: "a_b", parameters: [{ name: "param" }], return_type: "bool" });
  expect(naturalDocsToAST("/// Sample", config)[0]?.functions?.[0].name).toBe("module");
  expect(naturalDocsToAST("/// Sample\nunknown syntax", config, "a.b")[0]?.functions?.[0].name).toBe("a_b");
  expect(naturalDocsToAST("/// Empty\nfunction f()", config)[0]?.functions?.[0].parameters).toBeUndefined();
});

it("walks source folders, ignoring dependencies, hidden folders and unknown file types", () => {
  for (const folder of ["node_modules", "dist", ".history", "source"]) {
    mkdirSync(join(root, folder));
    writeFileSync(join(root, folder, "Sample.HS"), "-- An item\nmodule Demo");
  }
  writeFileSync(join(root, "file.unknown"), "-- Skip");
  expect(detectLanguage("sample.HS")).toEqual(detectLanguage("sample.hs"));
  expect(parseFile(join(root, "absent.hs"))).toEqual([]);
  expect(parseFile(join(root, "file.unknown"))).toEqual([]);
  expect(parseDirectory(join(root, "absent"))).toEqual([]);
  expect(parseDirectory(root).map((m) => m.name)).toEqual(["Sample"]);
});

it("extracts nested PowerShell sources and reports missing or empty folders", async () => {
  const output = "api";
  await expect(powershellHandler.generate({ output })).rejects.toThrow(/sourcePath/);
  await expect(powershellHandler.generate({ output, sourcePath: join(root, "unknown") })).rejects.toThrow(
    /does not exist/,
  );
  await expect(powershellHandler.generate({ output, sourcePath: root })).rejects.toThrow(/no modules/);
  mkdirSync(join(root, "nested"));
  writeFileSync(join(root, "ignore.txt"), "# unsupported");
  writeFileSync(join(root, "nested", "alpha.ps1"), "# Counts\nfunction Count");
  writeFileSync(join(root, "beta.psm1"), "<# Clock #>\nclass Clock");
  expect(await powershellHandler.validate?.(root)).toMatchObject({ valid: true });
  for (const options of [{}, { pagination: true }]) {
    const { pages } = await powershellHandler.generate({ sourcePath: root, output, ...options });
    expect(pages.map((p) => p.path)).toEqual(expect.arrayContaining(["api/alpha.mdx", "api/beta.mdx"]));
  }
});

it("persists cache entries and invalidates only on source changes", async () => {
  const entry = join(root, "a.ps1");
  writeFileSync(entry, "# A\nfunction A");
  writeFileSync(join(root, "b.ps1"), "# B\nfunction B");
  const [item] = resolveHandlers(
    { zig: { entryPoints: [entry], sourcePath: root, cratePath: join(root, "missing") } },
    logger,
  );
  const cache = new HandlerCache();
  expect(await runHandlers([item], {}, logger, cache)).toHaveLength(1);
  const next = new HandlerCache();
  next.load(JSON.parse(JSON.stringify(cache.entries())));
  for (const folder of ["dist", "node_modules", ".tmp"]) {
    mkdirSync(join(root, folder));
    writeFileSync(join(root, folder, "other.ts"), "ignored");
  }
  expect(await runHandlers([item], {}, logger, next)).toEqual([]);
  expect(logger.info).toHaveBeenCalledWith(expect.stringContaining("Cache hit"));
  writeFileSync(entry, "# Updated\nfunction A");
  expect(await runHandlers([item], {}, logger, next)).toHaveLength(1);
});

it("continues after a failed handler unless failFast is set", async () => {
  const list = resolveHandlers({ powershell: {}, zig: {} }, logger);
  expect(await runHandlers(list, { concurrency: 0 }, logger)).toHaveLength(1);
  expect(logger.error).toHaveBeenCalledWith(expect.stringContaining("sourcePath"));
  await expect(runHandlers(list, { concurrency: 1, failFast: true }, logger)).rejects.toThrow(/sourcePath/);
});

it("watches source and entry paths once and refreshes only on matching changes", async () => {
  const source = join(root, "source");
  const entry = join(root, "index.ts");
  const loader = polyglotLoader({ zig: { sourcePath: source, entryPoints: [entry] }, apex: {} });
  const context = {
    meta: new Map([["handlerCache", "broken"]]),
    store: { clear: vi.fn(), set: vi.fn() },
    logger,
    watcher: { add: vi.fn(), on: vi.fn() },
    refresh: vi.fn(),
  };
  await loader.load(context as any);
  await loader.load(context as any);
  expect(context.watcher.add).toHaveBeenCalledWith([entry, source]);
  expect(context.watcher.on).toHaveBeenCalledTimes(1);
  const changed = context.watcher.on.mock.calls[0][1];
  changed(join(root, "elsewhere"));
  expect(context.refresh).not.toHaveBeenCalled();
  changed(join(source, "example.zig"));
  changed(entry);
  expect(context.refresh).toHaveBeenCalledTimes(2);
  changed(join(root, "source-old", "demo.zig"));
  expect(context.refresh).toHaveBeenCalledTimes(2);
});
