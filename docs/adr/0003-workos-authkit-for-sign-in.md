---
status: accepted
---

# WorkOS AuthKit for sign-in

Members sign in through WorkOS AuthKit, one AuthKit application per deployment, with passkeys and two-factor sign-in. Outside AI clients sign in over OAuth as the Member they act for, so an outside Agent never holds a long-lived key and sees only what its Member may see.

## Consequences

AuthKit signs in by email, so every Member, each Child included, needs an email address. WorkOS's terms bar sensitive personal data, so only identity data goes to WorkOS; no Health record does.

A Parent adding a Member is what lets a person in, so a production deployment can turn AuthKit's sign-up off. AuthKit then lets in only an address that has a WorkOS user, so the app makes one for each Member a Parent adds, sending the email address and nothing else. The Member is added first and the user made right after, outside the mutation: when WorkOS fails, the Member stays, Parents are told, and trying again is safe. The app never deletes a WorkOS user: a removed Member's still signs in to AuthKit, and opens nothing of the Family's.
