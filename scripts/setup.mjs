import { copyFileSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";

if (!existsSync(".env")) {
  copyFileSync(".env.example", ".env");
  console.log("Created .env from .env.example");
} else {
  console.log(".env already exists — left it alone");
}

const install = spawnSync("npm", ["install"], { stdio: "inherit" });
process.exit(install.status ?? 1);
