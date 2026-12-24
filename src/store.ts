import fs from "node:fs";
import path from "node:path";
import { EMPTY_STORE, type CallLog, type GuestMessage, type KitchenTicket, type Lead, type Reservation, type StoreData } from "./types.js";

export class Store {
  private data: StoreData;
  private mtime = 0;

  constructor(private readonly file?: string, initial?: StoreData) {
    if (initial) {
      this.data = structuredClone(initial);
      return;
    }
    this.data = structuredClone(EMPTY_STORE);
    if (file) this.reload();
  }

  static memory(initial?: StoreData): Store {
    return new Store(undefined, initial ?? EMPTY_STORE);
  }

  private reload(): void {
    if (!this.file || !fs.existsSync(this.file)) return;
    const stat = fs.statSync(this.file);
    if (stat.mtimeMs === this.mtime) return;
    const parsed = JSON.parse(fs.readFileSync(this.file, "utf8")) as StoreData;
    this.data = {
      reservations: parsed.reservations ?? [],
      leads: parsed.leads ?? [],
      messages: parsed.messages ?? [],
      orders: parsed.orders ?? [],
      calls: parsed.calls ?? [],
    };
    this.mtime = stat.mtimeMs;
  }

  private persist(): void {
    if (!this.file) return;
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2));
    fs.renameSync(tmp, this.file);
    this.mtime = fs.statSync(this.file).mtimeMs;
  }

  snapshot(): StoreData {
    this.reload();
    return structuredClone(this.data);
  }

  get reservations(): Reservation[] {
    this.reload();
    return this.data.reservations;
  }

  get leads(): Lead[] {
    this.reload();
    return this.data.leads;
  }

  get messages(): GuestMessage[] {
    this.reload();
    return this.data.messages;
  }

  get calls(): CallLog[] {
    this.reload();
    return this.data.calls;
  }

  get orders(): KitchenTicket[] {
    this.reload();
    return this.data.orders;
  }

  addReservation(reservation: Reservation): Reservation {
    this.reload();
    this.data.reservations.push(reservation);
    this.persist();
    return reservation;
  }

  seatsUsed(date: string, time: string, excludeId?: string): number {
    this.reload();
    return this.data.reservations
      .filter(
        (reservation) =>
          reservation.date === date && reservation.time === time && reservation.status === "confirmed" && reservation.id !== excludeId,
      )
      .reduce((sum, reservation) => sum + reservation.partySize, 0);
  }

  updateReservation(id: string, patch: Partial<Reservation>): Reservation | undefined {
    this.reload();
    const reservation = this.data.reservations.find((item) => item.id === id);
    if (!reservation) return undefined;
    Object.assign(reservation, patch);
    this.persist();
    return reservation;
  }

  /** Active (non-canceled) reservations matching name (case-insensitive substring), phone (normalized digits), and/or date. */
  findReservations(query: { name?: string; phone?: string; date?: string }): Reservation[] {
    this.reload();
    const name = query.name?.trim().toLowerCase();
    const phoneDigits = (query.phone ?? "").replace(/\D/g, "");
    return this.data.reservations.filter((reservation) => {
      if (reservation.status !== "confirmed") return false;
      if (query.date && reservation.date !== query.date) return false;
      if (name && !reservation.name.toLowerCase().includes(name)) return false;
      if (phoneDigits) {
        const stored = reservation.phone.replace(/\D/g, "");
        const wanted = phoneDigits.length === 11 && phoneDigits.startsWith("1") ? phoneDigits.slice(1) : phoneDigits;
        const have = stored.length === 11 && stored.startsWith("1") ? stored.slice(1) : stored;
        if (!have.includes(wanted)) return false;
      }
      return true;
    });
  }

  addLead(lead: Lead): Lead {
    this.reload();
    this.data.leads.push(lead);
    this.persist();
    return lead;
  }

  getLead(id: string): Lead | undefined {
    this.reload();
    return this.data.leads.find((lead) => lead.id === id);
  }

  updateLead(id: string, patch: Partial<Lead>): Lead | undefined {
    this.reload();
    const lead = this.data.leads.find((item) => item.id === id);
    if (!lead) return undefined;
    Object.assign(lead, patch);
    this.persist();
    return lead;
  }

  addMessage(message: GuestMessage): GuestMessage {
    this.reload();
    this.data.messages.push(message);
    this.persist();
    return message;
  }

  addOrder(order: KitchenTicket): KitchenTicket {
    this.reload();
    this.data.orders.push(order);
    this.persist();
    return order;
  }

  getOrder(id: string): KitchenTicket | undefined {
    this.reload();
    return this.data.orders.find((order) => order.id === id);
  }

  getReservation(id: string): Reservation | undefined {
    this.reload();
    return this.data.reservations.find((reservation) => reservation.id === id);
  }

  upsertCall(call: CallLog): CallLog {
    this.reload();
    const index = this.data.calls.findIndex((item) => item.id === call.id);
    if (index >= 0) this.data.calls[index] = call;
    else this.data.calls.push(call);
    this.persist();
    return call;
  }

  getCallBySid(callSid: string): CallLog | undefined {
    this.reload();
    return this.data.calls.find((call) => call.callSid === callSid);
  }
}
