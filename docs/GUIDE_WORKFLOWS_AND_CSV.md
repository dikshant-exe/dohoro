# Workflows and CSV files

Status key: **Tested** = covered by an automated test in this repository. **Not verified** = written but never exercised against the real thing.

## Teach, review, run

1. **Teach a task** (sidebar). Do the task once in the recording window. Dohoro watches clicks, typed values, selections, navigation and file choices. It never records passwords, session cookies or authorization headers, and password, card and one-time-code fields are masked (Tested). A secret typed into an ordinary-looking field is recorded, so check the steps.
2. Dohoro turns the recording into steps you can read: open a page, click, fill, choose, attach, extract, drag, wait, download. Anything it cannot describe is listed as unsupported instead of being guessed (Tested).
3. **Review the workflow.** Rename, reorder, delete or edit steps, set the sites it may visit, and mark steps that need your approval. A workflow must be marked reviewed before it can run. Editing a reviewed workflow asks for review again (Tested).
4. **Run it once** with typed values, or **run it for a list** with a CSV file.

## Values and placeholders

A value that changes from record to record is written `{{name}}` (letters, digits, `_` and `.`). Example: `Open the record for {{client_name}}`. If a record has no value for a placeholder, that record stops with a plain message naming the missing value. Nothing is guessed or left blank silently (Tested). Templates are filled in by plain text replacement only. No code is ever evaluated.

## CSV files

- Save the file as UTF-8 (in Excel: "CSV UTF-8"). Other encodings are refused rather than read wrongly. A file may have up to 200 columns and 10,000 lines.
- The first row is the header. Quoted fields, commas and line breaks inside quotes, and a leading byte-order mark are handled (Tested).
- Dohoro suggests which column fills which input (email-like columns to email inputs, matching names otherwise). You can change every choice or use a fixed value instead of a column.
- **Check before running** looks at every row and reports: missing columns, empty required values, badly formed email addresses, attachments that cannot be found, and duplicate rows. Rows with problems are listed with the row number and a plain explanation. They are never dropped silently (Tested).
- Limit: 500 rows at a time by default (Settings, Safety limits, up to 5000). A larger file is refused with the row count (Tested).
- Each row runs as its own item with its own status, history and outputs. A failed row does not stop the others from being recorded, and you can rerun one row or a chosen set of rows from the run page (Tested).

## What happens when something goes wrong

- Dohoro stops at the step that failed and says which step, what it expected, and what it found (page title, address, visible controls).
- A step that did nothing (element not found, or the page asked for a human check) is safe to retry. A step whose outcome is unknown is never retried automatically (Tested).
- If the app is closed or crashes during a run, the run is marked interrupted at the next start. Nothing is repeated on its own (Tested at database level; not tested by killing a real installed app).
- Dohoro does not try to get past CAPTCHAs or other human checks. It stops and tells you.

## Export and import

Workflows export as a package without credentials, private sign-in state or run data. Imported packages are validated like any untrusted file: unknown or dangerous content is rejected, imported steps that act on the world need approval, and an imported workflow always needs a fresh review (Tested).

Addresses lose what follows `?` or `#` on export, except `{{placeholders}}` and `#/` routes (Tested). Step labels, the rest of the address and fixed text you kept are exported, so read a package before you share it.

## Known limits

- The recorder and end-to-end tests were exercised against the built-in sample portal and small local test sites. **Real public websites have not been tested.** Sites that change often, use unusual widgets, or block automation may not work.
- Frames from other sites, shadow-DOM-heavy widgets, and CAPTCHAs are unsupported.
- Only Chromium-family browsers are used (Chrome, then Edge, then the bundled Chromium).
