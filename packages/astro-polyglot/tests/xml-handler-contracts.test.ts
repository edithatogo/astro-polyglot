import { execSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  detectProject,
  dotNetXmlToAST,
  findXmlDocFile,
  parseDotNetXml,
  resolveProjectFile,
} from "../core/dotnet-xml-utils";
import {
  doxygenToAST,
  generateDoxyfile,
  parseCompoundXml,
  parseDoxygenXmlDir,
  runDoxygen,
} from "../core/doxygen-utils";
import type { Handler } from "../core/plugin";

vi.mock("node:child_process", () => ({ execSync: vi.fn() }));

const command = vi.mocked(execSync);
const output = "guide/api";
const dirs = new Set<string>();
let project: string;

async function load(language: string): Promise<Handler> {
  const mod = await import(`../handlers/${language}.ts`);
  const handler = mod[`${language}Handler`];
  expect(handler.name).toBe(language);
  return handler;
}

function unavailable(): never {
  throw new Error("Missing tool");
}

beforeEach(() => {
  project = mkdtempSync(join(tmpdir(), "polyglot-xml-"));
  dirs.add(project);
});

afterEach(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  dirs.clear();
});

const placeholders = [
  "apex",
  "clojure",
  "crystal",
  "d",
  "erlang",
  "gdscript",
  "gleam",
  "gml",
  "graphql",
  "groovy",
  "haskell",
  "idris",
  "lua",
  "matlab",
  "mojo",
  "nim",
  "ocaml",
  "odin",
  "perl",
  "pony",
  "purescript",
  "qsharp",
  "reason",
  "solidity",
  "vlang",
  "zig",
];

it.each(placeholders)("%s placeholders return an empty, labelled sidebar without launching tools", async (language) => {
  const handler = await load(language);
  expect(await handler.validate?.(project)).toEqual({ valid: true, errors: [] });
  expect(await handler.generate({ output })).toEqual({
    pages: [],
    sidebar: { label: language.toUpperCase(), items: [] },
  });
  expect(command).not.toHaveBeenCalled();
});

const doxygenXml = `<doxygen><compounddef kind="class">
<compoundname>Counter</compoundname>
<briefdescription><para>Counts items.</para></briefdescription>
<detaileddescription><para>Example module.</para></detaileddescription>
<sectiondef kind="public-func"><memberdef kind="function">
<name>add</name><type>int</type><definition>int Counter::add</definition><argsstring>(int n)</argsstring>
<briefdescription>Add a count.</briefdescription>
<detaileddescription><parameterlist kind="param"><parameteritem><parameternamelist>
<parametername>n</parametername></parameternamelist><parameterdescription>Amount</parameterdescription>
</parameteritem></parameterlist></detaileddescription></memberdef></sectiondef>
</compounddef></doxygen>`;

const doxygenLanguages = [
  ["ada", "*.ads"],
  ["c", "*.h"],
  ["cobol", "*.cbl"],
  ["fortran", "*.f90"],
  ["idl", "*.idl"],
  ["lex", "*.flex"],
  ["objc", "*.mm"],
  ["pascal", "*.pas"],
  ["tcl", "*.tcl"],
  ["verilog", "*.sv"],
  ["vhdl", "*.vhd"],
  ["yacc", "*.yy"],
];

// Only replace the external command. Keep the configuration, XML reader and MDX renderer real.
function doxygenFixture(xml?: string) {
  let config = "";
  command.mockImplementation((cmd, opts) => {
    if (cmd.endsWith(" --version")) return "1.13.2";
    const work = String(opts?.cwd);
    dirs.add(work);
    config = readFileSync(join(work, "Doxyfile"), "utf8");
    if (xml !== undefined) {
      const target = join(work, "doxygen_output", "xml");
      mkdirSync(target, { recursive: true });
      writeFileSync(join(target, "counter.xml"), xml);
      writeFileSync(join(target, "index.xml"), "<doxygenindex/>");
      writeFileSync(join(target, "ignored.txt"), doxygenXml);
    }
    return "";
  });
  return () => config;
}

describe.each(doxygenLanguages)("%s Doxygen contract", (language, pattern) => {
  it("selects language patterns and renders the XML result", async () => {
    const handler = await load(language);
    const config = doxygenFixture(doxygenXml);
    expect(await handler.validate?.(project)).toEqual({ valid: true, errors: [] });
    for (const options of [{}, { pagination: false }]) {
      const result = await handler.generate({ output, sourcePath: project, ...options });
      expect(config()).toContain(pattern);
      expect(config()).toContain(project);
      expect(result.pages.map((p) => p.path)).toContain(`${output}/counter.mdx`);
      expect(result.pages[0]?.frontmatter).toMatchObject({ title: "Counter", language });
      expect(result.sidebar.items).toHaveLength(1);
    }
  });

  it("reports missing input, missing executable, and empty extraction distinctly", async () => {
    const handler = await load(language);
    await expect(handler.generate({ output })).rejects.toThrow(/sourcePath/);
    await expect(handler.generate({ output, sourcePath: join(project, "missing") })).rejects.toThrow(/does not exist/);
    expect(command).not.toHaveBeenCalled();
    command.mockImplementation(unavailable);
    expect(await handler.validate?.(project)).toEqual({ valid: false, errors: ["doxygen not found"] });
    await expect(handler.generate({ output, sourcePath: project })).rejects.toThrow(/extraction failed/);
    doxygenFixture("<doxygenindex/>");
    await expect(handler.generate({ output, sourcePath: project })).rejects.toThrow(/no modules/);
  });
});

it("keeps Doxygen parameter names, descriptions and return types", () => {
  const doc = parseCompoundXml(doxygenXml);
  const ast = doxygenToAST([doc]);
  expect(ast[0]?.docstring).toBe("Counts items.\n\nExample module.");
  expect(ast[0]?.classes?.[0]?.methods).toMatchObject([
    { name: "add", parameters: [{ name: "n", description: "Amount" }], return_type: "int" },
  ]);
  expect(parseDoxygenXmlDir(join(project, "absent"))).toEqual([]);
  expect(doxygenToAST([parseCompoundXml("<compounddef/>")])[0]).toMatchObject({ name: "Unknown", classes: [] });
});

it("does not report a successful extraction when the tool creates no output", async () => {
  const config = doxygenFixture();
  expect(await runDoxygen({ inputDir: project, doxygenBin: "local-doxygen" })).toBeNull();
  expect(config()).toContain("API Reference");
  expect(command.mock.calls.map((args) => args[0])).toEqual(["local-doxygen --version", "local-doxygen"]);
  expect(generateDoxyfile({ inputDir: project, extraConfig: ["OPTIMIZE_OUTPUT_FOR_C = YES"] })).toContain(
    "OPTIMIZE_OUTPUT_FOR_C = YES",
  );
});

const dotnetXml = `<doc><assembly><name>Library</name></assembly><members>
<member name="M:Tools.Clock.Add(System.Int32)"><summary>Add time.</summary><param name="hours">Hours to add</param><returns>Timestamp</returns><remarks>UTC</remarks><example>Add(1)</example></member>
<member name="T:Tools.Clock"><summary>A clock.</summary></member>
<member name="P:Tools.Clock.Zone"><summary>Time zone.</summary><returns>String</returns></member>
<member name="F:Tools.Clock.Start"></member></members></doc>`;

describe.each([
  ["fsharp", "fsproj"],
  ["vbnet", "vbproj"],
])("%s XML project", (language, extension) => {
  it("chooses the declared assembly, groups its methods and renders MDX", async () => {
    const handler = await load(language);
    const file = join(project, `Sample.${extension}`);
    writeFileSync(
      file,
      "<Project><TargetFramework>net9.0</TargetFramework><AssemblyName>Library</AssemblyName></Project>",
    );
    writeFileSync(join(project, "Another.xml"), "<doc/>");
    writeFileSync(join(project, "Library.xml"), dotnetXml);
    expect(resolveProjectFile(file)).toEqual(detectProject(project));
    expect(resolveProjectFile(project)).toMatchObject({ assemblyName: "Library", targetFramework: "net9.0", language });
    expect(await handler.validate?.(project)).toEqual({ valid: true, errors: [] });
    for (const options of [{}, { pagination: true }]) {
      const pages = (await handler.generate({ output, projectPath: project, ...options })).pages;
      expect(pages[0]?.frontmatter).toMatchObject({ title: "Library.Clock", language });
      expect(pages.map((p) => p.body).join(" ")).toContain("Hours to add");
    }
  });
  it("rejects missing projects and absent or empty documentation", async () => {
    const handler = await load(language);
    await expect(handler.generate({ output })).rejects.toThrow(/projectPath/);
    await expect(handler.generate({ output, projectPath: join(project, "none") })).rejects.toThrow(/does not exist/);
    await expect(handler.generate({ output, projectPath: project })).rejects.toThrow(/Could not find XML/);
    writeFileSync(join(project, "Empty.xml"), "<doc/>");
    await expect(handler.generate({ output, projectPath: project })).rejects.toThrow(/no modules/);
    command.mockImplementation(unavailable);
    expect(await handler.validate?.(project)).toMatchObject({ valid: false });
  });
});

it("recognizes supported project files and ignores hidden XML", () => {
  const absent = join(project, "absent");
  expect(detectProject(absent)).toBeNull();
  expect(findXmlDocFile(absent)).toBeNull();
  expect(resolveProjectFile(absent)).toBeNull();
  const hidden = join(project, ".hidden.xml");
  writeFileSync(hidden, dotnetXml);
  expect(resolveProjectFile(hidden)).toBeNull();
  expect(findXmlDocFile(project)).toBeNull();
  const cs = join(project, "Example.csproj");
  writeFileSync(cs, "<Project/>");
  expect(resolveProjectFile(cs)).toMatchObject({ assemblyName: "Example", language: "csharp" });
  expect(resolveProjectFile(project)).toEqual(resolveProjectFile(cs));
});

it("hydrates a type declared after its members and ignores malformed names", () => {
  const parsed = parseDotNetXml(dotnetXml);
  expect(parsed.members[0]).toMatchObject({ remarks: "UTC", example: "Add(1)" });
  const clock = dotNetXmlToAST(parsed)[0]?.classes?.[0];
  expect(clock).toMatchObject({
    name: "Clock",
    docstring: "A clock.",
    methods: [{ name: "Add", return_type: "Timestamp" }],
    properties: [{ name: "Zone", type: "String" }, { name: "Start" }],
  });
  expect(
    dotNetXmlToAST({
      members: [{ name: "T:Test.App" }, { name: "M:Test.App.Run" }, { name: "bad" }, { name: "M:other" }],
    }).map((m) => m.name),
  ).toEqual(["Assembly.App"]);
});

it("separates fields from signals and ignores unsupported kinds", () => {
  const doc = parseCompoundXml(
    '<compounddef kind="struct"><compoundname>Item</compoundname><briefdescription>State</briefdescription><sectiondef kind="public-attrib">' +
      '<memberdef kind="variable"><name>size</name><type>int</type><definition>int size</definition><briefdescription>Size</briefdescription><detaileddescription>Item size.</detaileddescription></memberdef>' +
      '<memberdef kind="signal"><name>changed</name><definition>void changed</definition></memberdef>' +
      '<memberdef kind="slot"><name>reset</name><definition>void reset</definition><briefdescription>Reset state.</briefdescription></memberdef>' +
      '<memberdef kind="enum"><name>ignored</name></memberdef></sectiondef></compounddef>',
  );
  expect(doc.sections?.[0]?.kind).toBe("public-attrib");
  const cls = doxygenToAST([doc])[0]?.classes?.[0];
  expect(cls?.properties).toEqual([{ name: "size", type: "int", docstring: "Size" }]);
  expect(cls?.methods?.map((m) => m.name)).toEqual(["changed", "reset"]);
});

it("accepts sparse compound metadata and skips unnamed parameters", () => {
  const member =
    '<memberdef><argsstring>(value)</argsstring><detaileddescription><parameterlist kind="param"><parameteritem/><parameteritem><parametername>value</parametername></parameteritem><parameteritem></parameteritem></parameterlist></detaileddescription></memberdef>';
  const doc = parseCompoundXml(`<compounddef><sectiondef>${member}</sectiondef></compounddef>`);
  expect(doc.sections?.[0]?.kind).toBe("public-func");
  expect(doxygenToAST([doc])[0]?.classes?.[0]?.methods).toMatchObject([
    { name: "unknown", signature: "(value)", parameters: [{ name: "value" }] },
  ]);
});

it("returns no extraction if the build fails after discovery", async () => {
  command.mockImplementation((cmd, opts) => {
    if (cmd.endsWith("--version")) return "1.12";
    if (opts?.cwd) dirs.add(String(opts.cwd));
    throw new Error("Invalid Doxyfile");
  });
  expect(await runDoxygen({ inputDir: project })).toBeNull();
});
