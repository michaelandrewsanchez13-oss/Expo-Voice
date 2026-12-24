import type { EarLine } from "../earpiece/hub.js";
import type { EarRole } from "../earpiece/roles.js";
import type { CanonicalOrder } from "../pos/order.js";
import type { ServiceDesk } from "../pass/service.js";
import { dataFile, readJson, writeJsonAtomic } from "../storage/persist.js";

/**
 * Saves the simulated dinner service (pass tickets, kitchen board, holds, earpiece logs)
 * to DATA_DIR/demo-state.json so it survives restarts, and saves the cleared state on Reset Demo.
 * No-op when DATA_DIR is unset.
 */

type TicketRecord = { id: string; number: number; table: string; source: CanonicalOrder["source"]; openedAt: number; plateIds: string[]; pickup: string | null };

export type DemoState = {
  version: 1;
  savedAt: string;
  resetAt: string | null;
  kitchen: Record<string, unknown>;
  pass: { tickets: TicketRecord[]; heard: string[]; seq: number };
  logs: Partial<Record<EarRole, EarLine[]>>;
};

export function demoStateFile(): string | null {
  return dataFile("demo-state");
}

export function saveDemoState(desk: ServiceDesk, options: { reset?: boolean } = {}, file = demoStateFile()): boolean {
  if (!file) return false;
  const previous = options.reset ? null : readJson<DemoState>(file);
  const state: DemoState = {
    version: 1,
    savedAt: new Date().toISOString(),
    resetAt: options.reset ? new Date().toISOString() : previous?.resetAt ?? null,
    kitchen: desk.kitchen.exportState(),
    pass: desk.pass.exportTickets(),
    logs: structuredClone(desk.earpiece.logs),
  };
  return writeJsonAtomic(file, state);
}

export function loadDemoState(desk: ServiceDesk, file = demoStateFile()): boolean {
  if (!file) return false;
  const saved = readJson<DemoState>(file);
  if (!saved || saved.version !== 1 || !saved.kitchen || !saved.pass) return false;
  try {
    desk.kitchen.restoreState(saved.kitchen);
    desk.pass.restoreTickets(saved.pass.tickets ?? [], saved.pass.heard ?? [], saved.pass.seq ?? 140);
    desk.earpiece.restoreLogs(saved.logs);
    return true;
  } catch (error) {
    console.error("Could not restore demo state", error instanceof Error ? error.message : error);
    return false;
  }
}

/** Save at most once every few seconds, and only when something changed. */
export function startDemoPersistence(desk: ServiceDesk, intervalMs = 3000): void {
  const file = demoStateFile();
  if (!file) return;
  if (loadDemoState(desk, file)) console.log(`Demo state restored from ${file}`);
  let last = JSON.stringify({ k: desk.kitchen.exportState(), p: desk.pass.exportTickets(), l: desk.earpiece.logs });
  const timer = setInterval(() => {
    const current = JSON.stringify({ k: desk.kitchen.exportState(), p: desk.pass.exportTickets(), l: desk.earpiece.logs });
    if (current === last) return;
    last = current;
    saveDemoState(desk, {}, file);
  }, intervalMs);
  timer.unref?.();
}
