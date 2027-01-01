# Checklist

Feature history. For the current release state see `ACCEPTANCE.md`.

- [x] Workflow schema, persistence, interpreter
- [x] Sample portal and simulated mailbox
- [x] Recording: in-app and Chrome extension
- [x] Compile into a parameterised workflow
- [x] Single and batch runs, review inbox
- [x] Run history, interruption recovery, repair
- [x] Workflow packages (two runnable examples in `examples/`) and MCP interface
- [x] Tests for MCP and package import/export
- [x] Real email over SMTP (tested with a local test server only)
- [x] AI-assisted suggestions (tested with a stand-in only)
- [x] Real websites with sign-in (tested on a small local test site only)
- [x] Repeat on a schedule, erase my data, terms and privacy
- [ ] Tested against a real mail provider, a real AI provider and a public website
- [x] Email password and AI key encrypted with the operating system's secure store (desktop app; not yet tested on real Windows or Mac)
- [x] Website sign-ins encrypted while the browser is closed (plain on disk while it is open, and after a crash until the next start)
- [x] Backup and restore, agent keys with permissions and an activity log, daily email and row limits, accessibility scan, checksums and a software bill of materials on every release
- [ ] Signed installers and automatic updates
