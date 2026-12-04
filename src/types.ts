export type Outcome =
  | "in_progress"
  | "info"
  | "hangup"
  | "message"
  | "transfer"
  | "reservation"
  | "catering_lead";

export type TranscriptTurn = {
  role: "user" | "assistant";
  text: string;
  at: string;
};

export type Reservation = {
  id: string;
  code: string;
  restaurantId: string;
  date: string;
  time: string;
  partySize: number;
  name: string;
  phone: string;
  notes: string;
  callSid: string;
  createdAt: string;
  status: "confirmed";
};

export type LeadTemperature = "hot" | "warm" | "cold";

export type LeadStatus = "pending_owner_approval" | "approved_sent" | "declined";

export type Lead = {
  id: string;
  restaurantId: string;
  status: LeadStatus;
  createdAt: string;
  callSid: string;
  contactName: string;
  contactPhone: string;
  eventDate: string;
  guestCount: number;
  location: string;
  occasion: string;
  budgetPerPerson: number;
  dietaryNeeds: string;
  readyToBook: boolean;
  inServiceArea: boolean;
  score: number;
  temperature: LeadTemperature;
  scoreReasons: string[];
  quoteOutline: string;
  followUpText: string;
  approvedAt: string | null;
  declinedAt: string | null;
  sentAt: string | null;
  smsSid: string | null;
};

export type GuestMessage = {
  id: string;
  callSid: string;
  callerName: string;
  callbackNumber: string;
  body: string;
  createdAt: string;
};

export type CallLog = {
  id: string;
  callSid: string;
  restaurantId: string;
  from: string;
  to: string;
  startedAt: string;
  endedAt: string | null;
  transcript: TranscriptTurn[];
  summary: string;
  outcome: Outcome;
  reservationId: string | null;
  leadId: string | null;
  messageId: string | null;
  allergyNotes: string[];
  source: "phone" | "simulator";
};

export type Handoff = {
  reasonCode: "live-agent-handoff" | "goodbye";
  reason: string;
  transferNumber?: string;
};

export type StoreData = {
  reservations: Reservation[];
  leads: Lead[];
  messages: GuestMessage[];
  calls: CallLog[];
};

export const EMPTY_STORE: StoreData = {
  reservations: [],
  leads: [],
  messages: [],
  calls: [],
};
