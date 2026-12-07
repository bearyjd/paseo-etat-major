# Exporter and RPCs

## Request flow

1. [`server/plugin.ts`](../../server/plugin.ts) reads host settings and routes `etat-major.{planning,discover}.{get,refresh}` or `etat-major.status.get`. Each export view has one in-memory cache entry. Both keys include executable, workspace, and project. Planning also includes recorded PR, release, and Understand paths. Forced refreshes are limited to one per five seconds per view. `BUSY` responses leave the cache and refresh timer alone.
2. [`server/validate-exe.ts`](../../server/validate-exe.ts) checks the configured `etat-major` path and resolved target. It checks ownership and permissions on the executable and its ancestors. [`server/validate-input.ts`](../../server/validate-input.ts) validates the workspace and any Planning recording paths. [`server/runner.ts`](../../server/runner.ts) rejects executables inside the resolved workspace.
3. The runner makes a temporary home and checks `etat-major --version`. It caches the reported version by resolved path and file identity. It calls `export planning` or `export discover` with JSON, workspace, and project flags. Planning can add `--prs` and `--releases`. Planning, Discover, and brief generation share a runner slot. Identical in-flight requests share their result. Other requests receive `BUSY`.
4. The runner starts each command without a shell, with a scrubbed environment, a 20-second timeout per command, and bounded output. It cleans up the process group and temporary home. [`server/redact.ts`](../../server/redact.ts) redacts diagnostic lines before handing them to the log sink.
5. [`shared/planning-schema.ts`](../../shared/planning-schema.ts) and [`shared/discover-schema.ts`](../../shared/discover-schema.ts) validate `etat-major/planning@1` and `etat-major/discover@1`. [`shared/roadmap-schema.ts`](../../shared/roadmap-schema.ts) validates the optional milestone section independently so a bad section leaves the existing board usable. [`shared/errors.ts`](../../shared/errors.ts) enumerates stable error codes. Paseo validates the response against [`shared/contracts.ts`](../../shared/contracts.ts) before the client builds its view model.
6. After a successful Planning export, [`server/understand-recording.ts`](../../server/understand-recording.ts) optionally reads a bounded, regular JSON file and checks its project. [`shared/understand-schema.ts`](../../shared/understand-schema.ts) projects revision and ownership fields for the RPC reply. Missing, invalid, and other-project files produce a separate evidence status while Planning remains available.
7. [`shared/review-contract.ts`](../../shared/review-contract.ts) defines `etat-major.review.prepare`. The server requires a unique Review task in Planning. [`server/review-patch.ts`](../../server/review-patch.ts) checks the task file and generates a bounded Git patch for the selected outcome.
8. `etat-major.review.create-draft` rebuilds and verifies the preview. [`server/github-config.ts`](../../server/github-config.ts) reads the private daemon setting. [`server/github-review.ts`](../../server/github-review.ts) checks the GitHub base blob and creates a review commit, branch, and draft PR.
9. [`server/review-links.ts`](../../server/review-links.ts) records published review links in daemon-owned storage outside the task checkout. `etat-major.review.status` reads the latest saved link for a known task and resolves its current GitHub state by PR number.
10. `etat-major.review.prepare-editor` rebuilds the checked preview and verifies that the public GitHub default branch contains the same source blob. It returns the editor URL and bounded proposed file.
11. `etat-major.review.details` uses the same bounded source reader as patch preparation in [`server/task-source.ts`](../../server/task-source.ts). It returns authored acceptance criteria for a uniquely resolved task and exposes attribution when Planning has accepted evidence.

12. `etat-major.research-brief.generate` checks the settings revision before and after running `etat-major research brief` for the configured project. The shared runner requires exporter `>=0.5.1 <0.6.0` and directs the CLI output to its temporary home. Brief generation runs on demand and bypasses the Discover cache. [`server/project-brief-file.ts`](../../server/project-brief-file.ts) reads the bounded output, and the runner checks its project header before returning the text.

## Where to verify changes

| Change | Checks |
| --- | --- |
| New or changed export fields | The associated schema and recorded fixture, the matching client view model, and the shared RPC contract. |
| Cache, refresh, or settings behavior | [`plugin.test.ts`](../../tests/plugin.test.ts) and [`plugin-discover.test.ts`](../../tests/plugin-discover.test.ts). |
| Process behavior or filesystem validation | [`runner-real.test.ts`](../../tests/runner-real.test.ts), [`validate-exe.test.ts`](../../tests/validate-exe.test.ts), and [`validate-input.test.ts`](../../tests/validate-input.test.ts). |
| Project brief generation and preview | [`project-research-brief.test.ts`](../../tests/project-research-brief.test.ts) and [`project-research-brief-ui.test.ts`](../../tests/project-research-brief-ui.test.ts). |
| Import and execution boundaries | [`guard.test.ts`](../../tests/guard.test.ts) and [`screen-imports.test.ts`](../../tests/screen-imports.test.ts). |
