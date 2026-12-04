/** Writes the Supabase Auth templates to supabase/templates/, for pasting into the Supabase dashboard (subjects in SETUP.md). */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { supabaseTemplates } from "../src/lib/email/templates";

const out = join(import.meta.dirname, "..", "supabase", "templates");
mkdirSync(out, { recursive: true });
const list = supabaseTemplates();
for (const t of list) writeFileSync(join(out, `${t.file}.html`), `${t.mail.html}\n`);
console.log(`Wrote ${list.length} templates to supabase/templates/`);
