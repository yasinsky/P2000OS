#!/usr/bin/env node
// UX review helper. See docs/ux-review/README.md.
//
//   node scripts/ux-review.mjs ingest <recording.mov> [scenario-id]
//   node scripts/ux-review.mjs graph
//
// ingest: screen recording (+ voiceover) -> docs/ux-review/sessions/<date>-<scenario>/session.md
//         with a frame at every screen change and at every tagged word. Needs ffmpeg;
//         transcription needs whisper-cpp (whisper-cli) and a ggml model.
// graph:  docs/ux-review/graph.yaml -> docs/ux-review/graph.md (Mermaid).

import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir, tmpdir } from "node:os";
import { basename, join, relative, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const reviewDir = join(root, "docs/ux-review");
const require = createRequire(import.meta.url);

const TAGS = ["friction", "lost", "expected", "insight", "noise", "wish"];
const SCENE_THRESHOLD = Number(process.env.UX_SCENE_THRESHOLD ?? 0.08);
const MIN_FRAME_GAP_S = 2.5;
const MAX_FRAME_GAP_S = Number(process.env.UX_MAX_FRAME_GAP ?? 30);

function loadGraph() {
  const yaml = require("js-yaml");
  return yaml.load(readFileSync(join(reviewDir, "graph.yaml"), "utf8"));
}

function has(cmd) {
  return spawnSync("which", [cmd], { encoding: "utf8" }).status === 0;
}

function ts(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

function duration(file) {
  // Container duration can be N/A; fall back to the longest stream.
  const out = execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration:stream=duration", "-of", "csv=p=0", file], { encoding: "utf8" });
  const values = out.split(/[\s,]+/).map(Number).filter(Number.isFinite);
  return values.length ? Math.max(...values) : 0;
}

function sceneFrames(input, framesDir) {
  const res = spawnSync("ffmpeg", [
    "-hide_banner", "-i", input,
    "-vf", `select='eq(n\\,0)+gt(scene\\,${SCENE_THRESHOLD})',showinfo,scale=1280:-2`,
    "-fps_mode", "vfr", "-q:v", "4", join(framesDir, "scene-%04d.jpg"),
  ], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (res.status !== 0) throw new Error(`ffmpeg scene extraction failed:\n${res.stderr.slice(-2000)}`);
  const times = [...res.stderr.matchAll(/pts_time:([\d.]+)/g)].map((m) => Number(m[1]));
  const files = readdirSync(framesDir).filter((f) => f.startsWith("scene-")).sort();
  const frames = [];
  let last = -Infinity;
  files.forEach((file, i) => {
    const t = times[i] ?? 0;
    if (t - last < MIN_FRAME_GAP_S) {
      rmSync(join(framesDir, file));
      return;
    }
    last = t;
    frames.push({ t, file, kind: "screen" });
  });
  return frames;
}

// Scene detection misses small UI changes (same layout, new tab), so fill any long gap.
function fillGaps(input, framesDir, frames, length) {
  const filled = [...frames];
  const edges = [...frames.map((f) => f.t), length].sort((a, b) => a - b);
  let prev = 0;
  for (const next of edges) {
    for (let t = prev + MAX_FRAME_GAP_S; t < next - MIN_FRAME_GAP_S; t += MAX_FRAME_GAP_S) {
      filled.push({ t, file: frameAt(input, framesDir, t, `at-${ts(t).replace(":", "")}.jpg`), kind: "screen" });
    }
    prev = next;
  }
  return filled.sort((a, b) => a.t - b.t);
}

function frameAt(input, framesDir, t, name) {
  execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-ss", String(t), "-i", input, "-frames:v", "1", "-vf", "scale=1280:-2", "-q:v", "4", "-y", join(framesDir, name)]);
  return name;
}

function transcribe(input, workDir) {
  const bin = ["whisper-cli", "whisper-cpp"].find(has);
  const model = process.env.UX_WHISPER_MODEL ?? [
    join(homedir(), ".cache/whisper/ggml-small.bin"),
    join(homedir(), ".cache/whisper/ggml-base.bin"),
    join(homedir(), ".cache/whisper/ggml-base.en.bin"),
  ].find(existsSync);
  if (!bin || !model || !existsSync(model)) {
    console.warn("No whisper-cli or model found: skipping transcript (see README one-time setup).");
    return [];
  }
  const wav = join(workDir, "audio.wav");
  execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-i", input, "-vn", "-ar", "16000", "-ac", "1", "-c:a", "pcm_s16le", "-y", wav]);
  console.log(`Transcribing with ${basename(model)}…`);
  // Short, word-split lines so a tagged word's frame lands close to when it was said.
  const whisperArgs = ["-m", model, "-f", wav, "-l", process.env.UX_LANG ?? "auto", "-sow", "-ml", "60", "-oj", "-of", join(workDir, "transcript"), "-np"];
  const gpu = spawnSync(bin, whisperArgs, { stdio: ["ignore", "ignore", "pipe"], encoding: "utf8" });
  if (gpu.status !== 0) {
    console.warn("GPU transcription failed, retrying on CPU (slower)…");
    execFileSync(bin, [...whisperArgs, "-ng"], { stdio: ["ignore", "ignore", "inherit"] });
  }
  const json = JSON.parse(readFileSync(join(workDir, "transcript.json"), "utf8"));
  return (json.transcription ?? [])
    .map((seg) => ({ t: seg.offsets.from / 1000, end: seg.offsets.to / 1000, text: seg.text.trim() }))
    .filter((seg) => seg.text && !/^\[.*\]$/.test(seg.text));
}

function tagOf(text) {
  const lower = text.toLowerCase();
  return TAGS.find((tag) => new RegExp(`\\b${tag}\\b`).test(lower));
}

function ingest(input, scenarioId = "untitled") {
  if (!input || !existsSync(input)) throw new Error(`Recording not found: ${input}`);
  if (!has("ffmpeg")) throw new Error("ffmpeg is missing: brew install ffmpeg");

  const date = new Date().toISOString().slice(0, 10);
  let dir = join(reviewDir, "sessions", `${date}-${scenarioId}`);
  for (let n = 2; existsSync(dir); n++) dir = join(reviewDir, "sessions", `${date}-${scenarioId}-${n}`);
  const framesDir = join(dir, "frames");
  mkdirSync(framesDir, { recursive: true });
  const workDir = join(tmpdir(), `ux-review-${process.pid}`);
  mkdirSync(workDir, { recursive: true });

  const length = duration(input);
  console.log(`Extracting screen changes from ${basename(input)} (${ts(length)})…`);
  const frames = fillGaps(input, framesDir, sceneFrames(input, framesDir), length);
  const segments = transcribe(input, workDir);

  const tagged = [];
  for (const seg of segments) {
    const tag = tagOf(seg.text);
    if (!tag) continue;
    const file = frameAt(input, framesDir, seg.t, `mark-${String(tagged.length + 1).padStart(3, "0")}-${tag}.jpg`);
    tagged.push({ ...seg, tag, file });
  }
  rmSync(workDir, { recursive: true, force: true });

  let scenario;
  try {
    scenario = loadGraph().scenarios?.find((s) => s.id === scenarioId);
  } catch {}

  const anchor = (t) => `t-${ts(t).replace(":", "")}`;
  const lines = [
    `# Session: ${scenarioId}`,
    "",
    `- Recorded: ${date}, ${ts(length)} long, from \`${basename(input)}\``,
    scenario ? `- Job: ${scenario.job}` : "- Job: (scenario not in graph.yaml)",
    scenario ? `- Insight wanted: ${scenario.insight}` : "",
    `- ${frames.length} screen changes, ${segments.length} transcript lines, ${tagged.length} tagged moments`,
    "",
    "## Tagged moments",
    "",
    tagged.length ? "| Time | Tag | Said | Frame |\n|---|---|---|---|" : "_None. Say friction / lost / expected / insight / noise / wish while recording to tag a moment._",
    ...tagged.map((m) => `| [${ts(m.t)}](#say-${anchor(m.t)}) | **${m.tag}** | ${m.text.replace(/\|/g, "\\|")} | [frame](frames/${m.file}) |`),
    "",
    "## Notes (yours, optional)",
    "",
    "- ",
    "",
    "## Timeline",
    "",
  ];

  const events = [
    ...frames.map((f) => ({ t: f.t, order: 0, md: `<a id="${anchor(f.t)}"></a>\n### ${ts(f.t)} screen\n\n![${ts(f.t)}](frames/${f.file})\n` })),
    ...segments.map((s) => {
      const m = tagged.find((x) => x.t === s.t);
      const md = m
        ? `<a id="say-${anchor(s.t)}"></a>\n**${ts(s.t)} ${m.tag.toUpperCase()}:** ${s.text}\n\n![${m.tag}](frames/${m.file})\n`
        : `<a id="say-${anchor(s.t)}"></a>\n\`${ts(s.t)}\` ${s.text}\n`;
      return { t: s.t, order: 1, md };
    }),
  ].sort((a, b) => a.t - b.t || a.order - b.order);
  lines.push(...events.map((e) => e.md));

  writeFileSync(join(dir, "session.md"), lines.filter((l) => l !== undefined).join("\n"));
  console.log(`Wrote ${relative(root, join(dir, "session.md"))}`);
}

function renderGraph() {
  const graph = loadGraph();
  const id = (s) => s.replace(/[^a-zA-Z0-9]/g, "_");
  const bySection = {};
  for (const [key, screen] of Object.entries(graph.screens ?? {})) {
    (bySection[screen.section ?? "Other"] ??= []).push([key, screen]);
  }

  const out = ["flowchart LR", "  rail((Rail))"];
  for (const [section, screens] of Object.entries(bySection)) {
    out.push(`  subgraph ${id(section)}[${section}]`);
    for (const [key, s] of screens) {
      const shape = s.status === "to-be" ? [`[/"`, `"/]`] : [`["`, `"]`];
      out.push(`    ${id(key)}${shape[0]}${key}<br/><small>${s.route}</small>${shape[1]}`);
    }
    out.push("  end");
  }
  const styles = [];
  (graph.edges ?? []).forEach((e, i) => {
    const label = [e.count ? `${e.count}×` : "", e.label ?? ""].filter(Boolean).join(" ");
    const arrow = e.dead_end ? "-.->" : e.observed ? "==>" : "-->";
    out.push(`  ${id(e.from)} ${arrow}${label ? `|"${label.replace(/"/g, "'")}"|` : ""} ${id(e.to)}`);
    if (e.dead_end) styles.push(`  linkStyle ${i} stroke:#d33`);
  });
  out.push(...styles);

  const md = [
    "# UX flow graph",
    "",
    "Generated from `graph.yaml` by `node scripts/ux-review.mjs graph`. Do not edit by hand.",
    "",
    "Thick arrows = observed in a session. Dotted red = expected link that isn't there. Slanted box = proposed (to-be) screen.",
    "",
    "## Screens and links",
    "",
    "```mermaid",
    ...out,
    "```",
    "",
    "## Scenarios",
    "",
  ];
  for (const sc of graph.scenarios ?? []) {
    md.push(`### ${sc.id}`, "", `**Job:** ${sc.job}  `, `**Insight:** ${sc.insight}`, "");
    const steps = sc.steps ?? [];
    if (!steps.length) {
      md.push("_Not walked yet._", "");
      continue;
    }
    const flow = ["flowchart LR", `  start((start))`];
    let prev = "start";
    steps.forEach((step, i) => {
      const node = `s${i}`;
      const text = [step.screen, step.did].filter(Boolean).join(": ").replace(/"/g, "'");
      flow.push(`  ${node}["${text}"]`, `  ${prev} --> ${node}`);
      if (step.friction) flow.push(`  style ${node} stroke:#d33,stroke-width:2px`);
      prev = node;
    });
    flow.push(`  ${prev} --> done(("${sc.reached_insight === false ? "no insight" : "insight"}"))`);
    md.push("```mermaid", ...flow, "```", "");
    const frictions = steps.filter((s) => s.friction);
    if (frictions.length) {
      md.push("| Step | Friction | Wish | Clip |", "|---|---|---|---|");
      for (const s of frictions) md.push(`| ${s.screen} | ${s.friction} | ${s.wish ?? ""} | ${s.clip ? `[clip](${s.clip})` : ""} |`);
      md.push("");
    }
  }
  if (graph.themes?.length) {
    md.push("## Themes", "", "| Theme | Problem | Direction | Evidence |", "|---|---|---|---|");
    for (const t of graph.themes) md.push(`| ${t.id} | ${t.problem} | ${t.direction} | ${(t.evidence ?? []).join(", ")} |`);
    md.push("");
  }
  writeFileSync(join(reviewDir, "graph.md"), md.join("\n"));
  console.log(`Wrote ${relative(root, join(reviewDir, "graph.md"))}`);
}

const [cmd, ...args] = process.argv.slice(2);
try {
  if (cmd === "ingest") ingest(...args);
  else if (cmd === "graph") renderGraph();
  else {
    console.log("Usage:\n  node scripts/ux-review.mjs ingest <recording.mov> [scenario-id]\n  node scripts/ux-review.mjs graph");
    process.exit(cmd ? 1 : 0);
  }
} catch (err) {
  console.error(err.message);
  process.exit(1);
}
