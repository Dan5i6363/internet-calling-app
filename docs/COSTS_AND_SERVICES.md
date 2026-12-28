# Cost and service boundaries

## Default local workflow

Voipify can be developed and tested locally with open-source software and no paid API account. Local storage uses files; real PSTN calls are disabled. Local development still uses electricity and internet access, and a publicly reachable deployment may require a domain, server, bandwidth, or TURN relay.

## Optional hosted services

- **Render:** The current free web service can sleep after 15 minutes without traffic, takes about a minute to wake, and has an ephemeral filesystem. Do not use local file storage as durable hosted data. Free Postgres instances expire after 30 days. See [Render's free service limits](https://render.com/docs/free).
- **Neon:** Its Free plan is currently $0 with per-project compute, storage, branch, and egress limits. Exceeding some limits suspends compute or blocks storage growth. Its client libraries are open-source; the managed database is a hosted service with provider-specific limits. See [Neon plans](https://neon.com/docs/introduction/plans).
- **PSTN calling:** Twilio and other carriers are optional and charge for telephone-network calls. Twilio currently lists India outbound mobile calls at $0.0496/min and local calls at $0.0699/min, before any applicable taxes or additional charges. Rates and compliance requirements can change; check the provider before enabling calls. See [Twilio India voice pricing](https://www.twilio.com/en-us/voice/pricing/in).
- **TURN:** Coturn is open-source and can be self-hosted. A public relay still needs reliable compute, bandwidth, and secure credential management; hosted relay services may charge.

No hosted provider, paid API, PSTN carrier, or paid subscription is required for the local test workflow. Free-tier hosting has limits and should not be described as permanently free production infrastructure.
