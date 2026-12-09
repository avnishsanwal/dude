# Contributing to Dude

Thanks for helping make Dude better! Bug reports, ideas, docs and code are all welcome.

## Ways to help

- **Report a bug:** [open an issue](../../issues/new?template=bug_report.yml) with steps to reproduce.
- **Suggest a feature:** [open a feature request](../../issues/new?template=feature_request.yml) and describe the problem it solves.
- **Improve the docs:** typo fixes need no issue, just send a pull request.
- **Write code:** pick an issue labelled `good first issue` or `help wanted`, and comment that you're on it.

Security problems should **not** go in public issues; see [SECURITY.md](SECURITY.md).

## Development setup

```bash
git clone https://github.com/<you>/dudehub-projects.git
cd dudehub-projects
npm install
PUBLIC_URL=http://localhost:8080 npm start
```

Open <http://localhost:8080> and create a workspace. You need Node.js 22 (`nvm use` reads `.nvmrc`).

## Pull requests

1. Fork the repo and create a branch from `main`: `git checkout -b fix/timer-pause`.
2. Keep the change focused. One fix or feature per pull request.
3. Run `npm run check` and try your change in the browser, as an owner **and** as a member.
4. Update `CHANGELOG.md` under *Unreleased* if users will notice the change.
5. Open the pull request and fill in the template. Screenshots help a lot for UI changes.

### Principles

- **Small and dependency-free.** No new npm packages, frameworks or build steps without agreeing in an issue first.
- **Privacy on the server.** Data a person isn't allowed to see must never leave the server.
- **Plain language.** UI text should be short and friendly.

### Commit messages

Use the imperative mood and keep the first line under 72 characters, for example `Pause task timers during prayer breaks`. [Conventional Commits](https://www.conventionalcommits.org) prefixes (`fix:`, `feat:`, `docs:`) are welcome but not required.

## License

By contributing you agree that your work is released under the [AGPL-3.0](LICENSE), the same license as the project.
