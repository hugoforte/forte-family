---
status: accepted
---

# AI runs on a worker the Family controls

The backend never calls a model itself. It queues AI work (reading documents, writing Meeting records, planning Meals, answering Members) as jobs, and a worker on a machine the Family controls takes each job, runs it and writes the result back. The worker only dials out, so nothing has to reach into the Family's home network. It talks to any OpenAI-compatible endpoint, a local model or a cloud one, chosen per kind of job, and to a speech-to-text endpoint for Meeting recordings. The first family already runs its models and speech-to-text at home, so this keeps the running cost near zero.

## Considered options

- **Call a cloud model from the backend.** Simpler, but every job costs money, and the Family's data leaves for a provider on every call.

## Consequences

While the worker's machine is off, AI jobs wait; everything else in the app keeps working, and the app says that a job is waiting. Another family can run the worker anywhere, pointed at the endpoints they choose.
