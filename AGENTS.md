# AGENTS.md

This repository is specified in `knowledge/`. **Before doing anything, read `knowledge/freightcheck_agent_briefing.md` completely**, then the documents it lists for the milestone you are working on.

- Work one milestone at a time, in the order of `knowledge/freightcheck_roadmap.md`. Start with V2-M0.
- Order of authority: ADRs (`knowledge/adr/`), then `freightcheck_data_models.md`, then the spec that owns the topic, then `CONTEXT.md` for terminology.
- Never invent a prompt, field, check id, route, error code, or dependency. Update the spec first.
- Rules decide severity, models read and explain. The ERP is written only through `push_outcome`. Nothing is approved or pushed without an Operator action. Real documents never reach a provider that trains on submitted data. Never commit secrets or real documents.
- Never lower a threshold or skip a test to get green. If a spec is ambiguous or contradicts another, write it in `notes/questions.md` and stop and ask.
- Local checks before you call anything done are listed in the briefing under "After writing code".
