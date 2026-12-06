const mysql = require("mysql2/promise");
const { AsyncLocalStorage } = require("node:async_hooks");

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
const baseOptions = {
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
};

const schoolContext = new AsyncLocalStorage();
const schools = new Map();
const configured = process.env.AICEE_SCHOOLS_JSON;
const knownDatabases = new Set();
const knownSecrets = new Set();
const knownStores = new Set();
const knownBlobTokens = new Set();
if (configured) {
    const entries = JSON.parse(configured);
    if (!Array.isArray(entries) || entries.length < 1 || entries.length > 20) throw new Error("Configure 1–20 school instances.");
    for (const school of entries) {
        const publicUrl = new URL(school.url);
        const validProtocol = publicUrl.protocol === "https:" || (process.env.NODE_ENV !== "production" &&
            publicUrl.protocol === "http:" && ["127.0.0.1", "localhost"].includes(publicUrl.hostname));
        if (!validProtocol || publicUrl.username || publicUrl.password || publicUrl.pathname !== "/" || publicUrl.search || publicUrl.hash ||
            !school.dbHost || !school.dbUser || !school.dbPassword || !school.dbName ||
            typeof school.jwtSecret !== "string" || school.jwtSecret.length < 32 ||
            typeof school.blobToken !== "string" || !school.blobToken ||
            !/^[a-z0-9-]+\.private\.blob\.vercel-storage\.com$/.test(school.blobHost)) {
            throw new Error("Each school needs an origin, database credentials, a JWT secret, and its own private Blob store.");
        }
        const port = positiveInteger(school.dbPort, 3306, 65535);
        const databaseKey = [school.dbHost, port, school.dbName].join(":").toLowerCase();
        if (schools.has(publicUrl.host) || knownDatabases.has(databaseKey) || knownSecrets.has(school.jwtSecret) ||
            knownStores.has(school.blobHost) || knownBlobTokens.has(school.blobToken)) {
            throw new Error("School origins, databases, JWT secrets, and private stores must be distinct.");
        }
        knownDatabases.add(databaseKey);
        knownSecrets.add(school.jwtSecret);
        knownStores.add(school.blobHost);
        knownBlobTokens.add(school.blobToken);
        const schoolCa = String(school.dbCa || "").replace(/\\n/g, "\n").trim();
        if (school.dbSsl === false && process.env.NODE_ENV === "production") {
            throw new Error("School databases must use TLS in production.");
        }
        schools.set(publicUrl.host, {
            origin: publicUrl.origin,
            jwtSecret: school.jwtSecret,
            blobToken: school.blobToken,
            blobHost: school.blobHost,
            emailDomains: String(school.emailDomains || ""),
            googleClientId: String(school.googleClientId || ""),
            pool: mysql.createPool({
                ...baseOptions,
                host: school.dbHost,
                port,
                database: school.dbName,
                user: school.dbUser,
                password: school.dbPassword,
                ssl: school.dbSsl === false ? undefined : { rejectUnauthorized: true, ...(schoolCa ? { ca: schoolCa } : {}) }
            })
        });
    }
}

const defaultPool = schools.size ? null : mysql.createPool(baseOptions);
function poolForRequest() {
    const pool = schoolContext.getStore()?.pool || defaultPool;
    if (!pool) throw new Error("Database access requires a school context.");
    return pool;
}

const db = {
    query(...args) { return poolForRequest().query(...args); },
    getConnection() { return poolForRequest().getConnection(); },
    school() { return schoolContext.getStore(); },
    selectSchool(req, res, next) {
        if (!schools.size) return next();
        const school = schools.get(String(req.headers.host || "").toLowerCase());
        if (!school) return res.sendStatus(421);
        return schoolContext.run(school, next);
    },
    async forEachSchool(callback) {
        if (!schools.size) return callback();
        for (const school of schools.values()) await schoolContext.run(school, callback);
    }
};

async function testConnection() {
    try {
        const connection = await db.getConnection();
        console.log("✅ Connected to MySQL database!");
        connection.release();
    } catch (err) {
        console.error("❌ Database connection failed:", err.message);
    }
}

if (defaultPool) testConnection();

module.exports = db;
