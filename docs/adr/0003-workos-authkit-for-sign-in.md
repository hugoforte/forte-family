---
status: accepted
---

# WorkOS AuthKit for sign-in

Members sign in through WorkOS AuthKit, one AuthKit application per deployment. Its free plan includes passkeys and two-factor sign-in, and it signs in outside AI clients over OAuth as the Member they act for, so an outside Agent never holds a long-lived key and sees only what its Member may see.

## Considered options

- **Clerk**, which the maintainer's other Convex project uses. Its free plan has no passkeys or two-factor sign-in, and its terms bar data on people under 16 without verifiable parental consent; this Family has two Children.
- **Convex Auth.** Still beta, and its setup tool does not support self-hosted Convex.
- **Supabase Auth or Better Auth.** Supabase's passkeys and its MCP sign-in were still beta; Better Auth's MCP plugin does not work with its Convex integration.

## Consequences

AuthKit signs in by email, so every Member, each Child included, needs an email address. WorkOS's terms bar sensitive personal data, so only identity data goes to WorkOS; no Health record does.
