# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```
pnpm install
pnpm dev                                        # development server
pnpm build                                      # typecheck + production build
pnpm typecheck
pnpm test                                       # all tests
pnpm exec playwright test output.spec.ts        # one file
pnpm exec playwright test -g "骨架"             # one test by title
```

Tests need installed Google Chrome (H.264 encoding and WebGPU are missing from Playwright's Chromium), a GPU, and `ffmpeg`/`ffprobe` on PATH. They run against `vite build` + `vite preview` on port 4517. **A preview server already on that port is reused, so its `dist/` may be stale: run `pnpm exec vite build` after changing source.**

`node scripts/build-motions.ts <mesh2motion-glb-dir> [rocketbox-fbx-dir]` regenerates `public/assets/motions/`; only needed when changing the built-in motions or the retargeter. Sources and licences: `docs/assets.md`.

## Architecture

React + Tailwind UI around a plain three.js (`three/webgpu`) studio. No server.

- **`src/project/`** owns the project document. Every change goes through `edit()` in `store.ts`, which gives undo and merging; `beginDrag`/`endDrag` make one drag one undo step. `file.ts` treats project files as untrusted input and upgrades version 1 files, whose output must stay pixel-identical (`docs/adr/0005-project-v2.md`).
- **`src/studio/studio.ts`** is the only thing that touches the renderer. `sync(project)` reconciles the scene with the document, `setFrame` poses it. Editor-only objects live on `HELPER_LAYER`, which the shot camera never sees; that is what keeps helpers out of output.
- **Everything is a pure function of (project, frame)**: `shotPoseAt()`, `Performer.pose()`, `isPresent()`. Playback only moves the playhead; output evaluates each frame itself and never records the screen. Keep new animated things evaluable at any fractional frame, because presets resample the 24 fps timeline (Wan is 16 fps).
- **`src/shot/`** is timeline maths without a renderer: cameras, cuts and takes (`camera.ts`), routes and presence (`travel.ts`). **`src/studio/perform.ts`** poses mannequins and held props from it; **`gait.ts`** plans footfalls and locks planted feet (`docs/adr/0004-travel-steps.md`). All intervals are `[start, end)` in whole 24 fps frames.
- Output pads clips past the end of the shot; `continued()` decides what stays alive there.
- **`src/output/`**: `plan.ts` turns a preset into files, exact frame times and size; `export.ts` asks the studio for each pass per frame and encodes. Add a pass in `passes.ts` and `Studio.renderPass`.
- **`src/motion/`**: built-in and imported motions share one format (`clip.ts`) on the mannequins' own skeleton. `retarget.ts` maps foreign skeletons onto it and also runs in Node for `scripts/build-motions.ts`, so it must not import browser-only code.

Traps:

- three.js updates skinning once per *display* frame. Output renders faster than that, so `advanceFrame()` must run before each output frame or poses repeat. It uses a private field; three is pinned for this reason, recheck it when upgrading.
- `src/studio/softShadow.ts` is adapted from unmerged three.js PRs (soft shadows and `RectAreaLight` shadows). See `docs/adr/0002-area-light-shadows.md`.
- Role-colour and depth passes render to a non-multisampled target and write raw bytes; any colour management or antialiasing there breaks downstream use.

## Tests

One seam only: load a fixed project in the real app, operate the UI, and inspect the downloaded files (`tests/studio.ts`). Do not add unit-test seams. Test through labels a user sees. Only commit motion fixtures that may be redistributed (never Mixamo files).

## Agent skills

### Issue tracker

Issues and specs are tracked in GitHub Issues on `holysi/OptiSet`, via the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

The five default labels: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: one `CONTEXT.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.
