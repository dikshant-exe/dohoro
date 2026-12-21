# External verification: what you do, in order

Everything the code can prove by itself has been tested (see `V1_RELEASE_VERIFICATION.md`). These are the checks only you can do, because they need your accounts, your computers or your decision. Each takes a few minutes. Write down "pass" or what went wrong and send it back. **Never paste a password or key into a chat or an issue.**

Use throwaway accounts where you can. Do the checks on the installers built by CI for the pull request (Actions tab, the latest run, "Artifacts").

## A. Install and start (about 10 minutes per computer)
1. Install on a real Windows PC, a Mac, and (if you have one) a Linux PC. Windows and Mac will show a warning because installers are unsigned. That is expected until signing is set up.
2. Open the app. You should see the first-run agreement. Accept it.
3. Run the sample portal demo from the home page. It should finish with every row done.
4. Quit completely, open again. Your workflow and run history should still be there.
5. Uninstall. Check your data folder is left alone (it is yours to delete) and the app is gone.

## B. Email (about 5 minutes)
1. Settings, Email: enter your provider's server details and an app password (not your normal password).
2. "Test sign-in", then "Email myself a test". Check your inbox.
3. Make a draft to yourself, approve it, send. Try to edit it after approving: it should ask for approval again.

## C. AI (about 3 minutes)
Settings, AI: endpoint, model, key. Use "Explain this workflow". It should answer, and a wrong key should show a plain error with no key in it.

## D. A real website (about 15 minutes)
Pick a site you are allowed to automate, with a throwaway login. Sign in through Dohoro's browser, teach a small task, review it, run once, then run a 3-row list. Confirm it stops and asks before anything that changes data. If the site is on a company network (an address like 192.168.x.x or a name without a dot), type its address in the start box when teaching: Dohoro now blocks pages from reaching private addresses unless you entered or allowed them.

## E. An AI agent client (about 10 minutes)
Follow `GUIDE_MCP.md`: make an agent key, add it to your client, ask it to list workflows and prepare (not run) a task. Confirm you see it waiting for your approval.

## F. Chrome and Edge (about 5 minutes)
Run one workflow on a computer with Chrome and one with only Edge.

## G. Signing (needs money and accounts, your decision)
Windows certificate and Apple Developer ID, then the secrets listed in `RELEASE_BLOCKERS.md`. Without them the installers stay unsigned.

## H. Legal and site
Have a lawyer read the terms and privacy pages. Turn on GitHub Pages (Settings, Pages, branch `main`, folder `/docs`) and add the description and topics.

## I. Release
When A to F pass: merge the pull request. Merging to `main` builds and publishes the release by itself.
