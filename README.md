# Voipify

A mobile-first internet calling application built with Next.js, TypeScript, Tailwind CSS, and WebRTC. The local development and test workflow requires no paid API account. Hosted deployments and telephone-network calls are optional and can incur costs.

## Quick start

```bash
npm install
cp .env.example .env.local
npm test
npm run dev
```

Open http://localhost:3000. Before using authentication, set `JWT_SECRET` to a unique random value of at least 32 characters. The server refuses to create or verify tokens if the value is absent or too short. Never commit `.env.local` or real credentials.

## Current capabilities

- App-to-app audio calling uses WebRTC and the app's signaling server.
- The dialer validates telephone numbers, but outbound PSTN calls are disabled by default. Real carrier calls require paid telephony service and may involve regulatory obligations.
- The app can use local file persistence or PostgreSQL. Local files are not durable hosted storage.
- Hosted deployment files are optional. Free tiers have limits and do not guarantee continuous production availability.

## Documentation

- [Architecture](docs/ARCHITECTURE.md)
- [Deployment guide](docs/DEPLOYMENT_GUIDE.md)
- [Security and TURN](docs/SECURITY_AND_TURN.md)
- [Telephony and budget analysis](docs/TELEPHONY_AND_BUDGET_ANALYSIS.md)
- [Costs and hosted service boundaries](docs/COSTS_AND_SERVICES.md)
- [Contributing](CONTRIBUTING.md)
- [Security reporting](SECURITY.md)

## License

Voipify is released under the [MIT License](LICENSE). Third-party packages retain their own licenses.
