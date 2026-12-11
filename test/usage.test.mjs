import assert from "node:assert/strict";
import test from "node:test";
import plugin, { _internal } from "../src/index.mjs";

const metadata = { username: "fixture-user", password: "fixture-password", accessToken: "fixture-token", userId: "42", cookie: "session=obsolete" };
async function usage(t, response, auth = { key: "sk-fixture", metadata }, provider = {}, origins = ["https://agentrouter.org"], logs) {
  const original = globalThis.fetch, calls = [], logRequests = [];
  t.after(() => { globalThis.fetch = original; });
  globalThis.fetch = async (url, init) => {
    const request = new URL(url);
    assert.equal(init.method ?? "GET", "GET");
    const h = new Headers(init.headers);
    assert.equal(h.get("authorization"), metadata.accessToken);
    assert.equal(h.get("new-api-user"), "42");
    assert.equal(h.has("cookie"), false);
    assert.equal(h.has("x-goog-api-key"), false);
    assert.equal(init.redirect, "manual");
    assert.equal(init.body, undefined);
    if (request.pathname.startsWith("/api/log/")) {
      logRequests.push(request);
      assert.equal(request.origin, new URL(calls.at(-1)).origin);
      return logs?.(request) ?? new Response(null, { status: 404 });
    }
    calls.push(String(url));
    assert.equal(request.origin, origins[Math.min(calls.length - 1, origins.length - 1)]);
    assert.equal(request.pathname, "/api/user/self");
    const current = Array.isArray(response) ? response[Math.min(calls.length - 1, response.length - 1)] : response;
    if (current instanceof Error) throw current;
    return current;
  };
  try { return { result: await (await plugin()).auth.usage(async () => auth, provider), calls, logRequests }; }
  finally { globalThis.fetch = original; }
}

test("the balance card keeps wallet amount and account quota distinct and never logs in", async t => {
  const { result, calls } = await usage(t, Response.json({ success: true, data: { id: 42, username: "fixture-user", quota: 75000000, used_quota: 25000000 } }));
  assert.equal(result.plan, "钱包余额");
  assert.equal(result.balance, "150.00 USD");
  assert.deepEqual(result.windows[0], { name: "账户额度", balance: 150, amount: 50, limit: 200, unit: "USD" });
  assert.equal(calls.length, 1);
});

const airAuth = { key: "sk-fixture", metadata: { ...metadata, site: "air", apiBase: "https://ps.air-outer.com/v1" } };
const balance = () => Response.json({
  success: true, data: { id: 42, username: "fixture-user", quota: 75000000, used_quota: 25000000 },
});

const today = new Date("2026-12-11T02:35:39.000Z");
const start = Date.parse("2026-12-10T16:00:00.000Z") / 1000;
const end = +today / 1000;
const dailyLog = { type: 4, user_id: 42, created_at: start + 4 * 60, content: "每日签到成功，增加额度 20.000000 额度" };
const stat = quota => Response.json({ success: true, data: { quota } });
const history = (items, total = items.length, page = 1) =>
  Response.json({ success: true, data: { page, page_size: 20, total, items } });

test("the balance column shows same-site consumption and confirmed check-in for the Beijing date", async t => {
  t.mock.method(Date, "now", () => +today);
  const { result, logRequests } = await usage(t, [new Error("site unavailable"), balance()], airAuth, {},
    ["https://ps.air-outer.com", "https://agentrouter.org"], request => request.pathname.endsWith("/stat")
      ? stat(1735000) : history([dailyLog]));
  assert.equal(result.balance, "150.00 USD");
  assert.deepEqual(result.windows.slice(1), [
    { name: "今日消费", display: "3.4700 USD · 2026-12-11", aside: true },
    { name: "每日签到", display: "已签到 00:04 · 2026-12-11", aside: true },
  ]);
  assert.deepEqual(logRequests.map(request => [request.origin, request.pathname, Object.fromEntries(request.searchParams)]), [
    ["https://agentrouter.org", "/api/log/self/stat", { type: "2", start_timestamp: String(start), end_timestamp: String(end) }],
    ["https://agentrouter.org", "/api/log/self", { type: "4", start_timestamp: String(start), end_timestamp: String(end), p: "1", page_size: "20" }],
  ]);
});

test("an explicitly empty day can show zero spend and no check-in record", async t => {
  t.mock.method(Date, "now", () => +today);
  const { result } = await usage(t, balance(), undefined, {}, undefined,
    request => request.pathname.endsWith("/stat") ? stat(0) : history([]));
  assert.deepEqual(result.windows.slice(1).map(row => row.display), ["0.0000 USD · 2026-12-11", "未见记录 · 2026-12-11"]);
});

test("the check-in log can be found on a later page even if other system logs exist today", async t => {
  t.mock.method(Date, "now", () => +today);
  const other = { ...dailyLog, content: "其他系统日志" };
  const { result, logRequests } = await usage(t, balance(), undefined, {}, undefined, request => {
    if (request.pathname.endsWith("/stat")) return stat(42);
    return request.searchParams.get("p") === "1" ? history(Array(20).fill(other), 21) : history([dailyLog], 21, 2);
  });
  assert.equal(logRequests.length, 3);
  assert.deepEqual(result.windows.slice(1).map(row => row.display), ["<0.0001 USD · 2026-12-11", "已签到 00:04 · 2026-12-11"]);
});

test("missing statistics and logs from outside the date or account cannot imply zero or signed in", async t => {
  t.mock.method(Date, "now", () => +today);
  for (const row of [{ ...dailyLog, created_at: start - 1 }, { ...dailyLog, user_id: 99 }]) {
    const { result } = await usage(t, balance(), undefined, {}, undefined,
      request => request.pathname.endsWith("/stat") ? stat(null) : history([row]));
    assert.equal(result.balance, "150.00 USD");
    assert.deepEqual(result.windows.slice(1).map(row => row.display), ["未知 · 2026-12-11", "未确认 · 2026-12-11"]);
    assert.equal(result.error, undefined);
    assert.equal(result.signIn, undefined);
  }
});

test("a domestic-site account prefers its own balance endpoint", async t => {
  const { result, calls } = await usage(t, balance(), airAuth, {}, ["https://ps.air-outer.com"]);
  assert.equal(result.balance, "150.00 USD");
  assert.deepEqual(calls, ["https://ps.air-outer.com/api/user/self"]);
});

test("a successful balance check clears a legacy plugin sign-in warning using only the stored token", async t => {
  const auth = { ...airAuth, type: "api", agent2apiSignIn: "expired" };
  const { result, calls } = await usage(t, balance(), auth, {}, ["https://ps.air-outer.com"]);
  assert.equal(result.balance, "150.00 USD");
  assert.equal(result.signIn, "renewed");
  assert.deepEqual(calls, ["https://ps.air-outer.com/api/user/self"]);
});

test("balance does not restore credentials removed from the account or clear an OAuth login warning", async t => {
  const removed = await usage(t, null, { ...airAuth, type: "api", agent2apiSignIn: "expired", agent2apiAuthRemoved: true });
  assert.deepEqual(removed.calls, []);
  assert.equal(removed.result.signIn, undefined);
  const oauth = await usage(t, balance(), { ...airAuth, type: "oauth", agent2apiSignIn: "expired" }, {}, ["https://ps.air-outer.com"]);
  assert.equal(oauth.result.balance, "150.00 USD");
  assert.equal(oauth.result.signIn, undefined);
});

test("balance falls back to the international site when the domestic site is unavailable", async t => {
  const { result, calls } = await usage(t, [new Response("<html>waf</html>"), balance()], airAuth, {},
    ["https://ps.air-outer.com", "https://agentrouter.org"]);
  assert.equal(result.balance, "150.00 USD");
  assert.deepEqual(calls, [
    "https://ps.air-outer.com/api/user/self",
    "https://agentrouter.org/api/user/self",
  ]);
});

test("balance falls back to the domestic site when the international site is unavailable", async t => {
  const { result, calls } = await usage(t, [new Response("<html>waf</html>"), balance()], undefined, {},
    ["https://agentrouter.org", "https://ps.air-outer.com"]);
  assert.equal(result.balance, "150.00 USD");
  assert.deepEqual(calls, [
    "https://agentrouter.org/api/user/self",
    "https://ps.air-outer.com/api/user/self",
  ]);
});

test("balance stops after one fallback when both sites fail", async t => {
  const { result, calls } = await usage(t, [new Response("<html>waf</html>"), new Response("<html>waf</html>")], undefined, {},
    ["https://agentrouter.org", "https://ps.air-outer.com"]);
  assert.equal(result.balance, undefined);
  assert.match(result.error, /验证码拦截/);
  assert.equal(calls.length, 2);
});

test("real zero balance stays zero", async t => {
  const { result } = await usage(t, Response.json({ success: true, data: { id: 42, quota: 0, used_quota: 500000 } }));
  assert.equal(result.balance, "0.00 USD");
  assert.deepEqual(result.windows[0], { name: "账户额度", balance: 0, amount: 1, limit: 1, unit: "USD" });
});

for (const [name, response] of [
  ["captcha", new Response("<html>" + metadata.accessToken)],
  ["token rejection", Response.json({ success: false, message: metadata.accessToken })],
  ["HTTP 401", Response.json({ success: false }, { status: 401 })],
  ["HTTP 403", Response.json({ success: false }, { status: 403 })],
  ["wrong account", Response.json({ success: true, data: { id: 99, quota: 1, used_quota: 1 } })],
  ["missing identity", Response.json({ success: true, data: { quota: 1, used_quota: 1 } })],
  ["missing quota", Response.json({ success: true, data: { id: 42 } })],
  ["invalid quota", Response.json({ success: true, data: { id: 42, quota: null, used_quota: -1 } })],
  ["HTTP failure", Response.json({ success: true, data: { id: 42, quota: 1, used_quota: 1 } }, { status: 500 })],
  ["network", new Error(metadata.password)],
]) test(name + " never falls back to another credential", async t => {
  const siteFailure = ["captcha", "HTTP failure", "network"].includes(name);
  const { result, calls, logRequests } = await usage(t, response, undefined, {}, siteFailure
    ? ["https://agentrouter.org", "https://ps.air-outer.com"]
    : ["https://agentrouter.org"]);
  assert.equal(result.balance, undefined);
  assert.deepEqual(logRequests, []);
  assert.deepEqual(result.windows, []);
  assert.equal(result.signIn, undefined);
  assert.match(result.error, /剩余额度未知/);
  if (["token rejection", "HTTP 401", "HTTP 403"].includes(name)) assert.match(result.error, /余额接口拒绝了请求.*系统访问令牌/);
  if (["wrong account", "missing identity"].includes(name)) assert.match(result.error, /用户 ID 缺失或与当前账号不一致/);
  assert.doesNotMatch(result.error, /重登|重新登录|登录过期|账号密码/);
  assert.equal(calls.length, siteFailure ? 2 : 1);
  for (const secret of [metadata.password, metadata.accessToken, metadata.cookie, "sk-fixture"]) assert.equal(result.error.includes(secret), false);
});

test("missing management token or ID makes no request", async t => {
  for (const md of [{ username: metadata.username, password: metadata.password }, { accessToken: metadata.accessToken }]) {
    const { result, calls } = await usage(t, null, { key: "sk-fixture", metadata: md });
    assert.equal(calls.length, 0);
    assert.deepEqual(result.windows, []);
    assert.match(result.error, /系统访问令牌|登录会话/);
  }
});

test("endpoint compatibility and declared models are preserved", () => {
  assert.equal("DECLARED_MODELS" in _internal, false);
  assert.equal(_internal.apiBase({}, { metadata: { endpoint: "sk-fixture" } }), "https://agentrouter.org/v1");
  assert.equal(_internal.apiBase({}, { metadata: { endpoint: "https://relay.test" } }), "https://relay.test/v1");
  assert.equal(_internal.apiBase({}, { metadata: { endpoint: "https://relay.test/v1" } }), "https://relay.test/v1");
  assert.equal(_internal.apiBase({}, { metadata: { endpoint: "https://relay.test/v1/" } }), "https://relay.test/v1");
  assert.equal(_internal.apiBase({ endpoint: "https://relay.test/v1" }, { metadata: {} }), "https://relay.test/v1");
  assert.deepEqual(Object.keys(_internal.declaredModels()), ["gpt-6.2-astra", "gpt-6.2-sol"]);
});
