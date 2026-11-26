// Where the browser sends API calls. "/api" is proxied to the Go service by
// nginx (production) or dev/server.mjs (local). Set a full URL to bypass the
// proxy, but the API has no CORS headers so it must then be same-origin.
window.PRODCANNON_API = "/api";
