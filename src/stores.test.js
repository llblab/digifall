import assert from "node:assert/strict";
import test from "node:test";

import { createInitialRecords, INITIAL_VALUES } from "./constants.js";
import { recordsStore } from "./stores.js";

test("personal-record resets return independent maps and entries", () => {
  const first = createInitialRecords();
  const second = createInitialRecords();
  assert.deepEqual(first, INITIAL_VALUES.records);
  assert.deepEqual(second, INITIAL_VALUES.records);
  assert.notEqual(first, second);
  for (const type of Object.keys(first))
    assert.notEqual(first[type], second[type]);
});

test("personal-record updates cannot mutate replay initialization defaults", (t) => {
  const before = recordsStore.get();
  const defaults = structuredClone(INITIAL_VALUES.records);
  const saved = structuredClone(before);
  t.after(() => recordsStore.set(saved));
  assert.notEqual(before, INITIAL_VALUES.records);
  for (const type of Object.keys(defaults)) {
    assert.notEqual(before[type], INITIAL_VALUES.records[type]);
  }
  recordsStore.update((records) => {
    records.highCombo = { ...records.highCombo, value: 1 };
    return records;
  });
  assert.deepEqual(INITIAL_VALUES.records, defaults);
});
