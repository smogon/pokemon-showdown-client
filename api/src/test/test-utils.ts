// Running a test file directly would load the configured databases.
if (!process.env.NODE_TEST_CONTEXT) {
	throw new Error('Run API tests with node --test or npm test.');
}

export { after, before, beforeEach, suite, test, type TestContext } from 'node:test';
