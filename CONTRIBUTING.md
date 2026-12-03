# Contributing to egomemo

Thanks for trying egomemo. Bug reports, documentation fixes, and small improvements are welcome. Please use English for issues and pull requests so everyone can follow the discussion.

## Report a bug or suggest a change

Search [existing issues](https://github.com/seiyaosawa/egomemo-oss/issues) first. For a bug, include:

- Your egomemo and macOS versions.
- The steps to reproduce it, what you expected, and what happened instead.
- A small sample file or screenshot if it helps. Use a sample note rather than sharing personal notes, work documents, or credentials.

For a feature request, describe what you were trying to do and what got in the way. If you want to make a large change or change existing behavior, open an issue first so we can discuss it. Small fixes can go straight to a pull request.

## Submit a pull request

Fork the repository and create a branch from `main`. Use the [development guide](docs/guide.md#build-from-source) for setup. To start the development app, run `pnpm dev`.

Before opening a PR for a code change, run:

```sh
pnpm typecheck
pnpm lint
pnpm test
```

For interface changes, also run the relevant `pnpm test:e2e` tests if you can, or describe what you checked manually on macOS. For documentation-only changes, preview the Markdown and check its links.

Keep the PR focused. Say what changed, why, and how you checked it. Link the related issue if there is one, and attach a screenshot for visible changes if it helps explain the difference.

The project code is licensed under [GPLv3](LICENSE). Keep the existing notices intact and see [BRANDING.md](BRANDING.md) for use of the official name and icon.
