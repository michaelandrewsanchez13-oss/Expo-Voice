export const EAR_ROLES = ["konro", "fry", "wok", "cold", "pastry", "bar", "grill", "saute", "pass", "sous", "exec"] as const;

export type EarRole = (typeof EAR_ROLES)[number];

export const COOK_ROLES = ["konro", "fry", "wok", "cold", "pastry", "bar", "grill", "saute"] as const;

export type CookRole = (typeof COOK_ROLES)[number];

export function isEarRole(value: string): value is EarRole {
  return (EAR_ROLES as readonly string[]).includes(value);
}

export function isCookRole(value: string): value is CookRole {
  return (COOK_ROLES as readonly string[]).includes(value);
}

export function audience(target: EarRole[] | "all"): EarRole[] {
  return target === "all" ? [...EAR_ROLES] : [...target];
}
