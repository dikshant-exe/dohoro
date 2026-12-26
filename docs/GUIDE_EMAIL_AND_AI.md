# Email and AI

Both are optional. Dohoro works fully without either.

## Email

**What it does.** A workflow can prepare one email per record. Emails are only drafts until you approve them. Nothing is sent without approval (Tested).

**Setup.** Settings, Email: SMTP host, port, user, password and a From address. Use an app password if your provider offers one. The password is stored encrypted (see the security guide). Use **Test sign-in** (signs in, sends nothing) and **Email myself a test** (sends one message, only to your own From address, only when you press it). Connection and greeting time out after 15 seconds and idle sockets after 60 seconds.

**Approval is exact.** What you approve is the exact subject, body, recipient and attachment shown. If any of them changes afterwards, the approval no longer applies and you must approve again (Tested). Approval is checked by the server, not just the screen, so the API and MCP cannot skip it (Tested).

**Safety rules built in**
- Recipient addresses are validated. A "do not email" list is honoured. A daily limit applies (default 100, Settings, Safety limits).
- A message is never sent twice. If the outcome of a send is uncertain (for example the connection dropped after the message was handed over), the item is marked **uncertain**, is never retried automatically, and you decide what to do (Tested).
- A message that was mid-send when a backup is restored comes back as uncertain, never as sendable.

**Tested against:** a local test mail server only. **Never tested against a real provider.** Sign-in is SMTP with a password or app password only; there is no OAuth. So **Outlook.com, Hotmail and Live addresses do not work** ([Microsoft requires OAuth2](https://support.microsoft.com/en-us/outlook/pop-imap-and-smtp-settings-for-outlook-com)), and neither do work or school accounts whose administrator has turned password sign-in off.

## AI suggestions

**What it does.** Two optional helpers: draft email wording from a goal and your column names, and explain a recorded workflow in plain words with a list of risks. (Column-to-input suggestions are not AI; they are matched by fixed rules on this computer.) You can use any service that speaks the OpenAI chat-completions format (a hosted provider or a local server).

**What is sent.** Only names and structure (a goal you type, column names, step labels and input names). Typed values, CSV rows, passwords and files are not sent. Settings shows the address your key is sent to.

**What cannot happen.** AI replies are treated as untrusted data: they are checked against a strict schema, shown to you, and nothing runs because of them. The AI cannot approve, send, run or change anything on its own. Redirects are refused so your key cannot be carried to another address. Calls time out after 60 seconds. There are no automatic retries; if a call fails you get a plain message and can try again.

**Tested against:** a stand-in server that imitates the format. **Never tested against a real AI provider or a local model.** Compatibility with any particular provider or model is not claimed.
