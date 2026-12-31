# Contributing to Nadi

Thanks for helping build Arabic-first gym and club tooling.

## Ground rules

- **Never commit real member data.** No real names, phone numbers, health measurements, attendance records, screenshots of real gyms, production databases, or `.env` files. Demo/seed data must be clearly fictional.
- Keep the domain engine (`server/src/domain.ts`) pure and dependency-free; new business rules belong there with unit tests.
- Money is always integer minor units. Every tenant query must be scoped by `gym_id`.
- Notifications stay log-only unless a real WhatsApp/SMS provider integration is reviewed end-to-end — never claim a message was sent when it was only logged.
- Arabic-first UI: new strings in Arabic, RTL-safe layout, and update `README.ar.md` when features change.
- Member health data (weight/BMI) is sensitive: never log it, never expose it in the portal to anyone but the member, and keep BMI framed as a rough indicator.

## Development

```bash
npm install
npm run dev
npm run typecheck
npm test
npm run build
```

All three gates (typecheck, tests, build) must pass. Add tests for new domain rules and API behavior, including tenant-isolation cases for new endpoints.

## Pull requests

Small, focused PRs with a clear description of the gym problem being solved. By contributing you agree your work is licensed under MIT.
