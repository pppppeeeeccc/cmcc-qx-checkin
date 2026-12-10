// 中国移动 App「签到有礼」自动签到 —— Quantumult X v3（长期凭证版）
// 版本：2026-12-10.qx3
// 背景：v2 的签到页 token 服务端约 2 小时过期，v2 保活只查状态、不续期，
//       所以 09:00 能不能签全看最近有没有打开过 App 签到页。
// v3 路线（上游 jiuyueqingcheng/cmcc-surge-checkin 与 Rex-Du/cmcc-auto-web 的做法）：
//   1. 抓一次 appTokenLogin 请求体（cmcc-v3-capture.js 存 $prefs cmcc_account_v3）；
//   2. 每次运行走 SSO 换会话：GET /qwhdsso/login 取一次性 sid，
//      POST 登录地址换活动页 URL，响应里带长期 jwt（缓存 $prefs cmcc_jwt_v3，30 天）；
//   3. 每小时保活 = 走一遍换会话（续期 jwt、重置 app_token 2 小时计时）；
//   4. 从活动页 URL 里取新 token，调新接口 ActSignIn2023 签到。
// 试验状态：SSO 换会话能不能给新签到页（h5.bj.10086.cn）换到 token 尚未验证，
//   第一次手动跑会直接报结果；不行就继续用 v2 半自动。
// 接口（2026-12-08 实抓确认）：
//   查状态：POST https://h5.bj.10086.cn/ActSignIn2023/getSignIn/JT/ActSignIn2023JT?token=<uuid>&transactionid=<ms>
//           空请求体；返回 {result:0, errmsg:"OK", isSignIn:bool, signInList:[{signInDate, signInPrize}]}
//   签到：  POST https://h5.bj.10086.cn/ActSignIn2023/doPrize/JT/ActSignIn2023JT?token=<uuid>&type=sign&constId=<constId>&transactionid=<ms>
//           空请求体；返回 {result:0, errmsg:"OK", prizeList:[{prizeName:"50MB流量", ...}]}
// 模式：任务 URL 后加 #mode=checkin（默认，每天 09:00）或 #mode=keepalive（每小时保活）。
//       也可以直接加 #token=<uuid> 手动指定签到 token（跳过换会话，优先于一切）。
// 保活成功不发通知，只在失败时通知；签到每次都通知结果。

const DEFAULT_MODE = "checkin";
const VERSION = "2026-12-10.qx3";
const H5_BASE = "https://h5.bj.10086.cn";
const SSO_BASE = "https://wx.10086.cn";
const SSO_LOGIN = SSO_BASE + "/qwhdsso/login";
const SIGNIN_PAGE = H5_BASE + "/cmcc_app/checkin/index.html?channelId=P0000132551";
const SIGNIN_PATH = "/ActSignIn2023/getSignIn/JT/ActSignIn2023JT";
const DOPRIZE_PATH = "/ActSignIn2023/doPrize/JT/ActSignIn2023JT";
const UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148/wkwebview leadeon/12.5.9/CMCCIT";
const DEFAULT_REFERER = SIGNIN_PAGE;
const DEFAULT_CONST_ID = "6b176d27t5zfR1oPP1twHXQxwE6hd4L9YquJfk01";
const ACCOUNT_KEY = "cmcc_account_v3";
const JWT_KEY = "cmcc_jwt_v3";
const TOKEN_KEY = "cmcc_token_v2";
const STATUS_KEY = "cmcc_status_v3";
const JWT_TTL_MS = 30 * 86400 * 1000;

function log(msg) { console.log("[中国移动 v3] " + msg); }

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

function jsonSafe(text) { try { return JSON.parse(text); } catch (e) { return null; } }

// 参数：优先读 QX 的 URL hash（$environment.sourcePath 的 # 后部分），
// 其次兼容 $argument（Surge/Loon 写法），都没有则默认。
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

function httpGet(url, headers) {
  return new Promise(function (resolve, reject) {
    $task.fetch({ url: url, method: "GET", headers: headers || {} }).then(function (resp) {
      resolve({ status: resp.statusCode, body: resp.body, headers: resp.headers || {} });
    }).catch(reject);
  });
}

function httpPost(url, headers, body) {
  return new Promise(function (resolve, reject) {
    $task.fetch({ url: url, method: "POST", headers: headers || {}, body: body }).then(function (resp) {
      resolve({ status: resp.statusCode, body: resp.body, headers: resp.headers || {} });
    }).catch(reject);
  });
}

function httpPostJson(url, obj) {
  return httpPost(url, {
    "user-agent": UA,
    "content-type": "application/json;charset=UTF-8",
    "accept": "application/json, text/plain, */*"
  }, JSON.stringify(obj)).then(function (r) {
    if (r.status < 200 || r.status >= 400) throw new Error("登录请求 HTTP " + r.status);
    return r;
  });
}

function readAccount() {
  try {
    var a = jsonSafe(storeRead(ACCOUNT_KEY) || "");
    if (a && a.token && a.userCheckId && a.provinceCode && a.cityCode) return a;
  } catch (e) {}
  return null;
}

function loadJwtCache() {
  try {
    var d = jsonSafe(storeRead(JWT_KEY) || "");
    if (d && d.jwt && (Date.now() - (d.saved_at || 0) < JWT_TTL_MS)) {
      return { jwt: d.jwt, first_seen: d.first_seen || d.saved_at || Date.now() };
    }
  } catch (e) {}
  return null;
}

function saveJwtCache(jwt) {
  try {
    var old = {};
    try { old = jsonSafe(storeRead(JWT_KEY) || "") || {}; } catch (e) {}
    var first_seen = old.first_seen || Date.now();
    storeWrite(JSON.stringify({ jwt: jwt, first_seen: first_seen, saved_at: Date.now() }), JWT_KEY);
  } catch (e) {}
}

// SSO 换会话：返回 {token, viaJwt}；token 为新签到页的 ActSignIn2023 token。
async function exchangeSession(acc) {
  // ① 登录中转页，取一次性 sid
  var page = await httpGet(SSO_LOGIN + "?dlwmh=true&actUrl=" + encodeURIComponent(SIGNIN_PAGE), {
    "user-agent": UA,
    "accept-language": "zh-CN,zh-Hans;q=0.9"
  });
  if (page.status < 200 || page.status >= 400) {
    throw new Error("登录页请求失败（HTTP " + page.status + "），SSO 入口可能已变更");
  }
  var m = String(page.body || "").match(/loginPath\s*=\s*'([^']+)'/);
  if (!m) throw new Error("登录页未返回 sid，SSO 入口可能已变更");
  var loginPath = m[1];
  var loginUrl = loginPath.indexOf("/qwhdsso") === 0 ? SSO_BASE + loginPath : SSO_BASE + "/qwhdsso" + loginPath;

  var baseBody = {};
  if (acc.provinceCode) baseBody.provinceCode = acc.provinceCode;
  if (acc.cityCode) baseBody.cityCode = acc.cityCode;
  if (acc.userCheckId) baseBody.userCheckId = acc.userCheckId;
  if (acc.carrierOperator) baseBody.carrierOperator = acc.carrierOperator;
  if (acc.appVersionCode) baseBody.appVersionCode = acc.appVersionCode;
  baseBody.took = 120 + Math.floor(Math.random() * 781);

  // ② 优先用缓存 jwt 续期
  var cached = loadJwtCache();
  var resp = null;
  var viaJwt = false;
  if (cached) {
    try {
      var r = await httpPostJson(loginUrl, Object.assign({}, baseBody, { jwtToken: cached.jwt, token: acc.token }));
      var cand = jsonSafe(r.body) || {};
      if (cand.code === "SUCCESS") {
        resp = cand;
        viaJwt = true;
        log("jwt 续期成功（凭证链已 " + ((Date.now() - cached.first_seen) / 86400000).toFixed(1) + " 天）");
      } else {
        log("jwt 续期失败(" + (cand.msg || cand.code) + ")，回落 appTokenLogin 引导");
      }
    } catch (e) {
      log("jwt 续期异常(" + (e.message || e) + ")，回落 appTokenLogin 引导");
    }
  }

  // ③ 回落：app_token 引导登录（首次配置或 jwt 失效后）
  if (!resp) {
    var r2 = await httpPostJson(loginUrl, Object.assign({}, baseBody, { jwtToken: null, token: acc.token }));
    resp = jsonSafe(r2.body) || {};
    if (resp.code !== "SUCCESS") {
      throw new Error("appTokenLogin 失败: " + (resp.code || "?") + " " + (resp.msg || "") + " —— 通常是 app_token 过期，请重新抓包更新凭证");
    }
  }

  var data = resp.data || {};
  if (data.jwt) saveJwtCache(data.jwt);
  if (!data.url) throw new Error("登录未返回活动页 URL");
  var host = "";
  try { host = String(data.url).match(/^https?:\/\/([^\/\?#]+)/)[1]; } catch (e) {}
  if (host !== "h5.bj.10086.cn") {
    throw new Error("SSO 返回的是 " + (host || "未知") + " 活动页，未给新签到页 token，v3 不适用");
  }
  var tm = String(data.url).match(/[?&]token=([^&#]*)/);
  if (!tm || !tm[1]) throw new Error("活动页 URL 里没有 token，v3 不适用");
  var token = decodeURIComponent(tm[1]);

  // ④ 顺手打开一次活动页（与 App 内打开签到页等价的激活步骤），失败不致命
  try {
    await httpGet(data.url, {
      "user-agent": UA,
      "accept-language": "zh-CN,zh-Hans;q=0.9",
      "referer": SIGNIN_PAGE
    });
  } catch (e) {
    log("活动页打开失败（" + (e.message || e) + "），继续用 token 试签到");
  }

  return { token: token, viaJwt: viaJwt };
}

// 把现换的 token 同步给 v2 的存储（constId/Referer 沿用已存的），方便 v2 手动跑也能用。
function saveFreshToken(token) {
  try {
    var prev = {};
    try { prev = jsonSafe(storeRead(TOKEN_KEY) || "") || {}; } catch (e) {}
    storeWrite(JSON.stringify({
      token: token,
      constId: prev.constId || DEFAULT_CONST_ID,
      referer: prev.referer || DEFAULT_REFERER,
      saved_at: Date.now()
    }), TOKEN_KEY);
  } catch (e) {}
}

function readTokenParts(params) {
  var t = { token: "", constId: DEFAULT_CONST_ID, referer: DEFAULT_REFERER };
  try {
    var stored = jsonSafe(storeRead(TOKEN_KEY) || "");
    if (stored && stored.token) {
      t.token = stored.token;
      if (stored.constId) t.constId = stored.constId;
      if (stored.referer) t.referer = stored.referer;
    }
  } catch (e) {}
  if (params.token) t.token = params.token;
  if (params.constId) t.constId = params.constId;
  if (params.referer) t.referer = params.referer;
  return t;
}

function actHeaders(referer) {
  return {
    "accept": "application/json, text/plain, */*",
    "origin": H5_BASE,
    "referer": referer,
    "user-agent": UA,
    "accept-language": "zh-CN,zh-Hans;q=0.9"
  };
}

function getSignIn(t) {
  var url = H5_BASE + SIGNIN_PATH + "?token=" + encodeURIComponent(t.token) + "&transactionid=" + Date.now();
  return httpPost(url, actHeaders(t.referer)).then(function (r) {
    if (r.status < 200 || r.status >= 400) throw new Error("getSignIn HTTP " + r.status);
    var j = jsonSafe(r.body);
    if (!j || typeof j.result === "undefined") throw new Error("getSignIn 返回异常");
    return j;
  });
}

function doPrize(t) {
  var url = H5_BASE + DOPRIZE_PATH + "?token=" + encodeURIComponent(t.token) + "&type=sign&constId=" + encodeURIComponent(t.constId) + "&transactionid=" + Date.now();
  return httpPost(url, actHeaders(t.referer)).then(function (r) {
    if (r.status < 200 || r.status >= 400) throw new Error("doPrize HTTP " + r.status);
    var j = jsonSafe(r.body);
    if (!j || typeof j.result === "undefined") throw new Error("doPrize 返回异常");
    return j;
  });
}

function todayDash() {
  var d = new Date();
  var m = String(d.getMonth() + 1).padStart(2, "0");
  var day = String(d.getDate()).padStart(2, "0");
  return d.getFullYear() + "-" + m + "-" + day;
}

function prizeNames(list) {
  if (!Array.isArray(list)) return "";
  return list.map(function (p) { return p.prizeName || p.prizeDesc || ""; }).filter(Boolean).join("、");
}

function todayPrize(signInList) {
  if (!Array.isArray(signInList)) return "";
  var td = todayDash();
  for (var i = 0; i < signInList.length; i++) {
    if (signInList[i].signInDate === td) return signInList[i].signInPrize || "";
  }
  return "";
}

async function runCheckin(t) {
  var lines = [];
  var st = await getSignIn(t);
  if (st.result !== 0) throw new Error("查状态失败: result=" + st.result + " " + (st.errmsg || ""));
  if (st.isSignIn) {
    lines.push("今日已签到，无需操作");
    var p = todayPrize(st.signInList);
    if (p) lines.push("今日奖品: " + p);
    return { ok: true, lines: lines };
  }
  log("今日未签，执行 doPrize 签到");
  var dz = await doPrize(t);
  if (dz.result !== 0) {
    lines.push("签到失败: result=" + dz.result + " " + (dz.errmsg || ""));
    return { ok: false, lines: lines };
  }
  var names = prizeNames(dz.prizeList);
  lines.push("签到成功！" + (names ? (" 获得: " + names) : ""));
  try {
    var st2 = await getSignIn(t);
    if (st2.result === 0 && st2.isSignIn) lines.push("已复核：今日状态为已签到");
    else lines.push("复核提示：状态接口仍显示未签，请留意奖品是否到账");
  } catch (e) {
    lines.push("复核查询失败（" + e.message + "），以 doPrize 返回为准");
  }
  return { ok: true, lines: lines };
}

async function runKeepalive(t) {
  var st = await getSignIn(t);
  if (st.result !== 0) throw new Error("保活失败: result=" + st.result + " " + (st.errmsg || ""));
  return { ok: true, lines: ["保活成功（token 有效，今日" + (st.isSignIn ? "已签" : "未签") + "）"] };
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

  var acc = readAccount();
  if (!acc && !params.token) {
    var tip = "未配置长期凭证\n\n请先抓一次长期凭证：\n1. 重写资源下拉刷新（已加 wx.10086.cn 抓包规则），确认开启；\n2. 把中国移动 App 从后台划掉，重新打开 → 我的 → 签到有礼，等页面完全加载；\n3. 收到「✅ 中国移动长期凭证已更新」后再运行 v3 签到。\n\n如果 App 打不开或登录失败，说明该域名被证书 pinning，v3 抓包走不通，告诉我一声。";
    notify("中国移动 v3 ❌ 未配置长期凭证", "", tip);
    log(tip);
    saveStatus(false, "未配置长期凭证");
    done();
    return;
  }

  try {
    var t = readTokenParts(params);
    var chainDays = "";
    if (params.token) {
      t.token = params.token;
    } else {
      var ex = await exchangeSession(acc);
      t.token = ex.token;
      var c = loadJwtCache();
      if (c) chainDays = ((Date.now() - c.first_seen) / 86400000).toFixed(1);
      saveFreshToken(t.token);
    }
    var res = mode === "keepalive" ? await runKeepalive(t) : await runCheckin(t);
    var lines = res.lines.slice();
    if (chainDays !== "") lines.push("长期凭证已续期（凭证链 " + chainDays + " 天）");
    var body = lines.join("\n");
    if (mode === "keepalive") {
      // 保活成功不打扰，只记日志；失败才通知
      if (!res.ok) notify("中国移动 v3 ❌ 保活失败", "", body);
      else log("v3 保活成功" + (chainDays ? "（凭证链 " + chainDays + " 天）" : ""));
    } else {
      notify("中国移动 v3 " + (res.ok ? "✅ 签到完成" : "❌ 签到失败"), "", body);
    }
    saveStatus(res.ok, body);
  } catch (e) {
    var errBody = "❌ v3 " + (mode === "keepalive" ? "保活失败" : "签到失败") + ": " + (e.message || e) + "\n如 v3 持续失败，可先用 v2（打开 App 签到页刷新凭证后手动签到）。";
    notify("中国移动 v3 ❌ " + (mode === "keepalive" ? "保活失败" : "签到失败"), "", errBody);
    log("失败: " + (e.message || e));
    saveStatus(false, errBody);
  }
  done();
}

main();
