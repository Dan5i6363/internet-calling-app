# Optional hosted deployment

Voipify can be built and tested locally without a hosted service. Public hosting, durable storage, bandwidth, domain names, and TURN relay capacity may require paid infrastructure. Provider free tiers have limits and can change.

## Required configuration

Set the following values in the host dashboard. Do not commit real values.

| Variable | Requirement |
| --- | --- |
| `JWT_SECRET` | Unique random value with at least 32 characters. The app fails closed when missing or too short. |
| `NODE_ENV` | Set to `production` for a production build. |
| `DATABASE_URL` | Optional PostgreSQL connection string. Local file persistence is not durable on ephemeral hosts. |
| `ENABLE_REAL_PSTN_CALLS` | Keep `false` unless paid carrier integration and required compliance are configured. |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_PHONE_NUMBER` | Optional paid telephony configuration; leave unset for local no-cost mode. |

## Render

The repository includes Render configuration. Connect the existing GitHub repository, select its Blueprint, and configure the environment variables above. Free web services sleep after inactivity, use ephemeral filesystems, and have monthly usage limits. Free Postgres instances expire. Check [Render's current free service documentation](https://render.com/docs/free) before deployment.

## Vercel

Vercel can host Next.js web and serverless routes. The app also uses persistent WebSocket signaling; verify that the chosen deployment supports that server process, or deploy signaling separately. The free plan has usage and feature limits. Check the provider's current documentation.

## Networking and calling costs

Public STUN endpoints may help establish direct WebRTC connections. Some networks require a TURN relay. Coturn is open source and can be self-hosted, but the server and bandwidth are not necessarily free. PSTN calling requires a carrier account and incurs per-call charges; it is disabled by default.

See [cost and hosted service boundaries](COSTS_AND_SERVICES.md) for the local no-paid workflow and optional service costs.
