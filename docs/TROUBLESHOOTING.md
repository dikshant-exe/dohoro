# Troubleshooting

**The app will not start, or says it stopped.**
Another copy may already be running, or something else is using port 47821. Close it and try again. The details are in `server.log` in the data folder (Help → Open data folder).

**"Open Dohoro from its app window, or send its access token."**
You opened the address in an ordinary browser. The desktop app only answers its own window. For scripts and MCP, copy the token from Help → Copy access token and send it as `Authorization: Bearer …`.

**A workflow stops with "Could not find …".**
The website changed. Open the workflow, pick the step, and choose one of the suggested targets, then run again. Nothing was changed on the site.

**A step is marked "uncertain".**
Dohoro could not tell whether the action took effect (for example the connection dropped while saving). It will not do it again on its own. Check the site or the mailbox, then approve or reject.

**A website asks me to sign in again.**
Use Teach → "Sign in first". Sign-ins live in the Dohoro browser, not in your normal one. Settings → Sign out of websites clears them.

**Email will not send.**
Settings → Test sign-in checks your account without sending. Gmail and Yahoo need an app password. Outlook.com, Hotmail and Live addresses do not work: Microsoft requires OAuth, which Dohoro does not have. Settings → Email myself a test sends one message to your own address.

**Settings says passwords are not encrypted.**
Your computer has no secure password store available (some Linux setups), or you are running from the code. Install a Secret Service keyring such as GNOME Keyring, or use the desktop app on Windows or macOS.

**Something went wrong and I need to report it.**
Open the data folder and look at `logs/app.log`. It holds short error lines with passwords and keys removed. Do not post private data in a public issue.

**I restored a backup and nothing changed.**
Restoring finishes the next time Dohoro starts. Quit it completely and open it again. Your earlier data is kept in a `before-restore-…` folder in the data folder.

**Start over.**
Settings → Erase my data.
