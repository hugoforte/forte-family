---
status: accepted
---

# Outside services plug in as Connectors

ForteFamily reaches every outside service through a Connector: a plugin, in its own folder, that implements one interface. A Connector declares the Areas and records it reads or writes, how a Member signs in to the service, and how its data arrives (on a timer, or sent by the service to a web address). The core runs it, keeps its sign-in and checks Access on everything it writes, but never names a service. A deployment turns on the Connectors its Family uses, and a new service is a new Connector with no change to the core. Google Calendar, Oura, Withings and Health Auto Export are Connectors like any other.

## Consequences

- A Connector writes through the same backend functions as a Member, so Access, Private and Shared hold for its data.
- A Connector's stored sign-in, a token or a password, is encrypted, and only that Connector reads it.
- A Connector that fails fails alone: its Connection shows the error, and the rest of the app keeps working.
