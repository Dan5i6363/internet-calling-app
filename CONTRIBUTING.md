# Contributing

Thanks for helping improve Voipify. Keep changes focused and include tests for security-sensitive behavior, call-state transitions, and user-visible errors.

## Development setup

Use a supported Node.js LTS release, copy `.env.example` to `.env.local`, and set a fresh random `JWT_SECRET` with at least 32 characters. Do not commit environment files, call logs, database files, credentials, or real contact data.

```sh
npm ci
npm test
npm run build
```

Real PSTN calling is disabled by default. Do not enable it without a paid carrier account, compliance review, explicit cost controls, and tests proving the intended behavior.

## Pull requests

- Explain the user-visible behavior and security impact.
- Add or update automated tests.
- Report which checks passed and any unavailable physical-device or hosted-service testing.
- Preserve third-party license notices and identify any new dependency or hosted service.
