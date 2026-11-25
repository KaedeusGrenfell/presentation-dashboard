# Security Policy

## Supported versions

Only the latest released version receives fixes. The project is pre-1.0.

| Version | Supported |
|---|---|
| 0.5.x (latest) | Yes |
| < 0.5 | No |

## Reporting a vulnerability

Please do not open a public issue for a security problem. Report it privately
to the maintainer instead:

- Use the host's private reporting feature if one is enabled (for example a
  private security advisory on GitHub, or a private issue on Bitbucket).
- Otherwise contact the maintainer, David Earp, at: **ghsupport@ct.gs**

Include the version, your operating system, and steps to reproduce. You can
expect an acknowledgement, but this is a volunteer project and no response time
is guaranteed.

## Security model and known limits

- The app is **read-only against Companion**. It only issues HTTP `GET`
  requests (`/api/connections` and `/api/variable/<label>/<name>/value`) and
  never writes values back or triggers buttons.
- Communication with Companion uses plain **HTTP**. The app has **no
  authentication and no TLS**: it sends no credentials, and traffic on the
  network can be read by others on the same network. Use it on a trusted
  production LAN only, and do not expose the Companion HTTP port to the internet.
- The only data stored locally is the configuration (Companion host, cards,
  output settings) in the Electron `userData` directory. No secrets are stored.
- The Windows portable build is **unsigned**, so Windows SmartScreen may warn
  when you run it.
