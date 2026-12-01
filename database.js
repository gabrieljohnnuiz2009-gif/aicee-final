const mysql = require("mysql2/promise");

function positiveInteger(value, fallback, maximum) {
    const parsed = Number(value);
    if (!Number.isSafeInteger(parsed) || parsed < 1) return fallback;
    return Math.min(parsed, maximum);
}

const connectionLimit = positiveInteger(process.env.DB_CONNECTION_LIMIT, 5, 50);
const queueLimit = positiveInteger(process.env.DB_QUEUE_LIMIT, 50, 500);
const sslEnabled = String(process.env.DB_SSL || "true").toLowerCase() !== "false";
const ca = String(process.env.DB_CA_CERT || "").replace(/\\n/g, "\n").trim();

/*
    AICEE database connection
    - Local development / Aiven Cloud / Railway
*/
const db = mysql.createPool({
    host: process.env.DB_HOST || process.env.MYSQLHOST,
    user: process.env.DB_USER || process.env.MYSQLUSER,
    password: process.env.DB_PASSWORD || process.env.MYSQLPASSWORD,
    database: process.env.DB_NAME || process.env.MYSQLDATABASE,
    port: positiveInteger(process.env.DB_PORT || process.env.MYSQLPORT, 3306, 65535),
    waitForConnections: true,
    connectionLimit,
    queueLimit,
    connectTimeout: positiveInteger(process.env.DB_CONNECT_TIMEOUT_MS, 10000, 60000),
    enableKeepAlive: true,
    keepAliveInitialDelay: 0,
    ...(sslEnabled ? {
        ssl: {
            rejectUnauthorized: true,
            ...(ca ? { ca } : {})
        }
    } : {})
});

async function testConnection() {
    try {
        const connection = await db.getConnection();
        console.log("✅ Connected to MySQL database!");
        connection.release();
    } catch (err) {
        console.error("❌ Database connection failed:", err.message);
    }
}

testConnection();

module.exports = db;
