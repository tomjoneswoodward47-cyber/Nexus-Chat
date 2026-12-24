# Contributing to Nexus Chat

Thanks for taking the time to contribute. Nexus Chat is free and open source,
and it is distributed to Android through its own GitHub Releases rather than a
paid store channel, so the build stays reproducible without any paid account.

## Ways to help

- Report a bug or a layout problem with a clear reproduction.
- Propose a change in an issue before opening a large pull request.
- Improve docs, accessibility or translations.

## Local setup

```sh
npm ci
cp .env.example .env.local   # fill in your own Supabase values
npm run dev
```

Copy the variable *names* from [`.env.example`](.env.example); never commit real
values. `.env.local` is gitignored.

## Before opening a pull request

Run the same checks CI runs:

```sh
npm run lint                     # eslint + the AGENTS.md architecture rules
node --test tests/*.test.mjs     # unit tests
npm run build                    # production build
```

On Windows PowerShell, run the tests with an explicit file glob (the shell does
not expand `*.mjs`) and, for the suites that keep the event loop alive, add
`--test-force-exit`:

```powershell
node --test --test-force-exit tests/appUpdate.test.mjs tests/apkReleaseHardening.test.mjs
```

## Architecture rules (enforced)

These rules are checked by `npm run lint` and must keep holding:

1. The app is free — no payment processing, billing, checkout or in-app purchase.
2. User-generated content stays reportable and blockable.
3. `VITE_AUTH_PROVIDER` stays `supabase` until the Appwrite gateway migration is complete.
4. The service-role key never proxies user data from the browser.

## Release signing

Release builds are signed with a keystore that is **not** in the repository. See
[SECURITY_SIGNING.md](SECURITY_SIGNING.md) for how it is generated, stored and
backed up. Never commit a keystore, `key.properties`, or any password.

## Commit and pull-request style

- Keep the change focused; one concern per pull request.
- Describe the *why* in the message, not just the *what*.
- Reference the issue you are fixing.

By contributing you agree that your contributions are licensed under the
project's [MIT License](LICENSE).
