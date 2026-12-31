# Security Policy

## Reporting a vulnerability

Please report security issues privately to the FutureMind Technologies maintainers (open a minimal issue asking for a private channel — do not post exploit details, credentials, or real member data publicly). We will acknowledge, investigate, and credit reporters who wish to be named.

## Deployment hardening

- Set a long random `JWT_SECRET` in production; the built-in default is for local development only.
- Disable the fictional demo seed (`SEED_DEMO=0`) or change the demo password before exposing an instance.
- Serve behind HTTPS (reverse proxy) — tokens, member phone numbers and portal codes must never travel over plain HTTP on the public internet.
- Back up the SQLite database file (`DB_PATH`) regularly; it contains members' names, phones, payments and body measurements. Treat backups as sensitive personal and health data.
- Keep Node.js updated (≥22.5 required).

## Scope notes

Nadi stores member contact, membership, payment, attendance and body-measurement data. The public member portal requires both the phone number and the member code, returns generic errors, is rate-limited, and never includes other members' data. The check-in QR encodes the member code — an identifier, not a secret — so physical card handling still matters. Notifications are log-only; no messages are sent by the software.
