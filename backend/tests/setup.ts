import 'dotenv/config';

process.env.NODE_ENV = 'test';
process.env.LOG_LEVEL = 'silent';
process.env.BCRYPT_ROUNDS = '4';
process.env.RATE_LIMIT_MAX = '1000';
process.env.PORT ??= '5000';
process.env.CORS_ORIGIN ??= 'http://localhost:5199';
process.env.DATABASE_URL ??= 'postgresql://postgres:postgres@localhost:5432/postgres';
process.env.JWT_SECRET ??= 'vitest-jwt-secret-0123456789abcdef0123456789abcdef';
