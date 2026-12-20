## What and why

<!-- What changed, and the reason. Link the issue if there is one. -->

## How it was checked

<!-- Commands run, what was looked at by hand, and what was not checked. If eval figures moved, give them before and after for both sets. -->

## Checklist

- [ ] `npm run typecheck` passes
- [ ] `npm test` passes, with a test that fails without this change
- [ ] `npm run test:e2e` passes, if the page or a route changed
- [ ] No number in `evals/floor.json` was lowered, and `evals/held-out.json` was not touched
- [ ] Every answer still goes through `checkGrounded`
