---
status: accepted
---

# A mobile-first web app, no native app

ForteFamily is one web app that each Member pins to their iPhone's home screen, and every screen is designed for a phone first. Pinned web apps on iOS 16.4 and later receive push notifications, so a native app adds nothing the Family needs but Apple Health.

## Considered options

- **A native iPhone app (Expo or Swift).** It is the only way to read Apple Health (HealthKit) directly, but it costs an Apple developer account and a second client to build and keep up.

## Consequences

Apple Watch data reaches ForteFamily through Health Auto Export, an iPhone app that sends Apple Health data to a web address. Its sending is a paid Premium feature on each iPhone, runs on a best-effort schedule and only after the phone has been unlocked, so a day's data can arrive late. If the Family's Health needs outgrow it, a native app that only reads Apple Health can be added beside the web app.
