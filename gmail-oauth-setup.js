const crypto = require("node:crypto");
const http = require("node:http");
const { OAuth2Client } = require("google-auth-library");
const { GMAIL_SEND_SCOPE } = require("./email-service");

const CALLBACK_HOST = "127.0.0.1";
const CALLBACK_PORT = 53682;
const REDIRECT_URI = `http://${CALLBACK_HOST}:${CALLBACK_PORT}/oauth2callback`;

const clientId = String(process.env.GMAIL_CLIENT_ID || "").trim();
const clientSecret = String(process.env.GMAIL_CLIENT_SECRET || "").trim();

if (!clientId || !clientSecret) {
    console.error("Set GMAIL_CLIENT_ID and GMAIL_CLIENT_SECRET in your local environment before running this helper.");
    process.exit(1);
}

const oauthClient = new OAuth2Client(clientId, clientSecret, REDIRECT_URI);
const state = crypto.randomBytes(24).toString("base64url");
let finished = false;

const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || "/", `http://${CALLBACK_HOST}:${CALLBACK_PORT}`);
    if (url.pathname !== "/oauth2callback") {
        res.writeHead(404).end("Not found");
        return;
    }
    if (finished) {
        res.writeHead(410).end("Authorization session already finished. You can close this tab.");
        return;
    }
    if (url.searchParams.get("state") !== state) {
        res.writeHead(400).end("State check failed. Close this tab and restart the setup.");
        return;
    }
    if (url.searchParams.has("error")) {
        finished = true;
        res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" })
            .end("Google authorization was cancelled or denied. You can close this tab.");
        server.close();
        console.error("Google authorization was not completed.");
        return;
    }

    const code = url.searchParams.get("code");
    if (!code) {
        res.writeHead(400).end("Google did not return an authorization code. Close this tab and restart setup.");
        return;
    }

    finished = true;
    try {
        const { tokens } = await oauthClient.getToken(code);
        if (!tokens.refresh_token) {
            throw new Error("No refresh token was returned. Revoke the app's access in the sender Google Account, then run setup again.");
        }
        res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" })
            .end("Authorization complete. Return to the terminal; you can close this tab.");
        console.log("Authorization complete. Add this value directly to the Render environment as GMAIL_REFRESH_TOKEN:");
        console.log(tokens.refresh_token);
        console.log("Do not commit or send this value in chat. For an app in Testing mode, Google refresh tokens expire after 7 days.");
    } catch (error) {
        res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" })
            .end("Could not finish authorization. Check the OAuth client and redirect URI, then try again.");
        console.error(error.message || "Could not finish Google authorization.");
    } finally {
        server.close();
    }
});

server.on("error", error => {
    console.error(error.code === "EADDRINUSE"
        ? `Local callback port ${CALLBACK_PORT} is already in use. Close the other setup window and try again.`
        : "Could not start the local Google authorization callback.");
    process.exitCode = 1;
});

server.listen(CALLBACK_PORT, CALLBACK_HOST, () => {
    const authorizationUrl = oauthClient.generateAuthUrl({
        access_type: "offline",
        prompt: "consent",
        scope: [GMAIL_SEND_SCOPE],
        state
    });
    console.log("Open this URL in a browser, sign in as the dedicated sender account, and approve Gmail send access:");
    console.log(authorizationUrl);
    console.log(`The local callback must be configured as: ${REDIRECT_URI}`);
});
