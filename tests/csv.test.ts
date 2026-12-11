import test from "node:test";
import assert from "node:assert/strict";
import { csvCell } from "../src/client/csv";

test("CSV escapes formulas, separators, newlines and quotes", () => {
  assert.equal(csvCell('Имя; "Клуб"'), '"Имя; ""Клуб"""');
  assert.equal(csvCell("  =1+1"), '"\'  =1+1"');
  assert.equal(csvCell("\t@nickname"), '"\'\t@nickname"');
  assert.equal(csvCell("строка 1\nстрока 2"), '"строка 1\nстрока 2"');
  assert.equal(csvCell(-12), '"-12"');
});
