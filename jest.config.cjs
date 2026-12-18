/** Tests are plain Jest. TypeScript is compiled by SWC, with no type check here: `npm run typecheck` does that. */
module.exports = {
  testEnvironment: 'node',
  roots: ['<rootDir>/test'],
  testMatch: ['**/*.test.ts'],
  transform: { '^.+\\.ts$': ['@swc/jest', { jsc: { parser: { syntax: 'typescript' }, target: 'es2022' } }] },
  // The in-process Postgres takes a moment to start.
  testTimeout: 30000,
};
