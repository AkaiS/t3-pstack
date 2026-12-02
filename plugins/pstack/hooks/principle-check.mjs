#!/usr/bin/env node
// Claude Code Stop hook. poteto-mode says to cite a principle only after
// reading its leaf SKILL.md, and nothing checked it: in recorded sessions,
// 14 of 14 principle citations came from the one-line index entries with no
// leaf read. When poteto-mode ran this session and the turn's reply names a
// principle whose leaf no tool call read, this blocks the stop once and names
// each leaf's path. A second stop in the same chain passes, so it never loops.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// poteto-mode's Principles index: `- **Title.**` resolves to
// principle-<title> in kebab case, or `- **Title** (**principle-x**).` names it.
export function principleIndex(potetoText) {
  const section = potetoText.split(/^## Principles$/m)[1]?.split(/^## /m)[0] ?? "";
  return [...section.matchAll(/^- \*\*([^*]+?)(?:\.\*\*|\*\* \(\*\*(principle-[a-z0-9-]+)\*\*\)\.)/gm)].map(([, title, name]) => ({
    title,
    name:
      name ??
      `principle-${title
        .toLowerCase()
        .replace(/[^a-z0-9 -]/g, "")
        .replace(/ +/g, "-")}`,
  }));
}

const blocks = (entry) => {
  const content = entry.message?.content;
  return typeof content === "string" ? [{ type: "text", text: content }] : Array.isArray(content) ? content : [];
};

// A turn starts at a user message that is not a tool result or an injected
// skill body.
const startsTurn = (entry) =>
  entry.type === "user" && !entry.isMeta && !blocks(entry).some((b) => b.type === "tool_result");

export function uncitedReads(transcriptLines, index) {
  const entries = transcriptLines.flatMap((line) => {
    try {
      return [JSON.parse(line)];
    } catch {
      return [];
    }
  });
  let potetoMode = false;
  const read = new Set();
  let reply = [];
  for (const entry of entries) {
    if (startsTurn(entry)) reply = [];
    for (const b of blocks(entry)) {
      if (b.type === "text" && /<command-name>\/?t3-pstack:poteto-mode<\/command-name>/.test(b.text)) potetoMode = true;
      if (b.type === "text" && /Base directory for this skill: \S*\/skills\/poteto-mode\b/.test(b.text)) potetoMode = true;
      // A leaf counts as read when its frontmatter reached the context in a
      // tool result, however the call named the file (a loop, a glob, a cd).
      if (b.type === "tool_result") {
        for (const m of JSON.stringify(b.content ?? "").matchAll(/name: (principle-[a-z0-9-]+)/g)) read.add(m[1]);
      }
      if (b.type !== "tool_use") continue;
      if (b.name === "Skill" && /(^|:)poteto-mode$/.test(b.input?.skill ?? "")) potetoMode = true;
      if (/poteto-mode\/SKILL\.md/.test(JSON.stringify(b.input ?? {}))) potetoMode = true;
    }
    if (entry.type === "assistant") reply.push(...blocks(entry).filter((b) => b.type === "text").map((b) => b.text));
  }
  if (!potetoMode) return [];
  const text = reply.join("\n");
  const bold = [...text.matchAll(/\*\*([^*]+)\*\*/g)].map((m) => m[1].toLowerCase());
  return index.filter(
    ({ title, name }) => !read.has(name) && (text.includes(name) || bold.some((span) => span.includes(title.toLowerCase()))),
  );
}

export function decide(input, transcriptText, potetoText, skillsDir) {
  if (input.stop_hook_active) return null;
  const missing = uncitedReads(transcriptText.split("\n"), principleIndex(potetoText));
  if (!missing.length) return null;
  const list = missing.map(({ title, name }) => `- ${title}: ${join(skillsDir, name, "SKILL.md")}`).join("\n");
  return {
    decision: "block",
    reason:
      `This reply cites principles whose leaf SKILL.md was not read this session, and poteto-mode cites a principle only after reading its leaf:\n${list}\n` +
      "Read each file. Then keep the citation if the principle shaped the decision, correct it if a different one did, or drop it.",
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const input = JSON.parse(readFileSync(0, "utf8"));
    const skillsDir = join(process.env.CLAUDE_PLUGIN_ROOT ?? join(fileURLToPath(import.meta.url), "..", ".."), "skills");
    const verdict = decide(
      input,
      readFileSync(input.transcript_path, "utf8"),
      readFileSync(join(skillsDir, "poteto-mode", "SKILL.md"), "utf8"),
      skillsDir,
    );
    if (verdict) process.stdout.write(JSON.stringify(verdict));
  } catch (err) {
    // A broken check must never stop the user's session from ending.
    process.stderr.write(`principle-check: ${err.message}\n`);
  }
}
