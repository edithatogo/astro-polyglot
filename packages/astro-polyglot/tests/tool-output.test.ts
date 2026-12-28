import { execFileSync, execSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Handler } from "../core/plugin";

vi.mock("node:child_process", () => ({ execSync: vi.fn(), execFileSync: vi.fn() }));
// The adapters expect command output at specific locations. Keep all fixture I/O in memory.
const scripts = vi.hoisted(() => ({ installed: true }));
const files = vi.hoisted(() => new Map<string, string>());
vi.mock("node:fs", () => ({
  existsSync: (path: string) =>
    files.has(path) || (scripts.installed && /scripts[/\\\\](sas_extract.sas|stata_extract.do)$/.test(path)),
  readFileSync: (path: string) => {
    const value = files.get(path);
    if (value === undefined) throw new Error(`Unexpected read: ${path}`);
    return value;
  },
  writeFileSync: (path: string, data: string) => files.set(path, data),
  mkdtempSync: (prefix: string) => `${prefix}fixture`,
  readdirSync: (dir: string, opts?: { withFileTypes?: boolean }) => {
    const prefix = join(dir, "/");
    const names = [...files.keys()]
      .filter((p) => p.startsWith(prefix))
      .map((p) => p.slice(prefix.length))
      .filter((p) => p && !p.includes("/"));
    return opts?.withFileTypes
      ? names.map((name) => ({
          name,
          isDirectory: () => files.get(join(dir, name)) === "dir",
          isFile: () => files.get(join(dir, name)) !== "dir",
        }))
      : names;
  },
}));
const root = resolve("fixture");
const source = join(root, "sample");
const options = { output: "api", entryPoints: [source], cratePath: root, modulePath: root, projectPath: root };
const run = vi.mocked(execSync);
function missing(): never {
  throw new Error("Tool unavailable");
}
async function load(language: string): Promise<Handler> {
  const mod = await import(`../handlers/${language}.ts`);
  return mod[`${language}Handler`];
}
function fixture(path: string, value: unknown) {
  files.set(path, JSON.stringify(value));
}

beforeEach(() => {
  scripts.installed = true;
  files.clear();
  files.set(root, "");
  files.set(source, "");
});

describe.each([
  "go",
  "sas",
  "scala",
  "stata",
  "dart",
  "ruby",
  "elixir",
  "rust",
  "csharp",
  "cpp",
  "php",
  "kotlin",
  "swift",
])("%s adapter", (language) => {
  it("checks tool availability and validates required input", async () => {
    const handler = await load(language);
    expect(await handler.validate?.(root)).toMatchObject({ valid: true });
    run.mockImplementation(missing);
    expect(await handler.validate?.(root)).toMatchObject({ valid: false });
    await expect(handler.generate({ output: "api" })).rejects.toThrow(/requires/);
  });
  it("reports missing source or extractor output", async () => {
    const handler = await load(language);
    files.clear();
    await expect(handler.generate(options)).rejects.toThrow(/no modules|does not exist|did not produce/i);
    if (["ruby", "dart", "scala", "sas", "stata", "php"].includes(language))
      await expect(handler.generate({ ...options, entryPoints: [] })).rejects.toThrow(/entryPoint/);
  });
});

it("maps Go functions, struct methods and field descriptions", async () => {
  const handler = await load("go");
  const fn = {
    name: "Double",
    description: "Twice the input",
    signature: "Double(n int) int",
    params: [{ name: "n", type: "int" }],
    returns: [{ type: "int" }],
  };
  const functions = [fn, { name: "Empty" }];
  const types = [
    {
      name: "Counter",
      description: "Count",
      methods: functions,
      fields: [{ name: "Sum", type: "int", description: "Current total" }, { name: "Label" }],
    },
    { name: "Object" },
  ];
  run.mockReturnValue(
    JSON.stringify({ "org/library": { name: "math", description: "Numbers", functions, types }, "org/empty": {} }),
  );
  const result = await handler.generate({ ...options, pagination: true });
  expect(result.pages.map((p) => p.path)).toEqual(
    expect.arrayContaining(["api/math.mdx", "api/math-counter.mdx", "api/empty.mdx"]),
  );
  run.mockReturnValue("{}");
  await expect(handler.generate(options)).rejects.toThrow(/no modules/);
});

it("reads Stata descriptions and options with or without a syntax heading", async () => {
  const handler = await load("stata");
  run.mockImplementationOnce(missing).mockReturnValue("Stata SE");
  expect(await handler.validate?.(root)).toMatchObject({ valid: true });
  run.mockReturnValue("Title\nRead data\nSyntax\n- path: source\n- dry run\n- quiet\nlevel (percentage)");
  const result = await handler.generate({ ...options, pagination: true });
  expect(result.pages[0]?.frontmatter.description).toBe("Read data");
  run.mockReturnValue("- rows: maximum");
  expect((await handler.generate(options)).pages).toHaveLength(2);
  run.mockReturnValue("Title");
  expect((await handler.generate(options)).pages).toHaveLength(1);
  run.mockReturnValue(" ");
  await expect(handler.generate(options)).rejects.toThrow(/no modules/);
});

it("reads SAS macro parameters and documented data fields", async () => {
  const handler = await load("sas");
  run.mockReturnValue(
    "%macro load(path, n=2) /* Load records */\n%macro end()\n1 count Num 8\n* @macro load Read records *;\n* @function check Verify *;\n* @dataset data Results *;",
  );
  const result = await handler.generate({ ...options, pagination: true });
  expect(result.pages[0]?.body).toContain("load");
  run.mockReturnValue("1 label Char 4");
  expect((await handler.generate(options)).pages[0]?.path).toBe("api/sample.mdx");
});

it("combines Scala classes, traits, functions and values while ignoring unrelated files", async () => {
  const handler = await load("scala");
  const path = "/tmp/astro-polyglot-scaladoc";
  files.set(path, "");
  files.set(join(path, "invalid.json"), "invalid");
  files.set(join(path, "info.txt"), "text");
  fixture(join(path, "empty.json"), {});
  await expect(handler.generate(options)).rejects.toThrow(/no modules/);
  const comment = { body: { text: "Double a value." }, tags: [{ tag: "@param", paramName: "x", text: "Amount" }] };
  const members = [
    {
      kind: "def",
      name: "double",
      resultType: "Int",
      comment,
      params: [{ name: "x", typeName: "Int", defaultValue: "0" }, { name: "y" }],
    },
    { kind: "function", name: "noop" },
    { kind: "method", name: "get", params: [{ name: "key" }] },
    { kind: "val", name: "a", valueType: "String" },
    { kind: "var", name: "b", resultType: "Int" },
    { kind: "lazy val", name: "c" },
    { kind: "other", name: "extra" },
  ];
  fixture(join(path, "example.json"), {
    name: "Numbers",
    comment: { body: { blocks: [{ text: "Example" }] } },
    members: [
      { kind: "class", name: "Box", members },
      { kind: "object", name: "Obj", comment: {} },
      { kind: "trait", name: "List" },
      { kind: "case class", name: "Flags" },
      ...members,
    ],
  });
  fixture(join(path, "only.json"), { name: "More" });
  const result = await handler.generate({ ...options, pagination: true, classpath: "lib" });
  expect(result.pages[0]?.frontmatter.description).toBe("Example");
  expect(result.pages.map((p) => p.path)).toContain("api/numbers-box.mdx");
});

it("renders the YARD namespace, class methods, properties and constants", async () => {
  const handler = await load("ruby");
  const path = "/tmp/astro-polyglot-yard/yard.json";
  await expect(handler.generate(options)).rejects.toThrow(/no modules/);
  const params = [{ name: "n", types: ["Integer"], docstring: "Amount", default: "1" }, { name: "unused" }];
  const methods = [
    { name: "add", kind: "method", params, docstring: "Add", return_types: ["Int"] },
    { kind: "instance_method", name: "clear", return_type: "void" },
    { name: "build", kind: "class_method", params },
  ];
  const children = [
    ...methods,
    { kind: "attr_accessor", name: "state", docstring: "Value", return_types: ["String"] },
    { kind: "attr_reader" },
    { kind: "attr_writer" },
    { kind: "attribute" },
    { kind: "other" },
  ];
  const data = [
    { name: "Box", kind: "class", children, docstring: "A box." },
    { name: "Array", kind: "module" },
    ...methods,
    { name: "COUNT", kind: "constant" },
    { name: "level", kind: "variable" },
    { name: "other", kind: "attr" },
  ];
  fixture(path, [
    {},
    { name: "missingPath" },
    ...data.map((item) => ({ ...item, namespace: "Root::Utils", path: item.name })),
  ]);
  const result = await handler.generate({ ...options, pagination: true });
  expect(result.pages.map((p) => p.path)).toContain("api/utils-box.mdx");
  expect(result.pages.map((p) => p.body).join(" ")).toContain("add");
});

it("groups dartdoc entries by library and keeps nested methods with their class", async () => {
  const handler = await load("dart");
  const path = "/tmp/astro-polyglot-dartdoc.json";
  await expect(handler.generate(options)).rejects.toThrow(/no modules/);
  const parameters = [
    { name: "n", type: "int", isOptional: true, description: "Amount", defaultValue: "1" },
    { name: "value" },
  ];
  const children = [
    { kind: "method", name: "add", parameters, documentation: "Increment", returnType: "int" },
    { kind: "constructor", name: "new" },
    { kind: "method_operator", name: "op" },
    { kind: "property", name: "label", type: "String" },
    { kind: "constant", name: "total", returnType: "int" },
    { kind: "field", name: "n" },
  ];
  fixture(path, [
    { name: "Box", kind: "class", description: "A box", qualifiedName: "demo.Box" },
    ...children.map((item) => ({ ...item, enclosingElement: { name: "Box", qualifiedName: "demo" } })),
    { kind: "function", name: "twice", parameters, returnType: "int", documentation: "Double" },
    { kind: "top_level_function", name: "noop" },
    { kind: "variable", name: "x", returnType: "double" },
    { kind: "top_level_variable", name: "y", type: "String" },
    ...["enum", "extension", "mixin", "constant", "unknown"].map((kind) => ({ kind, name: kind })),
  ]);
  const result = await handler.generate({ ...options, pagination: true });
  expect(result.pages.map((p) => p.path)).toContain("api/demo-box.mdx");
  expect(result.pages.map((p) => p.body).join(" ")).toContain("Increment");
});

it("reads ExDoc from the Mix output directory including callbacks and tasks", async () => {
  const handler = await load("elixir");
  await expect(handler.generate(options)).rejects.toThrow(/mix.exs/);
  files.set(join(root, "mix.exs"), "");
  await expect(handler.generate(options)).rejects.toThrow(/JSON output/);
  const dir = join(root, "doc");
  files.set(dir, "");
  files.set(join(dir, "ex_doc.json"), "{");
  fixture(join(dir, "docs.json"), {});
  await expect(handler.generate(options)).rejects.toThrow(/no modules/);
  const fun = { name: "double", spec: "double(n :: integer()) :: integer()", doc: "Multiply by two" };
  const callbacks = [{ name: "run", signature: "run(x)" }, { name: "noop" }, { ...fun, name: "call" }];
  fixture(join(dir, "docs.json"), {
    modules: [
      {
        module: "Example",
        moduledoc: "Numbers",
        functions: [
          fun,
          { name: "zero", signature: "zero()" },
          { name: "bare" },
          { name: "bad", signature: "unfinished(" },
        ],
        callbacks,
        types: [{ name: "count", spec: "integer", doc: "Count" }, { name: "word", type: "string" }, { name: "alias" }],
        tasks: [
          { name: "start", signature: "start(x)", doc: "Start" },
          { name: "stop", spec: "stop()" },
          { name: "reset" },
        ],
      },
      { id: "Other" },
      {},
    ],
  });
  const result = await handler.generate({ ...options, pagination: true });
  expect(result.pages[0]?.frontmatter.title).toBe("Example");
  expect(result.pages.map((p) => p.body).join(" ")).toContain("Multiply by two");
});

it("reads rustdoc modules once and resolves both crate and workspace output", async () => {
  const handler = await load("rust");
  await expect(handler.generate(options)).rejects.toThrow(/rustdoc JSON/);
  const parent = resolve(root, "..", "target", "doc", "fixture.json");
  fixture(parent, { index: {} });
  await expect(handler.generate(options)).rejects.toThrow(/no modules/);
  const decl = { params: [{ name: "n", type: "u32" }], output: { name: "u32" } };
  const fn = { kind: "function", name: "count", docs: "Count", decl, header: { asyncness: "async", safety: "unsafe" } };
  const inner = [
    { ...fn, kind: "method" },
    { kind: "method", name: "new", decl: { params: [], output: { name: "()" } } },
    { kind: "field", name: "value", docs: "Value", type: "u32" },
    { kind: "ignored" },
  ];
  const crate = {
    kind: "crate",
    name: "Numbers",
    docs: "Numbers",
    inner: [
      { kind: "struct", name: "Box", docs: "Box", inner },
      fn,
      { kind: "function", name: "empty", decl: {} },
      { kind: "function", name: "other" },
      { kind: "constant", name: "LIMIT", docs: "Bound" },
      { kind: "static", name: "total" },
      { kind: "enum", name: "Mode" },
      { kind: "union", name: "Value" },
      { kind: "trait", name: "Read" },
      { kind: "other" },
    ],
  };
  fixture(join(root, "target", "doc", "fixture.json"), {
    index: { crate, duplicate: crate, other: { kind: "module" }, function: fn },
  });
  const result = await handler.generate({ ...options, pagination: true });
  expect(result.pages.map((p) => p.path)).toContain("api/numbers-box.mdx");
  expect(result.pages.filter((p) => p.path === "api/numbers.mdx")).toHaveLength(1);
});

it.each(["stata", "sas"])("reports a missing packaged %s extraction script", async (language) => {
  scripts.installed = false;
  await expect((await load(language)).generate(options)).rejects.toThrow(/script not found/);
});

it("finds C# XML in a custom target framework and groups methods with the correct type", async () => {
  const handler = await load("csharp");
  await expect(handler.generate(options)).rejects.toThrow(/find XML/);
  const dir = join(root, "bin", "Release");
  files.set(dir, "dir");
  files.set(join(dir, "net10.0"), "dir");
  files.set(join(dir, "info.txt"), "");
  const file = join(dir, "net10.0", "fixture.xml");
  files.set(file, "<doc/>");
  await expect(handler.generate({ ...options, xmlDocPath: file })).rejects.toThrow(/no modules/);
  files.set(
    file,
    `<doc><members>
 <member name="T:Tools.Box"><summary>Container</summary></member>
 <member name="M:Tools.Box.Put(System.Int32)"><summary>Put item</summary><param name="n">Count</param><returns>Size</returns></member>
 <member name="M:Tools.Box.Reset"><summary>Empty it</summary></member>
 <member name="P:Tools.Box.Length"><summary>Length</summary></member>
 <member name="F:Tools.Box.id"><summary>Id</summary></member>
 <member name="T:Tools.Other"> </member><member name="T:Widget"> </member>
 <member name="unknown">invalid</member><member name="M:Absent"> </member><member name="F:Absent"> </member>
 <member name="E:Tools.Box.Update"> </member><member name="empty"></member></members></doc>`,
  );
  const result = await handler.generate({ ...options, pagination: false });
  expect(result.pages.map((p) => p.path)).toContain("api/tools-box.mdx");
  expect(result.pages.map((p) => p.body).join(" ")).toContain("Put item");
});

it("uses the C++ configuration, filters non-compounds, and retains both free and class members", async () => {
  const handler = await load("cpp");
  const dir = join(root, "doxygen_xml");
  await expect(handler.generate({ ...options, inputDirs: ["src"] })).rejects.toThrow(/Doxygen|doxygen/);
  files.set(dir, "dir");
  for (const file of ["DoxygenLayout.xml", "index.xml", "other.txt", "invalid.xml"])
    files.set(join(dir, file), "other");
  files.set(join(dir, "bad.xml"), '<compounddef kind="class">no name</compounddef>');
  await expect(handler.generate(options)).rejects.toThrow(/no modules/);
  const detail =
    "<briefdescription><para>A counter</para></briefdescription><detaileddescription><para>Counts <b>events</b>.</para></detaileddescription>";
  const member = `<memberdef kind="function"><name>add</name><definition>int add</definition><argsstring>(int n)</argsstring><type>int</type>${detail}<param><declname>n</declname><type>int</type><defval>0</defval>${detail}</param><param> </param><param></param></memberdef>`;
  const fields = ["variable", "enumvalue", "signal", "slot", "ignored"]
    .map((kind) => `<memberdef kind="${kind}"><name>${kind}</name><initializer>42</initializer></memberdef>`)
    .join("");
  for (const kind of ["class", "struct", "interface", "union", "file"]) {
    const name = kind === "class" ? "Counter" : kind;
    files.set(
      join(dir, `${name}.xml`),
      `<compounddef kind="${kind}"><compoundname>${name}</compoundname>${detail}<sectiondef kind="public-func">${member}${fields}<memberdef kind="variable"><type>int</type></memberdef></sectiondef></compounddef>`,
    );
  }
  const result = await handler.generate({ ...options, doxyfilePath: join(root, "Doxyfile"), pagination: false });
  expect(result.pages[0]?.frontmatter.title).toBe("Counter");
  expect(result.pages.map((p) => p.body).join(" ")).toContain("add");
  expect(result.pages.map((p) => p.path)).toContain("api/counter-counter.mdx");
});

it("converts phpDocumentor classes, methods and top-level functions", async () => {
  const handler = await load("php");
  const dir = "/tmp/astro-polyglot-phpdoc";
  files.set(dir, "dir");
  files.set(join(dir, "ignore.txt"), "");
  const description = "<summary>Summary</summary><description>Details</description>";
  const callable = `<name>double</name>${description}<argument><name>value</name><type>int</type><default>1</default><description>Amount</description></argument><argument> </argument><return><type>int</type></return>`;
  const props =
    "<property><name>title</name><type>string</type><default>empty</default><summary>Label</summary></property><property> </property>";
  files.set(
    join(dir, "structure.xml"),
    `<file path="sample.php">
 <class><full_name>Counter</full_name>${description}<method>${callable}</method><method><name>reset</name></method><method> </method>${props}</class>
 <class><full_name>Empty</full_name></class><class> </class>
 <function>${callable}</function><function><name>noop</name></function><function> </function>
 </file>`,
  );
  const result = await handler.generate({ ...options, pagination: true });
  expect(result.pages.map((p) => p.body).join(" ")).toContain("double");
  expect(result.pages.map((p) => p.frontmatter.title)).toContain("Global.Counter");
});

it("selects a JSON-capable Javadoc and reads flat classes and packages", async () => {
  const handler = await load("java");
  const javadoc = vi.mocked(execFileSync);
  javadoc.mockReturnValue("old compiler");
  expect(await handler.validate?.(root)).toMatchObject({ valid: false });
  javadoc.mockImplementationOnce(missing);
  expect(await handler.validate?.(root)).toMatchObject({ valid: false });
  javadoc.mockReturnValue("options: -json");
  expect(await handler.validate?.(root)).toMatchObject({ valid: true });
  await expect(handler.generate({ output: "api" })).rejects.toThrow(/entryPoint/);
  await expect(handler.generate({ ...options, entryPoints: [] })).rejects.toThrow(/entryPoint/);
  await expect(handler.generate(options)).rejects.toThrow(/JSON output/);
  const dir = join(tmpdir(), "javadoc-json-fixture");
  files.set(join(dir, "bad.json"), "{");
  await expect(handler.generate(options)).rejects.toThrow(SyntaxError);
  files.delete(join(dir, "bad.json"));
  fixture(join(dir, "none.json"), {});
  await expect(handler.generate(options)).rejects.toThrow(/no modules/);
  const members = [
    {
      name: "read",
      comment: "Read data",
      params: [{ name: "n", type: "long", comment: "Count" }, { name: "other" }],
      modifiers: ["abstract", "public", "default"],
      return: { type: "String" },
    },
    { name: "reset", signature: "reset()" },
    { name: "value", return: { type: "int" } },
    { name: "size", comment: "Length" },
    { name: "id" },
    {},
  ];
  const box = { name: "Box", qualifiedName: "demo.Box", comment: "Container", members };
  fixture(join(dir, "actual.json"), {
    packages: [
      { name: "demo", comment: "Demo package", members: [box, {}, { qualifiedName: "demo.Empty" }] },
      { qualifiedName: "other" },
      {},
    ],
    classes: [{ name: "Single", members }, {}],
  });
  const result = await handler.generate({
    ...options,
    entryPoints: [source, "my.package"],
    classpath: "lib",
    pagination: true,
  });
  expect(result.pages.map((p) => p.path)).toEqual(expect.arrayContaining(["api/demo-box.mdx", "api/single.mdx"]));
  expect(result.pages.map((p) => p.body).join(" ")).toContain("Read data");
});

it("reads both Dokka CLI and Gradle outputs including nested declarations", async () => {
  const handler = await load("kotlin");
  run.mockImplementationOnce(missing);
  expect(await handler.validate?.(root)).toMatchObject({ valid: true });
  await expect(handler.generate(options)).rejects.toThrow(/source directories/);
  files.set(join(root, "src"), "dir");
  await expect(handler.generate(options)).rejects.toThrow(/output|Dokka/);
  const dir = join(root, "build", "dokka", "json");
  files.set(dir, "dir");
  files.set(join(dir, "invalid.json"), "{");
  await expect(handler.generate(options)).rejects.toThrow(SyntaxError);
  files.delete(join(dir, "invalid.json"));
  await expect(handler.generate(options)).rejects.toThrow(/no modules/);
  const fn = {
    name: "add",
    kind: "function",
    description: "Add a number",
    parameters: [{ name: "x", type: "Int", defaultValue: "2", description: "Amount" }, { name: "y" }],
    modifiers: ["public"],
    receiver: { type: "Counter" },
    returnType: "Int",
  };
  const property = { name: "value", kind: "property", returnType: "Int", description: "Value" };
  const field = { name: "label", kind: "field", parameters: [{ type: "String" }] };
  const children = [
    fn,
    { name: "clear", kind: "method" },
    property,
    field,
    { name: "other", kind: "field" },
    { name: "unknown" },
    {},
  ];
  const documentation = [
    { name: "Counter", kind: "class", description: "Counts", children },
    fn,
    property,
    field,
    { name: "reset", kind: "function" },
    { name: "outer", children: [fn] },
    ...["object", "interface", "enum"].map((kind) => ({ name: kind, kind })),
    {},
  ];
  fixture(join(dir, "main.json"), { module: "Demo", documentation });
  fixture(join(dir, "extras.json"), {});
  files.set(join(root, "build.gradle.kts"), "");
  for (const gradle of ["gradle", "./gradlew"]) {
    if (gradle === "./gradlew") files.set(join(root, "gradlew"), "");
    const result = await handler.generate({ ...options, pagination: true });
    expect(run.mock.calls.at(-1)?.[0]).toContain(gradle);
    expect(result.pages.map((p) => p.path)).toContain("api/demo-counter.mdx");
    expect(result.pages.map((p) => p.body).join(" ")).toContain("Add a number");
  }
});

it("groups Swift members under their symbol graph parents and discovers build outputs", async () => {
  const handler = await load("swift");
  run.mockImplementationOnce(missing);
  expect(await handler.validate?.(root)).toMatchObject({ valid: true });
  await expect(handler.generate(options)).rejects.toThrow(/output/);
  const tmp = join(root, ".build", "swift-doc-output");
  files.set(tmp, "dir");
  await expect(handler.generate(options)).rejects.toThrow(/no modules/);
  const dir = join(root, ".build", "symbolgraph");
  files.set(dir, "dir");
  for (const name of [".ignored", "node_modules", "nested"]) files.set(join(dir, name), "dir");
  const nested = join(dir, "nested");
  const sig = {
    parameters: [{ name: "n", externalName: "count", declarationMeta: { typeName: "Int" } }, { name: "value" }],
    returns: [{ name: "Int" }],
  };
  const symbol = (kind: string, name: string) => ({
    kind: { identifier: kind },
    names: { title: name },
    identifier: { precise: name },
  });
  const box = { ...symbol("struct", "Box"), docComment: { lines: [{ text: "A container." }] } };
  const add = { ...symbol("method", "add"), functionSignature: sig, docComment: { lines: [{ text: "Add a value." }] } };
  const fields = [
    "instanceProperty",
    "typeProperty",
    "instanceVariable",
    "method",
    "instanceMethod",
    "typeMethod",
    "constructor",
    "instanceSubscript",
    "other",
  ];
  const children = [
    add,
    { ...symbol("property", "total"), functionSignature: sig },
    ...fields.map((k) => symbol(k, k)),
    { identifier: { precise: "nameless" } },
  ];
  const relationships = [
    ...children.map((child) => ({ kind: "memberOf", source: child.identifier.precise, target: "Box" })),
    { kind: "other" },
    { kind: "memberOf" },
  ];
  const symbols = [
    box,
    ...children,
    { ...symbol("function", "double"), functionSignature: sig },
    { ...symbol("operator", "plus"), functionSignature: { parameters: [], returns: [] } },
    ...[
      "class",
      "protocol",
      "enum",
      "extension",
      "variable",
      "global",
      "typealias",
      "instanceMethod",
      "typeMethod",
      "ignored",
    ].map((kind) => symbol(kind, `top${kind}`)),
    {},
  ];
  fixture(join(nested, "api.symbolgraph.json"), { module: { name: "Demo" }, symbols, relationships });
  fixture(join(nested, "other.json"), {});
  fixture(join(nested, "small.json"), {
    module: { name: "Tiny" },
    symbols: [{ ...symbol("function", "start"), functionSignature: {}, docComment: { lines: [] } }],
  });
  files.set(join(nested, "invalid.json"), "{");
  for (const opts of [{}, { symbolGraphDir: nested, pagination: true }]) {
    const result = await handler.generate({ ...options, ...opts });
    expect(result.pages.map((p) => p.path)).toContain("api/demo-box.mdx");
    expect(result.pages.map((p) => p.body).join(" ")).toContain("Add a value.");
  }
});

it("preserves an existing SAS macro description when a tag has no text", async () => {
  const handler = await load("sas");
  run.mockReturnValue("%macro load() /* Initial description */\n* @macro load *;\n* @dataset input *;");
  const result = await handler.generate(options);
  expect(result.pages.map((page) => page.body).join(" ")).toContain("Initial description");
});

it("ignores empty phpDocumentor elements while retaining a named method", async () => {
  const handler = await load("php");
  const dir = "/tmp/astro-polyglot-phpdoc";
  files.set(dir, "dir");
  files.set(
    join(dir, "empty.xml"),
    '<file path="empty"></file><file path="sample"><class></class><class><full_name>Box</full_name><property></property><method></method><method><name>read</name><argument></argument><return></return></method></class><function></function><function><name>test</name><argument></argument><return></return></function></file>',
  );
  const result = await handler.generate(options);
  expect(result.pages.map((page) => page.body).join(" ")).toContain("read");
});

it("runs dartdoc from a package root and ignores libraries with no supported declarations", async () => {
  const handler = await load("dart");
  files.set(join(source, "pubspec.yaml"), "");
  fixture("/tmp/astro-polyglot-dartdoc.json", [
    { kind: "unhandled", name: "Other", qualifiedName: "empty.Other" },
    { kind: "variable", name: "title", qualifiedName: "demo.title" },
  ]);
  expect((await handler.generate(options)).pages.map((p) => p.path)).toEqual(["api/demo.mdx"]);
  expect(run.mock.calls.at(-1)?.[1]).toMatchObject({ cwd: source });
});

it("runs YARD in the parent directory for a single Ruby file", async () => {
  const handler = await load("ruby");
  const rb = join(root, "example.rb");
  files.set(rb, "");
  fixture("/tmp/astro-polyglot-yard/yard.json", [
    { kind: "method", name: "sample", path: "sample", params: [{ types: ["String"] }] },
  ]);
  expect((await handler.generate({ output: "api", entryPoints: [rb] })).pages[0]?.path).toBe("api/global.mdx");
  expect(run.mock.calls.at(-1)?.[1]).toMatchObject({ cwd: root });
});
