import fs from "node:fs";
import path from "node:path";

/**
 * Small atomic JSON persistence for Render's persistent disk.
 * Active only when DATA_DIR is set; otherwise every function is a no-op so local dev and tests stay in-memory.
 */

export function dataDir(source: NodeJS.ProcessEnv = process.env): string | null {
  const dir = source.DATA_DIR?.trim();
  return dir ? path.resolve(dir) : null;
}

export function dataFile(name: string, source: NodeJS.ProcessEnv = process.env): string | null {
  const dir = dataDir(source);
  return dir ? path.join(dir, name.endsWith(".json") ? name : `${name}.json`) : null;
}

export function readJson<T>(file: string | null | undefined): T | null {
  if (!file) return null;
  try {
    if (!fs.existsSync(file)) return null;
    return JSON.parse(fs.readFileSync(file, "utf8")) as T;
  } catch (error) {
    console.error(`Could not read ${file}: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
}

/** Write to a temp file in the same directory, then rename, so a crash never leaves a half-written file. */
export function writeJsonAtomic(file: string | null | undefined, value: unknown): boolean {
  if (!file) return false;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(value, null, 2));
    fs.renameSync(tmp, file);
    return true;
  } catch (error) {
    console.error(`Could not write ${file}: ${error instanceof Error ? error.message : String(error)}`);
    return false;
  }
}
