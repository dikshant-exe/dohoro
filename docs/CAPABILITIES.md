# What works and what does not

| Capability | State | Notes |
| --- | --- | --- |
| Record and repeat: open page, click, type, choose, tick, press Enter, upload a file | Works | Tested on the sample portal and a small test website |
| Websites that need a login | Works in principle | A saved browser profile keeps you signed in; not tested against a live site |
| Approval before save / send / pay / delete on real websites | Works | Guessed from the button's words; check the steps before running a list |
| CSV batch, one row at a time | Works | |
| Pause, resume, repair, no repeat of an unclear action | Works | |
| Real email over SMTP, with attachments | Works | Tested with a local test server only |
| AI drafting and workflow explanation | Works | Tested with a stand-in service only; optional |
| Import / export, MCP | Works | |
| Email password and AI key encrypted with the OS secure store | Works in the desktop app | Windows, macOS Keychain, Linux Secret Service. Run from code, or Linux without a keyring: not encrypted, and Settings says so. Not yet tested on a real Windows or Mac keychain |
| Website sign-ins encrypted on disk while the browser is closed | Works in the desktop app; tested with a real browser session and a test key | Readable while the browser is open or after a crash until restart. Not tested with a real OS keychain. Not encrypted without a secure store |
| Download size cap and blocked program file types | Works; tested against a local test server | Size is checked while saving, not before |
| Late-loading pages, scrolling, alerts, confirm dialogs, new-tab links, script pop-ups | Works; tested in a real browser against a local test page | Confirm dialogs are cancelled and reported, never answered. Pop-ups are closed. One tab only |
| Frames on the same site, tables and lists as data | Works; tested | Frames from other sites are never touched. Simple tables only (no merged cells), 200 rows at most |
| Captcha detection | Works for common ones; tested | Dohoro stops and tells you; it never solves them |
| Drag and drop | Works for standard drag and drop; tested | Added by hand in the editor, not recorded. Always asks first by default. Some custom drag libraries may not respond |
| Stops if a click leaves the allowed sites | Works; tested | Sign-in pages on another site must be added to the workflow's allowed sites |
| Safety limits: emails per day, rows per file | Works; tested | One number for all providers. Edit in Settings |
| Outside agents (MCP): own key per agent, own permissions, calls logged by name | Works; tested | Keys work for the agent endpoint only. Tested with the official MCP SDK client, not with a desktop assistant |
| Backup and restore (workflows, history, emails, uploaded files) | Works; tested | No passwords or sign-ins in a backup. Restore applies after a restart. Not tried across versions or on a real installed app |
| Matching the portal's sample invoices to drafts | Sample portal only | |
| Frames from other sites, working across several tabs, solving captchas | Not supported | |
| Download, transform, template steps | Partial | In the format; the recorder does not create them |
| Repeat a workflow daily or weekly | Works | Only while the app is open; steps that ask first still wait |
| Erase all saved data | Works | Settings |
| Signed installers, automatic updates | Not built | |
