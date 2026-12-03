# UX review: walk it as a PMM, hand it to a builder

You do the jobs and talk. The tooling turns that into a flow graph plus timed notes that a coding LLM can build from.

## User Experience initiative

**Taking over implementation? Start with the [current AI handoff](handoff.md)** for progress, branch/PR state, code contracts, DoD, validation commands and next decisions.

The [User Experience initiative](initiative.md) carries the three S1 sessions into a delivery brief: purpose, proposed journey, priorities and completion criteria. Its [delivery backlog](backlog.md) maps work to evidence and existing code; [research and validation](research-and-validation.md) records supporting guidance, open decisions and the test protocol. The observed graph and session notes remain the evidence baseline; proposed behavior is separate from observed behavior.

## The loop (one scenario at a time, 10–15 min)

1. **Pick a job** from `graph.yaml → scenarios` (or add one). Say it out loud at the start: *"I'm doing S1: a competitor shipped something."*
2. **Record** — `Cmd+Shift+5` → *Record Entire Screen* → **Options**: Microphone = your mic, Save to = `docs/ux-review/inbox/`. Click Record.
3. **Do the job like a user.** Don't fix, don't explain the code. Narrate what you're looking for and what you expect. Keep browser DevTools open on the Network tab if you like: failed requests show up in the screenshots (session 1 caught a 400 on Capture that way). Talking naturally is enough, because Claude tags moments from the transcript. If you want a moment flagged for sure, say one of these words:

   | Say | Means |
   |---|---|
   | **"Friction"** | slow, confusing, too much on screen |
   | **"Lost"** | I don't know where to go next |
   | **"Expected"** | I expected X here, got Y |
   | **"Insight"** | this is the thing I came for (or should have been) |
   | **"Noise"** | this element doesn't help this job |
   | **"Wish"** | idea for how it should work |

4. **Stop** (`Cmd+Ctrl+Esc` or the menu-bar stop button), then run:

   ```bash
   node scripts/ux-review.mjs ingest docs/ux-review/inbox/<recording>.mov S1-competitor-move
   ```

   You get `sessions/<date>-<scenario>/session.md`: transcript by timestamp, a screenshot at every screen change and every tagged word, and a friction list on top.
5. **Hand over to Claude:** *"Read docs/ux-review/sessions/<folder>/session.md, update graph.yaml (steps, observed edges, dead ends) and re-render."* Review the graph diff — that's your only review job.

After 4–5 scenarios, ask for the **to-be graph**: fewer screens per scenario, every scenario ending at its insight. That plus the sessions is the build brief.

## Files

| File | What |
|---|---|
| `graph.yaml` | Screens, edges, scenarios. Seeded from the code as-is. |
| `graph.md` | Mermaid render of the graph (`node scripts/ux-review.mjs graph`). |
| `inbox/` | Drop recordings here. Git-ignored. |
| `sessions/` | One folder per session: `session.md` + `frames/`. Committed. |

## One-time setup

```bash
brew install ffmpeg whisper-cpp
```

```bash
mkdir -p ~/.cache/whisper && curl -L -o ~/.cache/whisper/ggml-small.bin https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small.bin
```

`ggml-small` (~470 MB) handles English and Swedish; set `UX_WHISPER_MODEL=/path/to/model.bin` to use another. Everything runs locally; nothing is uploaded.

No voiceover? Still works: you get frames at each screen change, and can type notes under them.
