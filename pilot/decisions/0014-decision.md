---
id: '0014'
question: 'Should we build this: Faster scans on large subnets?'
status: approved
decided_on: 2026-12-26
decided_by: human
decided_name: Ada Example
chosen: Show each host as soon as it answers, and leave the scan itself alone.
rationale: Users report slow scans on large networks.
alternatives:
- option: Scan hosts in parallel
  why_not: It can flood a home router.
evidence:
- research:0007#f1
features:
- feature:netlens/0040
advice:
  provenance: ai-generated
  recommendation: change
  against:
  - Only one thread reports this, and nobody could open it.
  - The five-second target is not measured on any real network.
  changed: The faster scan was cut. Showing results as they arrive gives most of the
    benefit for less work.
  would_change: A measurement showing that the first host takes more than five seconds
    to answer.
  checks:
  - finding: research:0007#f1
    result: supported
    checked_by: person
---
