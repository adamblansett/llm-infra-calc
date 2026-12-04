# Contributing

Contributions updating pricing/specs in `data/models-api.json`, `data/models-open.json`, or `data/gpus.json` are welcome:

1. Include an official pricing/spec reference link in your PR description.
2. Keep zero runtime dependencies so `npx github:adamblansett/llm-infra-calc` stays instant.
3. Run `npm run check && npm test` (note: update expected counts in `test/llm-infra-calc.test.mjs` if adding new presets).
