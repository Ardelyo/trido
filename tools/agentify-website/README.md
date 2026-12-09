# agentify-website tooling (vendored)

Build and check scripts from the Open Agentic Web challenge's
[agentify-website skill](https://github.com/cognizant-ai-labs/agentic-web/tree/main/skills/agentify-website),
Apache-2.0 (see LICENSE). `runtime/` here is the same copy as `public/runtime/`, which the
scripts import. Do not edit; re-copy from the skill to update.

- `npm run agentic:build`: builds `public/trido_classroom.network.json` and the discovery files.
- `npm run agentic:check`: the same checks without writing.
- `npm run agentic:test`: runtime checks with a scripted model (`tests/agentic/network.check.mjs`).
