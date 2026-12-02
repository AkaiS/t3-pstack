// Skills name each other in prose, not links: "the **how** skill", "the
// **laziness-protocol** principle skill", "(**principle-x**)" in poteto-mode's
// index, and "`/name`" slash forms. Nothing resolved them until now, so a
// renamed directory left dangling references no tool could see.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

import { manualOnlySkills, namedSkills, parseFrontmatter } from "../tools/derive-t3.mjs";
import { agentSkills } from "../tools/generate.mjs";
import { markdownFiles } from "../tools/validate-skills.mjs";

const skillsDir = fileURLToPath(new URL("../plugins/pstack/skills", import.meta.url));
const names = new Set(agentSkills(skillsDir).map((s) => s.name));
const principles = new Set([...names].filter((n) => n.startsWith("principle-")));

// Runtime built-ins, and upstream's explanatory mentions of commands it does not ship.
const BUILT_IN_SLASH = new Set(["loop", "run", "verify", "command", "goal", "name", "compact", "clear", "hooks", "fleet", "add-dir", "resume", "orchestrate"]);

function references(text) {
  const found = [];
  for (const m of text.matchAll(/\bthe \*\*([a-z0-9-]+)\*\* skill\b/g)) found.push({ kind: "skill", name: m[1] });
  for (const m of text.matchAll(/\*\*([a-z0-9-]+)\*\* principle skill\b/g)) {
    found.push({ kind: "principle", name: m[1].startsWith("principle-") ? m[1] : `principle-${m[1]}` });
  }
  for (const m of text.matchAll(/\(\*\*(principle-[a-z0-9-]+)\*\*\)/g)) found.push({ kind: "principle", name: m[1] });
  for (const m of text.matchAll(/`\/([a-z][a-z0-9-]*)`/g)) {
    if (!BUILT_IN_SLASH.has(m[1])) found.push({ kind: "slash", name: m[1] });
  }
  return found;
}

describe("prose skill references", () => {
  test("every named skill, principle, and slash command is a skill directory", () => {
    const dangling = [];
    for (const file of markdownFiles(skillsDir)) {
      for (const ref of references(readFileSync(file, "utf8"))) {
        if (!names.has(ref.name)) dangling.push(`${relative(skillsDir, file)}: ${ref.kind} ${ref.name}`);
      }
    }
    expect(dangling).toEqual([]);
  });

  // An entry names its leaf as `- **Title.**`, which resolves to principle-<title>
  // kebab-cased with hyphens kept and other punctuation dropped, or gives the
  // name outright as `- **Title** (**principle-x**).`
  test("poteto-mode's Principles index lists exactly the principle leaves", () => {
    const index = readFileSync(join(skillsDir, "poteto-mode/SKILL.md"), "utf8");
    const section = index.split(/^## Principles$/m)[1].split(/^## /m)[0];
    const listed = [...section.matchAll(/^- \*\*([^*]+?)(?:\.\*\*|\*\* \(\*\*(principle-[a-z0-9-]+)\*\*\)\.)/gm)].map(
      ([, title, name]) =>
        name ??
        `principle-${title
          .toLowerCase()
          .replace(/[^a-z0-9 -]/g, "")
          .replace(/ +/g, "-")}`,
    );
    expect(listed.sort()).toEqual([...principles].sort());
  });

  // The Skill tool refuses a manual-only skill, so a skill that names one
  // without its path left the model to skip it: /teach answered without how
  // or why in 3 of 4 sessions. `bun tools/generate.mjs` stamps the links.
  test("every skill links each manual-only skill it names", () => {
    const manualOnly = manualOnlySkills(skillsDir);
    const unlinked = [];
    for (const name of names) {
      if (name === "poteto-mode" || name === "poteto-help") continue;
      const text = readFileSync(join(skillsDir, name, "SKILL.md"), "utf8");
      for (const named of namedSkills(parseFrontmatter(text).body, name, manualOnly)) {
        if (!text.includes(`](../${named}/SKILL.md)`)) unlinked.push(`${name}/SKILL.md names ${named} without a link to ../${named}/SKILL.md; run bun tools/generate.mjs`);
      }
    }
    expect(unlinked).toEqual([]);
  });
});
