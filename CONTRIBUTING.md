# Contributing to LocalDrop

Thank you for helping improve LocalDrop!

## Workflow

`main` is a protected branch—direct pushes are disabled. All changes must go through a Pull Request and be reviewed and merged by the repository owner.

1. Fork the repository and create a new branch from `main`:
   ```bash
   git checkout -b feat/your-feature-name
   ```
2. Install dependencies and run the dev server:
   ```bash
   npm install
   npm run dev
   ```
3. Before opening a Pull Request, verify all checks pass:
   ```bash
   npm run typecheck
   npm run lint
   npm run build
   npm test
   ```
4. Open a Pull Request against `main` with a clear summary of what changed and how you tested it.

## Code Standards

- Use strict TypeScript—do not introduce `any` or `unknown`.
- Keep the signaling server stateless and zero-tracking (no analytics, no file persistence).
- Ensure changes work cleanly on both desktop and mobile browsers (iOS Safari, Android Chrome).
