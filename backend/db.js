require('dotenv').config({
  path: require('path').join(__dirname, '.env')
});

const { Pool } = require('pg');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false },
  // On Vercel each function instance gets one connection; locally keep the normal pool.
  max: process.env.VERCEL ? 1 : 10,
  idleTimeoutMillis: 10000,
});

module.exports = pool;

console.log('DATABASE_URL loaded:', !!process.env.DATABASE_URL);