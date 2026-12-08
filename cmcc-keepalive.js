// 中国移动 App「签到有礼」自动签到 —— Quantumult X 专用版
// 版本：2026-12-08.qx1（QX-only 实现，保活专用入口，默认模式 keepalive）
// 接口流程（公开活动页接口）：
//   1. GET /qwhdsso/login?dlwmh=true&actUrl=<活动页>，从返回页取一次性 sid（loginPath）
//   2. POST /qwhdsso/appTokenLogin?sid=<sid>，用 App 票据或缓存 jwt 换活动页 URL + 新 jwt
//   3. GET 活动页，服务端 Set-Cookie 下发 QWHD_SESSION_TOKEN
//   4. POST /qwhdhub/api/mark/mark31/markstatus 查询签到状态
//   5. POST /qwhdhub/api/mark/mark31/domark 执行签到 {"date":"YYYYMMDD"}
//   6. POST /qwhdhub/api/mark/mark31/taskAward/<id> 领取累计/连签奖励
// 凭证来源（二选一）：
//   A. 抓包脚本 cmcc-capture.js 自动保存（$prefs / $persistentStore，键 cmcc_account）
//   B. 任务 URL 后加 #account=<URL 编码的 appTokenLogin 请求体 JSON>
// 模式：任务 URL 后加 #mode=checkin（默认，每天 09:00）或 #mode=keepalive（每小时保活）。
// 本地文件部署时也可以直接用 cmcc-keepalive.js（默认模式即 keepalive）。
// 保活成功不发通知，只在失败时通知；签到每次都通知结果。

const DEFAULT_MODE = "keepalive";
const VERSION = "2026-12-08.qx1";
const BASE = "https://wx.10086.cn";
const SSO_LOGIN = BASE + "/qwhdsso/login";
const API_MARK = BASE + "/qwhdhub/api/mark";
const ACTIVITY_ID = "1021122301";
const CHANNEL_ID = "P00000109876";
const UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148/wkwebview leadeon/12.5.2/CMCCIT";
const ACCOUNT_KEY = "cmcc_account";
const STATUS_KEY = "cmcc_status";

function log(msg) { console.log("[中国移动] " + msg); }

function notify(title, sub, body) {
  try {
    if (typeof $notify !== "undefined") { $notify(title, sub || "", body || ""); return; }
    if (typeof $notification !== "undefined") { $notification.post(title, sub || "", body || ""); return; }
  } catch (e) {}
  log(title + " " + (sub || "") + " " + (body || ""));
}

function storeRead(key) {
  try { if (typeof $prefs !== "undefined") return $prefs.valueForKey(key); } catch (e) {}
  try { if (typeof $persistentStore !== "undefined") return $persistentStore.read(key); } catch (e) {}
  return null;
}

function storeWrite(value, key) {
  try { if (typeof $prefs !== "undefined") return $prefs.setValueForKey(value, key); } catch (e) {}
  try { if (typeof $persistentStore !== "undefined") return $persistentStore.write(value, key); } catch (e) {}
  return false;
}

function done() { if (typeof $done !== "undefined") $done(); }

function todayStr() {
  var d = new Date();
  var m = String(d.getMonth() + 1).padStart(2, "0");
  var day = String(d.getDate()).padStart(2, "0");
  return "" + d.getFullYear() + m + day;
}

function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

function jsonSafe(text) { try { return JSON.parse(text); } catch (e) { return null; } }

// 参数：优先读 QX 的 URL hash（$environment.sourcePath 的 # 后部分），
// 其次兼容 $argument（Surge/Loon 写法），都没有则默认 checkin。
function parseParams() {
  var raw = "";
  try {
    if (typeof $environment !== "undefined" && $environment.sourcePath) {
      var sp = String($environment.sourcePath);
      var hash = sp.indexOf("#");
      if (hash >= 0) raw = sp.slice(hash + 1);
    }
  } catch (e) {}
  if (!raw) {
    try {
      if (typeof $argument !== "undefined") {
        raw = typeof $argument === "string" ? $argument : JSON.stringify($argument);
      }
    } catch (e) {}
  }
  var obj = {};
  if (!raw) return obj;
  raw = raw.trim();
  if (raw.charAt(0) === "{") {
    try { obj = JSON.parse(raw); } catch (e) {}
    return obj;
  }
  raw.split("&").forEach(function (pair) {
    var i = pair.indexOf("=");
    if (i > 0) {
      try { obj[decodeURIComponent(pair.slice(0, i))] = decodeURIComponent(pair.slice(i + 1)); } catch (e) {}
    }
  });
  return obj;
}

function normalizeAccount(raw) {
  if (!raw || typeof raw !== "object") return null;
  var n = {};
  n.app_token = raw.app_token || raw.token || "";
  n.phone = raw.phone || "";
  if (!n.phone && raw.userCheckId) {
    try { n.phone = String(parseInt(String(raw.userCheckId), 16)); } catch (e) {}
  }
  n.province_code = raw.province_code || raw.provinceCode || "731";
  n.city_code = raw.city_code || raw.cityCode || "0731";
  n.carrier_operator = raw.carrier_operator || raw.carrierOperator || "002";
  n.app_version_code = raw.app_version_code || raw.appVersionCode || "12.5.2";
  n.activity_id = raw.activity_id || raw.activityId || ACTIVITY_ID;
  n.channel_id = raw.channel_id || raw.channelId || CHANNEL_ID;
  return n;
}

function readAccount(params) {
  if (params.account) {
    var acc = null;
    if (typeof params.account === "object") acc = normalizeAccount(params.account);
    else if (typeof params.account === "string") acc = normalizeAccount(jsonSafe(params.account));
    if (acc && acc.app_token) return acc;
  }
  var stored = storeRead(ACCOUNT_KEY);
  if (stored) {
    var acc2 = normalizeAccount(jsonSafe(stored));
    if (acc2 && acc2.app_token) return acc2;
  }
  return null;
}

function phoneTag(phone) { return phone ? ("手机尾号 " + String(phone).slice(-4)) : "未知账号"; }

function jwtKey(phone) { return "cmcc_jwt_" + String(phone).slice(-4); }

function loadJwt(phone) {
  try {
    var d = jsonSafe(storeRead(jwtKey(phone)) || "");
    if (d && d.phone === phone && d.jwt && Date.now() - (d.saved_at || 0) < 30 * 86400 * 1000) {
      return { jwt: d.jwt, first_seen: d.first_seen || d.saved_at || Date.now() };
    }
  } catch (e) {}
  return null;
}

function saveJwt(phone, jwt) {
  if (!jwt) return;
  try {
    var first_seen = Date.now();
    var old = jsonSafe(storeRead(jwtKey(phone)) || "");
    if (old && old.phone === phone && old.first_seen) first_seen = old.first_seen;
    storeWrite(JSON.stringify({ jwt: jwt, phone: phone, first_seen: first_seen, saved_at: Date.now() }), jwtKey(phone));
  } catch (e) {}
}

function http(method, url, body, headers) {
  return new Promise(function (resolve, reject) {
    var opts = { url: url, method: method, headers: headers || {} };
    if (body != null) opts.body = body;
    $task.fetch(opts).then(function (resp) {
      resolve({ status: resp.statusCode, headers: resp.headers || {}, body: resp.body });
    }).catch(reject);
  });
}

function getSetCookie(headers) {
  if (!headers) return [];
  var v = headers["set-cookie"] || headers["Set-Cookie"] || headers["SET-COOKIE"] || "";
  if (Array.isArray(v)) return v;
  if (typeof v === "string" && v) return [v];
  return [];
}

function extractSessionToken(headers) {
  var cookies = getSetCookie(headers);
  for (var i = 0; i < cookies.length; i++) {
    var parts = String(cookies[i]).split(";");
    for (var j = 0; j < parts.length; j++) {
      var kv = parts[j].trim();
      var eq = kv.indexOf("=");
      if (eq > 0) {
        var name = kv.slice(0, eq).trim();
        var val = kv.slice(eq + 1).trim();
        if (/SESSION_TOKEN$/i.test(name) && val) return { name: name, value: val };
      }
    }
  }
  var m = cookies.join(", ").match(/([A-Za-z0-9_]*SESSION_TOKEN)=([^;,\s]+)/i);
  if (m) return { name: m[1], value: m[2] };
  return null;
}

function apiHeaders(referer, sessionCookie) {
  var h = {
    "accept": "*/*",
    "content-type": "application/json;charset=UTF-8",
    "origin": BASE,
    "referer": referer,
    "login-check": "1",
    "x-requested-with": "XMLHttpRequest",
    "user-agent": UA,
    "accept-language": "zh-CN,zh-Hans;q=0.9"
  };
  if (sessionCookie) h["cookie"] = sessionCookie.name + "=" + sessionCookie.value;
  return h;
}

async function exchangeSession(acc) {
  var actUrl = BASE + "/qwhdhub/qwhdmark/" + acc.activity_id + "?channelId=" + acc.channel_id;
  var loginResp = await http("GET", SSO_LOGIN + "?dlwmh=true&actUrl=" + encodeURIComponent(actUrl), null, {
    "user-agent": UA, "accept-language": "zh-CN,zh-Hans;q=0.9"
  });
  if (loginResp.status < 200 || loginResp.status >= 400) {
    throw new Error("登录页请求失败（HTTP " + loginResp.status + "），SSO 入口可能已变更");
  }
  var m = String(loginResp.body || "").match(/loginPath\s*=\s*'([^']+)'/);
  if (!m) throw new Error("登录页未返回 sid，SSO 入口可能已变更");
  var loginPath = m[1];
  var loginUrl = loginPath.indexOf("/qwhdsso") === 0 ? BASE + loginPath : BASE + "/qwhdsso" + loginPath;

  var baseBody = {
    provinceCode: acc.province_code,
    cityCode: acc.city_code,
    userCheckId: parseInt(acc.phone, 10).toString(16),
    carrierOperator: acc.carrier_operator,
    appVersionCode: acc.app_version_code,
    took: 120 + Math.floor(Math.random() * 781)
  };
  var jsonHeaders = { "user-agent": UA, "content-type": "application/json;charset=UTF-8" };

  var resp = null;
  var cached = loadJwt(acc.phone);
  if (cached) {
    try {
      var r = await http("POST", loginUrl, JSON.stringify(Object.assign({}, baseBody, { jwtToken: cached.jwt, token: acc.app_token })), jsonHeaders);
      var cand = jsonSafe(r.body) || {};
      if (cand.code === "SUCCESS") {
        resp = cand;
        log("[" + phoneTag(acc.phone) + "] jwt 续期成功（凭证链已 " + ((Date.now() - cached.first_seen) / 86400000).toFixed(1) + " 天）");
      } else {
        log("[" + phoneTag(acc.phone) + "] jwt 续期失败(" + (cand.msg || cand.code) + ")，回落 appTokenLogin 引导");
      }
    } catch (e) {
      log("[" + phoneTag(acc.phone) + "] jwt 续期异常(" + e.message + ")，回落 appTokenLogin 引导");
    }
  }
  if (!resp) {
    var r2 = await http("POST", loginUrl, JSON.stringify(Object.assign({}, baseBody, { jwtToken: null, token: acc.app_token })), jsonHeaders);
    resp = jsonSafe(r2.body) || {};
    if (resp.code !== "SUCCESS") {
      throw new Error("appTokenLogin 失败: " + (resp.code || "?") + " " + (resp.msg || "") + " —— 通常是 app_token 过期，请重新抓包更新凭证");
    }
  }
  var data = resp.data || {};
  if (data.jwt) saveJwt(acc.phone, data.jwt);
  if (!data.url) throw new Error("appTokenLogin 未返回活动页 URL");
  if (data.url.indexOf("https://wx.10086.cn") !== 0) throw new Error("活动页 URL 不在 wx.10086.cn 域内，已拒绝");
  var pageResp = await http("GET", data.url, null, { "user-agent": UA, "accept-language": "zh-CN,zh-Hans;q=0.9" });
  if (pageResp.status < 200 || pageResp.status >= 400) throw new Error("活动页请求失败（HTTP " + pageResp.status + "）");
  var sessionCookie = extractSessionToken(pageResp.headers);
  if (!sessionCookie) throw new Error("未取得活动会话令牌，会话兑换失败");
  log("[" + phoneTag(acc.phone) + "] 活动会话建立成功");
  return { sessionCookie: sessionCookie, referer: data.url };
}

async function queryMarkstatus(session) {
  var r = await http("POST", API_MARK + "/mark31/markstatus", "{}", apiHeaders(session.referer, session.sessionCookie));
  var resp = jsonSafe(r.body) || {};
  if (resp.code !== "SUCCESS") throw new Error("markstatus 失败: " + (resp.code || "?") + " " + (resp.msg || ""));
  return resp.data || {};
}

async function doMark(session, date) {
  var r = await http("POST", API_MARK + "/mark31/domark", JSON.stringify({ date: date }), apiHeaders(session.referer, session.sessionCookie));
  return jsonSafe(r.body) || {};
}

function parsePrize(markResult) {
  var prize = ((markResult.data || {}).markPrize) || null;
  if (!prize) return "";
  var parts = [prize.name || ""];
  if (prize.prizeValue) parts.push(prize.prizeValue + (prize.prizeCategory === "FLOW" ? "MB" : "元"));
  return parts.filter(Boolean).join(" ");
}

async function claimTaskAwards(session, statusData) {
  var results = [];
  var chances = statusData.taskAwardChance || [];
  for (var i = 0; i < chances.length; i++) {
    var task = chances[i];
    var tid = task && task.id;
    if (!tid) continue;
    var label = "任务" + tid;
    var bits = [];
    if (task.taskType === "accumulate" && task.num) bits.push("累计" + task.num + "签");
    var nm = ((task.prize || {}).name) || task.lotteryText || task.prizeAlertText || "";
    if (nm) bits.push(nm);
    if (bits.length) label += "（" + bits.join("·") + "）";
    try {
      var r = await http("POST", API_MARK + "/mark31/taskAward/" + tid, "{}", apiHeaders(session.referer, session.sessionCookie));
      var resp = jsonSafe(r.body) || {};
      var d = resp.data || {};
      if (d && typeof d === "object" && d.prizeName) {
        var unit = { FLOW: "MB", FEE: "元" }[d.prizeCategory] || "";
        var amount = d.prizeValue ? ("" + d.prizeValue + unit) : "";
        results.push(label + " 领到: " + d.prizeName + (amount ? "（" + amount + "）" : ""));
      } else {
        results.push(label + ": " + (resp.status || resp.code || "?") + " " + (resp.msg || ""));
      }
    } catch (e) {
      results.push(label + " 领取失败: " + e.message);
    }
    await sleep(1000 + Math.random() * 1000);
  }
  return results;
}

async function runCheckin(acc) {
  var lines = [];
  var today = todayStr();
  var session = null;
  var statusData = null;
  for (var attempt = 1; attempt <= 2; attempt++) {
    try {
      session = await exchangeSession(acc);
      statusData = await queryMarkstatus(session);
      break;
    } catch (e) {
      if (attempt === 2) throw e;
      log("[" + phoneTag(acc.phone) + "] 会话异常(" + e.message + ")，重建后重试");
    }
  }
  var userinfo = statusData.userinfo || {};
  var accDays = userinfo.accumulateTimes != null ? userinfo.accumulateTimes : "?";
  var signedToday = (statusData.markstatus || []).some(function (d) { return d.date === today && d.status === "1"; });
  log("[" + phoneTag(acc.phone) + "] 当前累计签到 " + accDays + " 天，今日" + (signedToday ? "已签" : "未签"));
  var ok = true;
  if (signedToday) {
    lines.push("今日已签到（累计 " + accDays + " 天），无需操作");
  } else {
    var result = await doMark(session, today);
    var code = result.code, msg = result.msg || "", status = result.status || "";
    log("[" + phoneTag(acc.phone) + "] domark 响应: code=" + code + " status=" + status + " msg=" + msg);
    if (code === "SUCCESS" || msg.indexOf("已签") >= 0 || status === "HAVE_MARKED") {
      var prize = parsePrize(result);
      try {
        var nd = await queryMarkstatus(session);
        accDays = ((nd.userinfo || {}).accumulateTimes != null) ? nd.userinfo.accumulateTimes : accDays;
        statusData = nd;
      } catch (e) {}
      if (status === "HAVE_MARKED") {
        lines.push("今日已签到过（服务端幂等），累计 " + accDays + " 天");
      } else {
        lines.push("签到成功！累计 " + accDays + " 天");
        if (prize) lines.push("获得奖品: " + prize);
        else if (status === "PRIZE_NO_CONFIG") lines.push("今日无单日奖品（累计/连签奖励见下方领奖结果）");
      }
    } else {
      lines.push("签到失败: " + code + " / " + status + " / " + msg);
      ok = false;
    }
  }
  if (statusData) {
    try {
      var latest = signedToday ? statusData : await queryMarkstatus(session);
      var chances = latest.taskAwardChance || [];
      if (!chances.length) {
        log("[" + phoneTag(acc.phone) + "] 当前无可领取的累计/连签奖励");
      } else {
        var claims = await claimTaskAwards(session, latest);
        claims.forEach(function (c) { lines.push("[领奖] " + c); });
      }
    } catch (e) {
      lines.push("[领奖] 尝试失败: " + e.message);
    }
  }
  return { ok: ok, lines: lines, accDays: accDays };
}

async function runKeepalive(acc) {
  var session = await exchangeSession(acc);
  var tok = session.sessionCookie.value || "";
  return { ok: true, lines: ["会话保活成功（" + session.sessionCookie.name + "=" + tok.slice(0, 12) + "...）"] };
}

function saveStatus(ok, detail) {
  try {
    var prev = {};
    try { prev = JSON.parse(storeRead(STATUS_KEY) || "{}"); } catch (e) {}
    prev.last_run = new Date().toISOString();
    prev.last_ok = !!ok;
    prev.detail = detail;
    storeWrite(JSON.stringify(prev), STATUS_KEY);
  } catch (e) {}
}

async function main() {
  var params = parseParams();
  var mode = String(params.mode || DEFAULT_MODE).toLowerCase();
  if (mode !== "keepalive" && mode !== "checkin") mode = "checkin";

  var acc = readAccount(params);
  if (!acc) {
    var tip = "未配置凭证\n\n请先抓取 appTokenLogin 请求体：\n1. 确保模块已安装且抓包开关开启；\n2. 打开中国移动 App → 我的 → 签到有礼，等页面加载完；\n3. 收到「✅ 中国移动凭证已更新」通知后再运行签到。\n\n抓不到时请用 Stream/Proxyman 手动抓包，把 appTokenLogin 请求体 JSON 用 #account=<URL 编码 JSON> 加在任务 URL 后面。";
    notify("中国移动 ❌ 未配置凭证", "", tip);
    log(tip);
    saveStatus(false, "未配置凭证");
    done();
    return;
  }
  var tag = phoneTag(acc.phone);
  if (!acc.app_token) {
    notify("中国移动 ❌ 签到失败", "", "👤 " + tag + "\n缺少 token（抓包 appTokenLogin 请求体的 token 字段）");
    saveStatus(false, "缺少 token");
    done();
    return;
  }
  if (!acc.phone || !/^1\d{10}$/.test(acc.phone)) {
    notify("中国移动 ❌ 签到失败", "", "👤 " + tag + "\n缺少合法手机号（抓包 JSON 需含 userCheckId 或 phone 字段）");
    saveStatus(false, "缺少合法手机号");
    done();
    return;
  }

  try {
    var res = mode === "keepalive" ? await runKeepalive(acc) : await runCheckin(acc);
    var body = "👤 " + tag + "\n" + res.lines.join("\n");
    if (mode === "keepalive") {
      // 保活成功不打扰，只记日志；失败才通知
      if (!res.ok) notify("中国移动 ❌ 会话保活失败", "", body);
      else log("[" + tag + "] 保活成功");
    } else {
      notify("中国移动 " + (res.ok ? "✅ 签到完成" : "❌ 签到失败"), "", body);
    }
    saveStatus(res.ok, body);
  } catch (e) {
    var isCred = /APP登录状态已过期|appTokenLogin 失败/.test(String(e.message || ""));
    var hint = isCred ? "\n凭证已失效（App 会话过期），请重新抓包更新凭证" : "";
    var errBody = "👤 " + tag + "\n❌ " + (mode === "keepalive" ? "保活失败" : "签到失败") + ": " + (e.message || e) + hint;
    notify("中国移动 ❌ " + (mode === "keepalive" ? "保活失败" : "签到失败"), "", errBody);
    log("[" + tag + "] 失败: " + (e.message || e));
    saveStatus(false, errBody);
  }
  done();
}

main();
