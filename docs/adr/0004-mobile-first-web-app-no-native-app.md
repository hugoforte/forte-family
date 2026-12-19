---
status: accepted
---

# A mobile-first web app, no native app

ForteFamily is one web app (React, Vite and Tailwind, hosted on Vercel) that each Member pins to their iPhone's home screen, and every screen is designed for a phone first. Pinned web apps on iOS 16.4 and later receive push notifications, so a native app adds nothing the Family needs but Apple Health.

## Considered options

- **A native iPhone app (Expo or Swift).** It is the only way to read Apple Health (HealthKit) directly, but it costs an Apple developer account and a second client to build and keep up.

## Consequences

Apple Watch data reaches ForteFamily through Health Auto Export, an iPhone app that sends Apple Health data to a web address every day. If the Family's Health needs ever outgrow it, a native app that only reads Apple Health can be added beside the web app.
