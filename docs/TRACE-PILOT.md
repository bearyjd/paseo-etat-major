# Trace pilot

Run the pilot with a maintainer and a second reviewer on the same real project. Use two comparable task cases per reviewer so the second run does not depend on remembering the first answer. Keep answer keys and project details in the team's own workspace.

## Set up the cases

1. Use the [Paseo État-major pilot workspace](../pilot/README.md) and its recorded GitHub data, or configure the released plugin with another real project and a current PR recording. [Deployment setup](../README.md#deployment-host)
2. Pick two tasks with a linked feature, a decision that cites a finding, and an outstanding acceptance item. Include cases that expose a rejected alternative, a missing citation, and a merged PR that still awaits human acceptance. Confirm the expected answers from the underlying records before timing anyone.
3. Record the Paseo client and daemon versions, plugin tag, exporter version, and recording age. Check the task-to-decision round trip on the web and the native phone app before comparing times.

## Run and score the pilot

Give each reviewer only the starting task. Ask them to identify why it was chosen, show the strongest delivery evidence, and name what still needs human acceptance. In the plugin, they can navigate from the task to **Why this task**, open the matching decision, and return through **Delivery**. Ask one reviewer to start with their current workflow and the other to start with the plugin.

| Reviewer | Current workflow time | Plugin time | Correct answers | Evidence misread or navigation issue |
| --- | --- | --- | --- | --- |
| Maintainer | | | | |
| Second reviewer | | | | |

The proposed pass condition is three correct answers from each reviewer, at least 30% lower median time in the plugin, and no case where missing evidence or a merged PR is counted as human acceptance. Record the first screen or label that caused any misread. [Roadmap](../ROADMAP.md#pilot-and-decision-criteria)

## Pilot readiness

The active installation of plugin `v0.1.0` is configured for the Paseo État-major pilot. Both daemon RPCs returned the selected real project, including two decisions and two tasks in Review. Each task links to a merged PR and has unverified human acceptance. The synthetic Harbor rehearsal covered a rejected decision with a missing citation. Real-project timing and native phone acceptance still need reviewer results.
