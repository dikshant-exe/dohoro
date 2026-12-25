# Security

Dohoro runs on your computer and can act inside websites you are signed in to, so security reports matter.

**Report a problem privately:** use GitHub's "Report a vulnerability" button on the Security tab of this repository. Please do not post details in a public issue.

Helpful to include: what you did, what you expected, what happened, and your Dohoro version (Settings shows it).

Supported: the latest release only.

What Dohoro already does: nothing leaves your computer unless you set up email or AI; every click that changes something waits for your approval; shared workflows are treated as untrusted; the desktop app needs its own private token. Every request needs that token or a signed-in browser, whether or not you use the desktop app. See `docs/ARCHITECTURE.md`.
