import { isNo, isYes } from "../agent/extract.js";
import type { Restaurant } from "../restaurant.js";
import { catalogFrom, cloneLines, hasSide, readback, upsellLine, type Catalog, type Line, type ServiceMode } from "./model.js";
import { applyUtterance, isDone, utteranceHasItem } from "./parse.js";

type Phase = "building" | "upsell" | "confirm" | "done";

export type OrderHost = {
  restaurant: Restaurant;
  callTool: (name: string, args: Record<string, unknown>) => Promise<Record<string, unknown>>;
};

export class OrderTaker {
  private lines: Line[] = [];
  private service: ServiceMode = "takeout";
  private phase: Phase = "building";
  private upsold = false;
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
    }
    if (this.phase === "upsell") return this.answerUpsell(text);
    if (this.phase === "confirm") return this.answerConfirm(text);
    return this.build(text);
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
    const before = signature(this.lines);
    const next = applyUtterance(cloneLines(this.lines), text, this.catalog);
    this.lines = next.lines;
    if (next.service) this.service = next.service;
    if (isDone(text)) return this.finish();
    if (signature(this.lines) !== before) return "Anything else?";
    return this.lines.length ? "Anything else?" : "Tell me the burgers, fries, shakes, or sodas.";
  }

  private finish(): string {
    if (!this.lines.length) return "What would you like?";
    if (!this.upsold && !hasSide(this.lines, this.catalog)) {
      this.phase = "upsell";
      return this.catalog.upsellPrompt;
    }
    this.phase = "confirm";
    return readback(this.lines, this.catalog, this.service);
  }

  private async submit(): Promise<string> {
    const result = await this.host.callTool("submit_order", {
      service: this.service,
      callerConfirmed: true,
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
    const where = this.service === "drive-thru" ? "at the window" : "at the counter";
    return `Ticket ${String(result.code)}. We'll call it ${where}.`;
  }
}

function signature(lines: Line[]): string {
  return lines.map((line) => `${line.itemId}:${line.quantity}:${line.size ?? ""}:${JSON.stringify(line.modifiers)}`).join(";");
}
