import { isNo, isYes } from "../agent/extract.js";
import type { Restaurant } from "../restaurant.js";
import { catalogFrom, cloneLines, hasSide, readback, upsellLine, type Catalog, type Line, type ServiceMode } from "./model.js";
import { applyUtterance, isDone, utteranceHasItem } from "./parse.js";

type Phase = "building" | "table" | "upsell" | "confirm" | "done";

export type OrderHost = {
  restaurant: Restaurant;
  callTool: (name: string, args: Record<string, unknown>) => Promise<Record<string, unknown>>;
};

export class OrderTaker {
  private lines: Line[] = [];
  private service: ServiceMode = "takeout";
  private phase: Phase = "building";
  private upsold = false;
  private table = "";
  private allergy = "";
  private pickup = "";
  private readonly catalog: Catalog;

  constructor(private readonly host: OrderHost) {
    const catalog = catalogFrom(host.restaurant);
    if (!catalog) throw new Error("Order taking is not enabled for this restaurant");
    this.catalog = catalog;
  }

  async handle(text: string): Promise<string> {
    if (this.phase === "done") {
      this.lines = [];
      this.service = "takeout";
      this.phase = "building";
      this.upsold = false;
      this.table = "";
      this.allergy = "";
      this.pickup = "";
    }
    if (this.phase === "table") return this.answerTable(text);
    if (this.phase === "upsell") return this.answerUpsell(text);
    if (this.phase === "confirm") return this.answerConfirm(text);
    return this.build(text);
  }

  private answerTable(text: string): string {
    const table = text.match(/\b(\d{1,3}|[a-z]\d+)\b/i);
    if (!table) return "Which table number?";
    this.table = table[1];
    return this.finish();
  }

  private answerUpsell(text: string): string {
    this.upsold = true;
    if (!isNo(text)) this.lines.push(upsellLine(this.catalog));
    this.phase = "confirm";
    return readback(this.lines, this.catalog, this.service);
  }

  private async answerConfirm(text: string): Promise<string> {
    if (isYes(text) && !utteranceHasItem(text, this.catalog)) return this.submit();
    const changed = applyUtterance(cloneLines(this.lines), text, this.catalog);
    const same = signature(changed.lines) === signature(this.lines) && changed.service == null;
    if (!same && !isDone(text)) {
      this.lines = changed.lines;
      if (changed.service) this.service = changed.service;
      this.phase = "building";
      return "Anything else?";
    }
    if (isNo(text)) {
      this.phase = "building";
      return "What should I change?";
    }
    if (isYes(text)) return this.submit();
    return readback(this.lines, this.catalog, this.service);
  }

  private build(text: string): string {
    this.note(text);
    const before = signature(this.lines);
    const next = applyUtterance(cloneLines(this.lines), text, this.catalog);
    this.lines = next.lines;
    if (next.service) this.service = next.service;
    if (isDone(text)) return this.finish();
    if (signature(this.lines) !== before) return "Anything else?";
    return this.lines.length ? "Anything else?" : this.catalog.dining ? "What should I send to the kitchen?" : "Tell me the burgers, fries, shakes, or sodas.";
  }

  private finish(): string {
    if (!this.lines.length) return "What would you like?";
    if (this.catalog.dining && !this.table) {
      this.phase = "table";
      return "Which table is this for?";
    }
    if (!this.upsold && !hasSide(this.lines, this.catalog)) {
      this.phase = "upsell";
      return this.catalog.upsellPrompt;
    }
    this.phase = "confirm";
    return readback(this.lines, this.catalog, this.service);
  }

  private async submit(): Promise<string> {
    if (this.allergy) {
      await this.host.callTool("flag_for_chef", { note: `${this.allergy} allergy on table ${this.table || "the phone order"}` });
    }
    const result = await this.host.callTool("submit_order", {
      service: this.service,
      callerConfirmed: true,
      ...(this.table ? { table: this.table } : {}),
      ...(this.allergy ? { allergy: this.allergy } : {}),
      ...(this.pickup ? { pickup: this.pickup } : {}),
      lines: this.lines.map((line) => ({
        itemId: line.itemId,
        quantity: line.quantity,
        size: line.size,
        modifiers: Object.entries(line.modifiers)
          .filter(([, count]) => count > 0)
          .map(([id, count]) => ({ id, count })),
      })),
    });
    if (result.ok !== true) return String(result.message ?? "I couldn't send that to the kitchen.");
    this.phase = "done";
    if (this.service === "takeout") return `Ticket ${String(result.code)} is on the line${this.pickup ? ` for pickup at ${this.pickup}` : ""}.`;
    if (this.catalog.dining) return `Ticket ${String(result.code)} is on the pass${this.table ? ` for table ${this.table}` : ""}.`;
    const where = this.service === "drive-thru" ? "at the window" : "at the counter";
    return `Ticket ${String(result.code)}. We'll call it ${where}.`;
  }

  private note(text: string): void {
    const table = text.match(/\btable\s+([a-z]?\d+)\b/i);
    if (table?.[1]) this.table = table[1];
    const allergy = text.match(/\b(sesame|fish|gluten|shellfish|dairy)\b/i);
    if (allergy?.[1] && /\ballerg/i.test(text)) this.allergy = allergy[1].toLowerCase();
    const pickup = text.match(/\b(?:pickup|for|at)\s+(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)/i);
    if (pickup?.[1] && /\b(takeout|pickup)\b/i.test(text)) this.pickup = prettyPickup(pickup[1]);
  }
}

function signature(lines: Line[]): string {
  return lines.map((line) => `${line.itemId}:${line.quantity}:${line.size ?? ""}:${JSON.stringify(line.modifiers)}`).join(";");
}

function prettyPickup(value: string): string {
  const trimmed = value.trim();
  if (/[ap]m/i.test(trimmed)) return trimmed.toUpperCase().replace(" ", " ");
  const hour = Number(trimmed.split(":")[0]);
  return hour >= 1 && hour <= 10 ? `${trimmed} PM` : trimmed;
}
