# Plugin architecture

État-major owns the workspace records and computes export data. The plugin joins those records in Paseo, generates project research briefs on demand, and prepares task proposals for Git review.

```mermaid
flowchart LR
  Sidebar[État-major sidebar row] --> Screen[Planning, Discover, and Settings]
  Screen --> RPC[Shared settings, export, brief, and review contracts]
  RPC --> Handlers[Daemon RPC handlers and per-view caches]
  Handlers --> Runner[Validated exporter runner]
  Runner --> Exporter[État-major executable]
  Exporter --> Brief[Temporary project brief]
  Brief --> Handlers
  Handlers --> Review[Task proposal and GitHub review adapter]
  Review --> GitHub[GitHub API]
  Review --> Screen
  Exporter --> Records[Workspace and optional evidence recordings]
  Exporter --> Schemas[Planning and Discover schemas]
  Schemas --> Handlers
  Recording[Saved Understand export] --> Handlers
  Handlers --> Views[Sanitized view models and trace joins]
  Views --> Screen
  Screen --> Navigation[Paseo session lookup and navigation]
```

| Boundary | Entry file | Responsibility |
| --- | --- | --- |
| Paseo app | [`index.client.tsx`](../../index.client.tsx) | Registers the footer row and screen. The row shows the active project's name, opens Planning, and displays that project's task summary after Planning loads. |
| Paseo daemon | [`index.server.ts`](../../index.server.ts) | Connects the host-scoped settings and RPC handlers to the exporter runner. |
| Shared | [`shared/contracts.ts`](../../shared/contracts.ts), [`shared/review-contract.ts`](../../shared/review-contract.ts) | Define the export, research brief, and Git review RPCs. [`shared/ids.ts`](../../shared/ids.ts) holds the screen ID and [`shared/version.ts`](../../shared/version.ts) holds the plugin version. |
| Managed installation | [`paseo-plugin.json`](../../paseo-plugin.json) | Declares supported Paseo versions and the production dependency install. [`package.json`](../../package.json) pins the SDK for development. |

- [Client screens and trace](client.md) maps navigation, rendering, and record joins.
- [Exporter and RPCs](exporter.md) maps host validation, cache behavior, and error handling.
- [Security](../../SECURITY.md) describes the trust boundary around the daemon and configured executable.

- [Roadmap](../../ROADMAP.md) and [changelog](../../CHANGELOG.md) track planned work and released behavior.

[CI](../../.github/workflows/ci.yml) installs from the lockfile on Node 22, runs typecheck and tests, and checks package contents. [Harbor fixtures](../../fixtures/README.md) provide synthetic workspace records, recorded exports, and deliberately hostile samples for the parser and renderer tests.
