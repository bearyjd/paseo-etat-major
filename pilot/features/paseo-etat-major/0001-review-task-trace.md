---
id: 0001
project: paseo-etat-major
title: Review task rationale and evidence
status: planned
outcome: Navigate from a real task to its decision and cited research, then back to the task.
research: [research:0001]
decisions: [decision:0001]
milestones: [milestone:paseo-etat-major/m1]
tasks: [task:paseo-etat-major/0012]
acceptance:
  - id: a1
    text: A reviewer follows the task and decision in both directions on a real project.
architecture:
  - ref: component:paseo-etat-major/client.planning
    relation: modifies
  - ref: component:paseo-etat-major/shared.contracts
    relation: uses
---
