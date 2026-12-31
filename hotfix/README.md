`0.8.6-key-loss.patch` is the smallest change that stops the published 0.8.6 losing its encryption key on
Windows (see `docs/SECURITY_AUDIT.md`). It applies to the `v0.8.6` tag with `git apply`. It does not repair a
computer where the key is already gone, and it has none of the other fixes on this branch. The `Quit loop`
workflow builds and tests it. Nothing from it has been released.
