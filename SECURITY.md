# Security policy

Do not report vulnerabilities in public issues. Contact the repository owner through the GitHub profile and include a minimal reproduction, affected commit, impact, and any safe mitigation. Do not include real user credentials, private call logs, phone numbers, or other personal data.

Voipify requires a unique `JWT_SECRET` of at least 32 characters. Generate it locally or in the hosting provider's secret manager; never paste it into issues, pull requests, logs, or committed configuration. Rotate it after suspected exposure, which invalidates existing sessions.

Real PSTN calls are disabled by default. Security reports involving carrier charges or telecom compliance should state whether a paid provider was enabled.
