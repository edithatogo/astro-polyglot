import { describe } from "vitest";
import { describeConformance } from "../helpers/conformance";

// NOTE (vitest 5): vitest 5 collects test files by statically parsing
// their AST and only recognises literal describe/suite/it/test calls.
// Suites registered only via the describeConformance() helper are
// invisible to that collection ("No test suite found"), even though
// the tests run fine. The literal describe() wrapper below makes
// the file visible to the typecheck pool's AST collector.
describe("conformance", () => {
  describeConformance("cpp", "Doxygen Javadoc-style", ["tests/fixtures/cpp/doxygen_javadoc.h"]);

  describeConformance("cpp", "Doxygen QT-style", ["tests/fixtures/cpp/doxygen_qt.h"]);
});
