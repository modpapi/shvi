// Copies the install scripts from install/ into public/, so the site serves them at the short URLs
//   irm shvi.lol/install.ps1 | iex          curl -fsSL https://shvi.lol/install.sh | bash
// install/ stays the one source; the copies in public/ are build output (gitignored).
import { copyFileSync } from "node:fs";
import { join } from "node:path";

const from = join(import.meta.dir, "../../../install");
const to = join(import.meta.dir, "../public");
for (const f of ["install.ps1", "install.sh"]) copyFileSync(join(from, f), join(to, f));
console.log("install scripts -> public/");
