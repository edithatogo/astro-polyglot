import { describe } from "vitest";
import { describeConformance } from "../helpers/conformance";

// NOTE (vitest 5): vitest 5 collects test files by statically parsing
// their AST and only recognises literal describe/suite/it/test calls.
// Suites registered only via the describeConformance() helper are
// invisible to that collection ("No test suite found"), even though
// the tests run fine. The literal describe() wrapper below makes
// the file visible to the typecheck pool's AST collector.
describe("conformance", () => {
  describeConformance("python", "Google-style", ["tests/fixtures/python/google_style.py"]);

  describeConformance("python", "NumPy-style", ["tests/fixtures/python/numpy_style.py"]);

  describeConformance("python", "Sphinx reST", ["tests/fixtures/python/sphinx_style.py"]);
});
