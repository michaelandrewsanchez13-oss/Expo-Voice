const COUNTS: Record<string, string> = {
  one: "un",
  two: "dos",
  three: "tres",
  four: "cuatro",
  five: "cinco",
  six: "seis",
  seven: "siete",
  eight: "ocho",
};

const ALLERGENS: Record<string, string> = {
  sesame: "sésamo",
  fish: "pescado",
  gluten: "gluten",
  shellfish: "marisco",
  dairy: "lácteo",
};

const STATIONS: Record<string, string> = {
  konro: "konro",
  grill: "parrilla",
  saute: "salteado",
  fry: "freidora",
  wok: "wok",
  cold: "frío",
  pastry: "pastelería",
  bar: "barra",
};

/** Ticket callouts only. Dish names and mods stay as written. */
export function toSpanishKitchen(text: string): string {
  const hold = text.match(/^Hold table ([^,]+), still on apps\.?$/i);
  if (hold) return `Espera mesa ${hold[1]}, siguen en las entradas.`;
  const firePickup = text.match(/^Fire table pickup: (.+)\.$/);
  if (firePickup) return `Fuego para llevar: ${counts(firePickup[1])}.`;
  const fire = text.match(/^Fire table ([^:]+): (.+)\.$/);
  if (fire) return `Fuego mesa ${fire[1]}: ${counts(fire[2])}.`;
  const pickup = text.match(/^Pickup table ([^:]+): (.+)\.$/);
  if (pickup) return `Recoge mesa ${pickup[1]}: ${pickup[2]}.`;
  const allergyPickup = text.match(/^ALLERGY table pickup, ([^,]+), ([^.]+)\. (.+), answer back\.$/);
  if (allergyPickup) return `ALERGIA para llevar, ${allergen(allergyPickup[1])}, ${allergyPickup[2]}. ${station(allergyPickup[3])}, contesta.`;
  const allergy = text.match(/^ALLERGY table ([^,]+), ([^,]+), ([^.]+)\. (.+), answer back\.$/);
  if (allergy) return `ALERGIA mesa ${allergy[1]}, ${allergen(allergy[2])}, ${allergy[3]}. ${station(allergy[4])}, contesta.`;
  const again = text.match(/^Again\. ALLERGY table ([^.]+)\. Answer back\.$/);
  if (again) return `Otra vez. ALERGIA mesa ${again[1]}. Contesta.`;
  const risk = text.match(/^Table ([^ ]+) (.+) at (\d+) minutes, (\d+) left\.$/);
  if (risk) return `Mesa ${risk[1]} ${risk[2]} a los ${risk[3]} minutos, quedan ${risk[4]}.`;
  const eightySix = text.match(/^86 (.+)\. Do not fire another\.$/);
  if (eightySix) return `86 ${eightySix[1]}. No tires otra.`;
  const eightySixTable = text.match(/^86 (.+)\. Table ([^,]+), tell the server\.$/);
  if (eightySixTable) return `86 ${eightySixTable[1]}. Mesa ${eightySixTable[2]}, avisa al mesero.`;
  const refire = text.match(/^Refire table ([^ ]+) ([^,]+), ([^.]+)\.$/);
  if (refire) return `Repite mesa ${refire[1]} ${refire[2]}, ${station(refire[3])}.`;
  const vip = text.match(/^(VIP|Birthday) table (.+)\.$/);
  if (vip) return `${vip[1] === "Birthday" ? "Cumpleaños" : "VIP"} mesa ${vip[2]}.`;
  const big = text.match(/^Big party seated, table ([^,]+), (\d+) guests\.$/);
  if (big) return `Entró una mesa grande, mesa ${big[1]}, ${big[2]} personas.`;
  const sous = text.match(/^Sous, ([^ ]+) has not answered the allergy on table (.+)\.$/);
  if (sous) return `Sous, ${sous[1]} no contestó la alergia de la mesa ${sous[2]}.`;
  return text;
}

function counts(clause: string): string {
  return clause.replace(/\b(one|two|three|four|five|six|seven|eight)\b/g, (word) => COUNTS[word] ?? word);
}

function allergen(name: string): string {
  return ALLERGENS[name.trim().toLowerCase()] ?? name.trim();
}

function station(name: string): string {
  return STATIONS[name.trim().toLowerCase()] ?? name.trim();
}
