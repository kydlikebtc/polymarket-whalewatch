import { afterEach, beforeEach, expect, test } from "vitest";
import { openDb, type DB } from "./db";
import { isFirstDay } from "./firstDay";
import { FIRST_HOUR_KEY } from "./seriesRollup";

const NOW = 1_798_100_000;
let db: DB;
beforeEach(() => {
  db = openDb(":memory:");
});
afterEach(() => db.close());

const setFirst = (value: string) =>
  db
    .prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)")
    .run(FIRST_HOUR_KEY, value);

test("a database that has never rolled an hour is on its first day", () => {
  expect(isFirstDay(db, NOW)).toBe(true);
});

test("the notice goes away once a full day has been recorded", () => {
  setFirst(String(NOW - 86_399));
  expect(isFirstDay(db, NOW)).toBe(true);
  setFirst(String(NOW - 86_400));
  expect(isFirstDay(db, NOW)).toBe(false);
});

test("an unreadable value counts as not recorded yet", () => {
  setFirst("");
  expect(isFirstDay(db, NOW)).toBe(true);
});
