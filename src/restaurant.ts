import fs from "node:fs";
import path from "node:path";
import yaml from "js-yaml";
import { z } from "zod";
import { repoRoot } from "./root.js";

const windowSchema = z.object({
  service: z.enum(["brunch", "lunch", "dinner"]),
  open: z.string().regex(/^\d{2}:\d{2}$/),
  close: z.string().regex(/^\d{2}:\d{2}$/),
});

const restaurantSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  hostName: z.string().min(1),
  cuisine: z.string().min(1),
  tagline: z.string().min(1),
  address: z.string().min(1),
  city: z.string().min(1),
  region: z.string().min(1),
  postalCode: z.string().min(1),
  timezone: z.string().min(1),
  spokenAddress: z.string().min(1),
  parking: z.string().min(1),
  greeting: z.string().min(1),
  allergenPolicy: z.string().min(1),
  policies: z.object({
    holdMinutes: z.number().int().positive(),
    maxPartyOnPhone: z.number().int().positive(),
    lastSeatingMinutesBeforeClose: z.number().int().nonnegative(),
    cancellation: z.string(),
    dress: z.string(),
    kids: z.string(),
    largeParty: z.string(),
  }),
  hours: z.object({
    monday: z.array(windowSchema),
    tuesday: z.array(windowSchema),
    wednesday: z.array(windowSchema),
    thursday: z.array(windowSchema),
    friday: z.array(windowSchema),
    saturday: z.array(windowSchema),
    sunday: z.array(windowSchema),
  }),
  capacity: z.object({
    seatsPerSlot: z.number().int().positive(),
  }),
  serviceArea: z.array(z.string().min(1)).min(1),
  scoring: z.object({
    hotBudgetPerPerson: z.number().positive(),
    warmBudgetPerPerson: z.number().positive(),
    hotScore: z.number(),
    warmScore: z.number(),
    largeGuestCount: z.number().int().positive(),
    midGuestCount: z.number().int().positive(),
    soonDays: z.number().int().positive(),
    highValueOccasions: z.array(z.string()),
  }),
  voice: z.object({
    language: z.string(),
    ttsProvider: z.string(),
    voice: z.string(),
    transcriptionProvider: z.string(),
    speechModel: z.string(),
    interruptible: z.string(),
  }),
  menu: z
    .array(
      z.object({
        id: z.string(),
        name: z.string(),
        description: z.string(),
        price: z.number().nonnegative(),
        course: z.enum(["starter", "main", "dessert", "burger", "side", "drink", "shake", "kids", "plate"]),
        tags: z.array(z.string()),
        allergens: z.array(z.string()),
        order: z
          .object({
            category: z.enum(["burger", "side", "drink", "shake", "kids", "plate"]),
            phrases: z.array(z.string().min(1)).min(1),
            sizes: z.record(z.string(), z.number()).optional(),
            patties: z.number().int().nonnegative().optional(),
            cheese: z.number().int().nonnegative().optional(),
            side: z.boolean().optional(),
          })
          .optional(),
      }),
    )
    .min(1),
  ordering: z
    .object({
      enabled: z.boolean(),
      mode: z.enum(["counter", "dining"]).default("counter"),
      taxRate: z.number().min(0).default(0),
      upsellItemId: z.string().min(1),
      upsellPrompt: z.string().min(1).default("Want fries with that?"),
      modifiers: z.array(
        z.object({
          id: z.string().min(1),
          name: z.string().min(1),
          price: z.number().nonnegative(),
          phrases: z.array(z.string().min(1)).min(1),
          categories: z.array(z.string().min(1)).min(1),
        }),
      ),
    })
    .optional(),
});

export type Restaurant = z.infer<typeof restaurantSchema>;
export type MenuItem = Restaurant["menu"][number];
export type ServiceWindow = z.infer<typeof windowSchema>;

export function loadRestaurant(file = process.env.RESTAURANT_CONFIG): Restaurant {
  const resolved = path.resolve(repoRoot, file || "restaurants/mesa-verde.yaml");
  const raw = fs.readFileSync(resolved, "utf8");
  const parsed = yaml.load(raw);
  const result = restaurantSchema.safeParse(parsed);
  if (!result.success) {
    const details = result.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; ");
    throw new Error(`Restaurant config ${resolved} is invalid: ${details}`);
  }
  return result.data;
}

export function serviceAreaMatch(location: string, restaurant: Restaurant): string | null {
  const haystack = location.toLowerCase();
  const cities = restaurant.serviceArea.slice().sort((a, b) => b.length - a.length);
  return cities.find((city) => haystack.includes(city.toLowerCase())) ?? null;
}
