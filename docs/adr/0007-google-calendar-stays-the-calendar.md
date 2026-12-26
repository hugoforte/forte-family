---
status: accepted
---

# Google Calendar stays the calendar

The Family's Google Calendar remains where its Events live. ForteFamily reads and writes it through its Connector and shows Events beside Tasks, but it never keeps an Event as its own record.

## Consequences

- Replaced by [ADR-0013](0013-the-app-decides-who-sees-a-calendar.md): Events follow Google's sharing, not ForteFamily's Private and Shared rules, so a Private record such as a Visit becomes an Event only when its Owner chooses.
- Replaced by [ADR-0013](0013-the-app-decides-who-sees-a-calendar.md): Calendar access is a sensitive scope at Google. Each family registers its own Google OAuth app and publishes it, since an app in testing mode loses its sign-in after seven days; an unverified app shows Google's warning screen and has a cap on how many people may sign in, which a family stays well under. The deploy guide must say so.
- Google's push notifications for a calendar expire, so the Connector also re-reads the calendar on a timer.
