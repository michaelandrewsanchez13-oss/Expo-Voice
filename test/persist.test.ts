import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadEnv } from "../src/env.js";
import { Store } from "../src/store.js";
import { CallRecorder } from "../src/review/store.js";
import { dataFile, readJson, writeJsonAtomic } from "../src/storage/persist.js";
import type { Reservation } from "../src/types.js";

const dirs: string[] = [];
function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "expo-persist-"));
  dirs.push(dir);
  return path.join(dir, "nested"); // does not exist yet: DATA_DIR must be created
}
afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

const reservation: Reservation = {
  id: "res_1",
  code: "CB-TEST",
  restaurantId: "charcoal-bar",
  date: "2026-12-24",
  time: "19:00",
  partySize: 2,
  name: "Test Guest",
  phone: "+15555550100",
  notes: "",
  callSid: "seed",
  createdAt: "2026-12-23T20:00:00.000Z",
  status: "confirmed",
};

describe("persistent DATA_DIR storage", () => {
  it("is a no-op when DATA_DIR is unset", () => {
    expect(dataFile("store", {})).toBeNull();
    expect(writeJsonAtomic(null, { a: 1 })).toBe(false);
    expect(readJson(null)).toBeNull();
  });

  it("points the store at DATA_DIR/store.json unless STORE_PATH is set", () => {
    expect(loadEnv({ DATA_DIR: "/var/data" }).storePath).toBe("/var/data/store.json");
    expect(loadEnv({}).storePath.endsWith(path.join("data", "store.json"))).toBe(true);
  });

  it("writes atomically and creates DATA_DIR", () => {
    const dir = tempDir();
    const file = dataFile("sample", { DATA_DIR: dir })!;
    expect(writeJsonAtomic(file, { ok: true })).toBe(true);
    expect(readJson(file)).toEqual({ ok: true });
    expect(fs.readdirSync(dir).filter((name) => name.endsWith(".tmp"))).toEqual([]);
  });

  it("keeps reservations and orders across a full reload", () => {
    const file = dataFile("store", { DATA_DIR: tempDir() })!;
    const first = new Store(file);
    first.addReservation(reservation);
    first.updateReservation("res_1", { date: "2026-12-25", updatedAt: "2026-12-23T21:00:00.000Z" });
    first.addOrder({
      id: "ord_1",
      code: "CB-0001",
      restaurantId: "charcoal-bar",
      callSid: "seed",
      service: "takeout",
      lines: [],
      subtotalCents: 1000,
      taxCents: 0,
      totalCents: 1000,
      createdAt: "2026-12-23T20:00:00.000Z",
      smsSid: null,
      webhook: "skipped",
    });
    const reloaded = new Store(file);
    expect(reloaded.getReservation("res_1")).toMatchObject({ date: "2026-12-25", status: "confirmed" });
    expect(reloaded.getOrder("ord_1")?.code).toBe("CB-0001");

    reloaded.updateReservation("res_1", { status: "canceled" });
    expect(new Store(file).getReservation("res_1")?.status).toBe("canceled");
  });

  it("keeps the last recorded calls across a reload", () => {
    const file = dataFile("review-calls", { DATA_DIR: tempDir() })!;
    const recorder = new CallRecorder(50, () => new Date("2026-12-23T20:00:00.000Z"), file);
    recorder.start("CA123456");
    recorder.turn("CA123456", { turn: 1, heard: "What time do you open?", replied: "We open at 5 PM.", ms: 700, tools: [] });
    recorder.end("CA123456");

    const reloaded = new CallRecorder(50, () => new Date(), file);
    const calls = reloaded.recent();
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ callTag: "CA123456", endedAt: "2026-12-23T20:00:00.000Z" });
    expect(calls[0].turns[0].heard).toBe("What time do you open?");
  });
});
