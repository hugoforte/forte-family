---
status: accepted
---

# WorkOS AuthKit for sign-in

Members sign in through WorkOS AuthKit, one AuthKit application per deployment, with passkeys and two-factor sign-in. Outside AI clients sign in over OAuth as the Member they act for, so an outside Agent never holds a long-lived key and sees only what its Member may see.

## Consequences

AuthKit signs in by email, so every Member, each Child included, needs an email address. WorkOS's terms bar sensitive personal data, so only identity data goes to WorkOS; no Health record does.
