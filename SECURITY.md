# Security Policy

## Reporting a Vulnerability

Do not open a public issue for security vulnerabilities. Report suspected vulnerabilities directly to the repository maintainers with reproduction steps and affected commit SHA.

## Data Handling Guarantees

- `copybara compare` emits shape-only diff records and never writes raw corpus inputs or adapter output strings to disk.
- All external commands (checkpoint adapters, agent runners, `vanguard`, and `git`) are invoked via argv arrays without shell interpolation.
- Transient agent logs under `.copybara/` are excluded from version control via `.gitignore`.
