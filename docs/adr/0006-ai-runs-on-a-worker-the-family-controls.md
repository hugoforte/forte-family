---
status: accepted
---

# AI runs on a worker the Family controls

The backend never calls a model itself. It queues AI work (reading documents, writing Transcripts and Decisions, planning Meals, answering Members) and a worker on a machine the Family controls takes each piece, runs it and writes the result back. The worker only dials out, so nothing has to reach into the Family's home network. It talks to any OpenAI-compatible endpoint, a local model or a cloud one, chosen per kind of work, and to a speech-to-text endpoint for Meeting recordings. The first Family already runs models and speech-to-text at home, so this keeps the running cost near zero.

## Considered options

- **Call a cloud model from the backend.** Simpler, but every call costs money, and the Family's data leaves for a provider without the Family choosing it.

## Consequences

- Each piece of AI work carries only data the Member it acts for may see, and the worker's credential can only take queued work and write its results; it reads nothing else.
- Health data goes to a cloud model only for the kinds of work the Family has set to a cloud model; the default is a local one.
- While the worker's machine is off, AI work waits; everything else in the app keeps working, and the app says that work is waiting. Another family can run the worker anywhere, pointed at the endpoints they choose.
