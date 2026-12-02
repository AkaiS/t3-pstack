// The Stop hook that holds poteto-mode to "cite only principles whose leaf
// SKILL.md you read this session". Fixtures are transcript lines in Claude
// Code's JSONL shape.
import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { decide, principleIndex, uncitedReads } from "../plugins/pstack/hooks/principle-check.mjs";

const pluginRoot = fileURLToPath(new URL("../plugins/pstack", import.meta.url));
const skillsDir = join(pluginRoot, "skills");
const poteto = readFileSync(join(skillsDir, "poteto-mode/SKILL.md"), "utf8");
const index = principleIndex(poteto);

const user = (text) => JSON.stringify({ type: "user", message: { role: "user", content: text } });
const say = (text) => JSON.stringify({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text }] } });
const call = (id, name, input) =>
  JSON.stringify({ type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id, name, input }] } });
const result = (id, content) => JSON.stringify({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content }] } });
const leaf = (name) => readFileSync(join(skillsDir, name, "SKILL.md"), "utf8");
const potetoLoaded = [user("Add the delete button."), call("s1", "Skill", { skill: "t3-pstack:poteto-mode" }), result("s1", "Launching skill: t3-pstack:poteto-mode")];
const names = (lines) => uncitedReads(lines, index).map((p) => p.name);

describe("principle-check", () => {
  test("the index resolves every principle leaf", () => {
    expect(index.length).toBeGreaterThan(0);
    for (const { name } of index) expect(() => leaf(name)).not.toThrow();
    expect(index.find((p) => p.title === "Sequence Work into Verifiable Units")?.name).toBe("principle-sequence-verifiable-units");
  });

  // Session 38630846: poteto-mode ran, the reply cited principles from the
  // index one-liners, and no leaf was read.
  test("blocks a reply that cites principles no tool result showed", () => {
    const lines = [...potetoLoaded, say("Done.\n\n- **Laziness Protocol**: deferred the column.\n- **Prove It Works**: checked live data.")];
    expect(names(lines)).toEqual(["principle-laziness-protocol", "principle-prove-it-works"]);
    const verdict = decide({}, lines.join("\n"), poteto, skillsDir);
    expect(verdict.decision).toBe("block");
    expect(verdict.reason).toContain(join(skillsDir, "principle-prove-it-works", "SKILL.md"));
  });

  // Session b1d43edc read its leaves in a shell loop, so no tool input named
  // a leaf's path. The frontmatter in the result is what counts.
  test("passes once the leaf's text reached the context, however the call named it", () => {
    const lines = [
      ...potetoLoaded,
      call("r1", "Bash", { command: 'for s in principle-prove-it-works; do cat "$D/$s/SKILL.md"; done' }),
      result("r1", leaf("principle-prove-it-works")),
      say("- **Prove It Works**: checked live data."),
    ];
    expect(names(lines)).toEqual([]);
  });

  test("a tool call that names a leaf but returns no text does not count as a read", () => {
    const lines = [
      ...potetoLoaded,
      call("r1", "Read", { file_path: "/x/skills/principle-prove-it-works/SKILL.md" }),
      result("r1", "File does not exist."),
      say("- **Prove It Works**: checked live data."),
    ];
    expect(names(lines)).toEqual(["principle-prove-it-works"]);
  });

  test("checks only the latest reply, and a combined bold span counts each title", () => {
    const lines = [
      ...potetoLoaded,
      say("- **Laziness Protocol**: an earlier turn."),
      user("Now fix the guard."),
      say("1. **Subtract Before You Add / Fix Root Causes.** Deleted the guard."),
    ];
    expect(names(lines)).toEqual(["principle-subtract-before-you-add", "principle-fix-root-causes"]);
  });

  test("ignores sessions without poteto-mode and plain-text uses of a title", () => {
    expect(names([user("hi"), say("- **Prove It Works**: done.")])).toEqual([]);
    expect(names([...potetoLoaded, say("I will prove it works by running the tests.")])).toEqual([]);
  });

  test("a second stop in the same chain passes, so the hook never loops", () => {
    const lines = [...potetoLoaded, say("- **Prove It Works**: done.")];
    expect(decide({ stop_hook_active: true }, lines.join("\n"), poteto, skillsDir)).toBeNull();
  });

  test("the hooks file runs it on Stop, and it prints the block as JSON", () => {
    const hooks = JSON.parse(readFileSync(join(pluginRoot, "hooks/hooks.json"), "utf8")).hooks;
    expect(hooks.Stop[0].hooks[0].command).toBe('node "${CLAUDE_PLUGIN_ROOT}/hooks/principle-check.mjs"');
    const dir = mkdtempSync(join(tmpdir(), "principle-check-"));
    try {
      const transcript = join(dir, "t.jsonl");
      writeFileSync(transcript, [...potetoLoaded, say("- **Prove It Works**: done.")].join("\n"));
      const run = (input) =>
        spawnSync("node", [join(pluginRoot, "hooks/principle-check.mjs")], {
          input: JSON.stringify(input),
          env: { PATH: process.env.PATH, CLAUDE_PLUGIN_ROOT: pluginRoot },
          encoding: "utf8",
        });
      const blocked = run({ transcript_path: transcript, stop_hook_active: false });
      expect(blocked.status).toBe(0);
      expect(JSON.parse(blocked.stdout).decision).toBe("block");
      const broken = run({ transcript_path: join(dir, "missing.jsonl") });
      expect([broken.status, broken.stdout]).toEqual([0, ""]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
