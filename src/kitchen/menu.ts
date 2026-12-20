import fs from "node:fs";
import path from "node:path";
import yaml from "js-yaml";
import { z } from "zod";
import { repoRoot } from "../root.js";

const stationSchema = z.object({
  id: z.enum(["konro", "fry", "wok", "cold", "pastry", "bar", "grill", "saute"]),
  name: z.string(),
  capacity: z.number().int().positive(),
  unit: z.string(),
  language: z.enum(["en", "es"]).default("en"),
});

const itemSchema = z.object({
  id: z.string(),
  name: z.string(),
  price: z.number().nonnegative(),
  bottle: z.number().nonnegative().optional(),
  station: stationSchema.shape.id,
  course: z.enum(["skewer", "small", "noodle", "rice", "dessert", "drink", "app", "main"]),
  cookSeconds: z.number().int().positive(),
  plateSeconds: z.number().int().nonnegative(),
  onHand: z.number().int().nonnegative(),
  allergens: z.array(z.string()).default([]),
  note: z.string().default(""),
  call: z.string().optional(),
});

const menuSchema = z.object({
  id: z.string(),
  name: z.string(),
  concept: z.string(),
  city: z.string(),
  region: z.string(),
  tagline: z.string(),
  service: z.object({
    open: z.string(),
    close: z.string(),
    goalSeconds: z.number().int().positive(),
    runnerSeconds: z.number().int().nonnegative(),
    allergyAckSeconds: z.number().int().nonnegative(),
    diningSeats: z.number().int().positive(),
    barSeats: z.number().int().positive(),
  }),
  voice: z.object({
    enabled: z.boolean(),
    provider: z.string(),
    gender: z.string(),
    name: z.string(),
  }),
  stations: z.array(stationSchema).min(1),
  items: z.array(itemSchema).min(1),
});

export type StationId = z.infer<typeof stationSchema>["id"];
export type CharcoalMenu = z.infer<typeof menuSchema>;
export type MenuItem = CharcoalMenu["items"][number];

export function loadCharcoalMenu(file = "restaurants/charcoal-bar.yaml"): CharcoalMenu {
  const resolved = path.resolve(repoRoot, file);
  const parsed = yaml.load(fs.readFileSync(resolved, "utf8"));
  const result = menuSchema.safeParse(parsed);
  if (!result.success) {
    const details = result.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; ");
    throw new Error(`Charcoal Bar menu is invalid: ${details}`);
  }
  return result.data;
}

export function itemById(menu: CharcoalMenu, id: string): MenuItem {
  const item = menu.items.find((entry) => entry.id === id);
  if (!item) throw new Error(`Unknown Charcoal Bar item ${id}`);
  return item;
}
