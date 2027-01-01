# Changelog

The full list for every version is in [docs/RELEASE_NOTES.md](docs/RELEASE_NOTES.md).

## 0.9.0 (release candidate, not released)

- Stricter backup and restore, with the same tests on Windows, macOS and Linux.
- Deleting removes downloaded files and teaching recordings.
- Fixed data loss and wrong-send risks in restore, email approvals, CSV reading, run control and saved sign-ins.
- A push to `main` now makes a draft release; nothing is public until you publish it.
- Security fixes: forged approvals in backups, partial sign-in folders, address data in exports, masking of card and one-time codes, deleted text left in the database.
- Windows: force-closing just after the first launch no longer loses the encryption key.
- Windows: quitting no longer loses or skips sign-in files another program is holding; quitting may take up to 45 seconds.
- A damaged database is named and left untouched.
- A saved encryption key that cannot be read is never replaced, and Settings explains how to recover.
- Altered backups: database rebuilt from the app's own layout, unreadable values refused; lower backup memory use.
- The automation browser no longer inherits the vault key or access token; Mac signing is no longer switched off when a certificate is provided.
- Fixes for reopening during shutdown, approvals changed mid-send, parallel imports and MCP run preparation.
- Accessibility fixes, including the first-run agreement.
- Redesigned screens; lower memory use on long lists; Node.js 22.13 or newer from source.
- Not yet checked with real email or AI providers, real websites, desktop MCP clients or installed apps by a person. Installers are unsigned.

## 0.8.6

The current public release. Documentation only; see the release notes for earlier versions.
