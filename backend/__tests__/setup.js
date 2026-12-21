// Test setup file
// This runs before each test suite

// Set test environment variables
process.env.NODE_ENV = 'test';
// Payment integrations remain testable, but deployed default is virtual-only.
process.env.REAL_MONEY_ENABLED = 'true';
process.env.DB_STORAGE = ':memory:';
process.env.POSTGRES_URL = '';
process.env.TOSS_CLIENT_KEY = 'test_ck_local_fixture';
process.env.TOSS_SECRET_KEY = 'test_sk_local_fixture';
process.env.JWT_SECRET = 'test-secret-key';
process.env.PORT = 5556;

// Increase timeout for async operations
// A cold schema sync creates close to 100 tables. External/workspace drives can
// take longer than 10 seconds even though the same suite is fast on local SSD.
jest.setTimeout(120000);

// Mock console methods to reduce noise in test output
global.console = {
  ...console,
  log: jest.fn(),
  debug: jest.fn(),
  info: jest.fn(),
  warn: jest.fn(),
};
