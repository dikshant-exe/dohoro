# Security

Dohoro runs on your computer and can act inside websites you are signed in to, so security reports matter.

**Report a problem privately:** use GitHub's "Report a vulnerability" button on the Security tab of this repository. **Private reporting is not switched on yet** (checked 2026-12-27), so the button is missing: open an issue that asks for a private contact and says **nothing** about the problem itself. Please do not post details in a public issue.

Helpful to include: what you did, what you expected, what happened, and your Dohoro version (Settings shows it).

**Owner, to switch it on:** on GitHub open this repository, **Settings**, then in the **Security** group of the sidebar **Advanced Security**, and beside **Private vulnerability reporting** press **Enable** ([GitHub's instructions](https://docs.github.com/en/code-security/how-tos/report-and-fix-vulnerabilities/configure-vulnerability-reporting/configure-for-a-repository)). Then remove this paragraph and the sentence above that says it is off.

Supported: the latest release only.

What Dohoro already does: nothing leaves your computer unless you set up email or AI; every click that changes something waits for your approval; shared workflows are treated as untrusted; the desktop app needs its own private token. Every request needs that token or a signed-in browser, whether or not you use the desktop app. See `docs/ARCHITECTURE.md`.

**Know the limits.** Installers are unsigned. The database and backups are not encrypted. Website sign-ins are readable on disk while the automation browser is open. Deleting a run or workflow removes its data from the database and its downloaded files, but cannot promise that nothing is recoverable from the disk itself. On some Linux systems the AppImage runs without Electron's sandbox. There is no sign-out button: in the source version, delete the `access-token` file in the data folder and restart to sign everyone out; remove agent keys in Settings. There has been no independent penetration test. Details: `docs/SECURITY_AUDIT.md`.
