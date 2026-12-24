# Paseo État-major trace pilot workspace

The project ID is `paseo-etat-major`. This snapshot uses the plugin's actual trace and public-release work. The intent records summarize public decisions and PRs for the pilot. The PR recording preserves GitHub's merge and check fields and adds local `Task:` links. The local association does not edit the original PRs.

The trace feature also names two declared code components. Their summaries are marked AI-generated and unreviewed.
To preview recorded coverage, set **Understand recording** to the absolute path of
[`understand.json`](understand.json). It records the source at the public plugin tag `v0.3.0`
(`d285b790fc7c9c81bd774e86234664ef3edb265a`). A pinned Floorplan v0.11.0 scan and build ran on a
disposable `git archive` of that commit, then État-major v0.3.0 exported Understand with that commit
as both the source and Floorplan revision. The Floorplan inputs name the nodes in the
[capture description](../fixtures/README.md#exportspilot-understandjson-recorded). Trail was omitted.

Use this directory as the workspace and `prs.json` here as the recorded pull request file. To show that both tasks shipped in v0.1.0, also set [`releases.json`](releases.json) as **Releases file** and a clone of this repository, with its tags, as **Repository folder**. Start reviewers from either task. Both PRs are merged and both tasks are awaiting the pilot's human acceptance. The [pilot runbook](../docs/TRACE-PILOT.md) describes the comparison.

Use the [current deployment guide](../README.md#deployment-host) to install the plugin and exporter for a new run. The versions above describe the recordings in this directory. The [research-to-roadmap pilot](../docs/TRACE-PILOT.md#run-the-research-to-roadmap-pilot) is a separate exercise and uses the v0.9.0 brief workflow.
