const assert = require("node:assert/strict");
const test = require("node:test");
const http = require("node:http");
const jwt = require("jsonwebtoken");

const alpha = {
    url: "https://alpha.aicee.example",
    dbHost: "mysql.example",
    dbUser: "test_alpha",
    dbName: "alpha",
    dbPassword: "test-only",
    jwtSecret: "test-alpha-session-key-test-alpha-session-key",
    googleClientId: "alpha-test.apps.googleusercontent.com",
    blobHost: "alpha.private.blob.vercel-storage.com",
    blobToken: "fake-alpha-blob"
};
const beta = {
    ...alpha,
    url: "https://beta.aicee.example",
    dbUser: "test_beta",
    dbName: "beta",
    jwtSecret: "test-beta-session-key-test-beta-session-key",
    googleClientId: "beta-test.apps.googleusercontent.com",
    blobHost: "beta.private.blob.vercel-storage.com",
    blobToken: "fake-beta-blob"
};

process.env.AICEE_SCHOOLS_JSON = JSON.stringify([alpha, beta]);
process.env.OPENAI_API_KEY = "test-only";
const db = require("./database");
const { app } = require("./server");

test("known school contexts stay separate across async work", async () => {
    function selected(host) {
        return new Promise(resolve => {
            db.selectSchool({ headers: { host } }, { sendStatus: resolve }, () => {
                setImmediate(() => resolve(db.school().jwtSecret));
            });
        });
    }
    assert.deepEqual(await Promise.all([
        selected("alpha.aicee.example"), selected("beta.aicee.example"), selected("unknown.aicee.example")
    ]), [alpha.jwtSecret, beta.jwtSecret, 421]);
    assert.equal(db.school(), undefined);
});

test("the real server exposes only the requested school's sign-in configuration", async () => {
    const server = await new Promise(resolve => {
        const listener = app.listen(0, "127.0.0.1", () => resolve(listener));
    });
    try {
        function request(headers, path = "/auth/config") {
            return new Promise((resolve, reject) => {
                http.get({ hostname: "127.0.0.1", port: server.address().port, path, headers }, response => {
                    let body = "";
                    response.setEncoding("utf8");
                    response.on("data", chunk => { body += chunk; });
                    response.on("end", () => resolve({ status: response.statusCode, headers: response.headers, body }));
                    response.on("error", reject);
                }).on("error", reject);
            });
        }
        const token = jwt.sign({ tokenVersion: 0 }, alpha.jwtSecret, {
            algorithm: "HS256", issuer: "aicee-api", audience: "aicee-web", subject: "1"
        });
        const [first, second, unknown] = await Promise.all([
            request({ Host: "alpha.aicee.example", "X-Forwarded-Host": "beta.aicee.example" }),
            request({ Host: "beta.aicee.example", Origin: "https://alpha.aicee.example" }),
            request({ Host: "unknown.aicee.example" })
        ]);
        assert.deepEqual(JSON.parse(first.body), { googleClientId: alpha.googleClientId });
        assert.deepEqual(JSON.parse(second.body), { googleClientId: beta.googleClientId });
        assert.equal(second.headers["access-control-allow-origin"], "https://beta.aicee.example");
        assert.equal(unknown.status, 421);
        const denied = await request({ Host: "beta.aicee.example", Authorization: "Bearer " + token }, "/api/learning/status");
        assert.equal(denied.status, 401);
        assert.equal(JSON.parse(denied.body).code, "INVALID_TOKEN");
    } finally {
        await new Promise(resolve => server.close(resolve));
    }
});
