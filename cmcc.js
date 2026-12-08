// 中国移动 App「签到有礼」自动签到 —— Quantumult X 专用版
// 版本：2026-12-08.qx2（新接口 ActSignIn2023；老接口 wx.10086.cn/qwhdsso 已于 2026-12-08 确认作废）
// 接口（2026-12-08 实抓确认）：
//   查状态：POST https://h5.bj.10086.cn/ActSignIn2023/getSignIn/JT/ActSignIn2023JT?token=<uuid>&transactionid=<ms>
//           空请求体；返回 {result:0, errmsg:"OK", isSignIn:bool, signInList:[{signInDate, signInPrize}]}
//   签到：  POST https://h5.bj.10086.cn/ActSignIn2023/doPrize/JT/ActSignIn2023JT?token=<uuid>&type=sign&constId=<constId>&transactionid=<ms>
//           空请求体；返回 {result:0, errmsg:"OK", prizeList:[{prizeName:"50MB流量", ...}]}
// 凭证：token 为每次会话变化的 UUID（在签到页请求 URL 里），由 cmcc-capture.js 从 ActSignIn2023 请求
//       URL 中提取保存（$prefs 键 cmcc_token_v2）；constId 随 doPrize 请求出现时一并保存，
//       抓不到时用 2026-12-08 实测值作默认值。
// 模式：任务 URL 后加 #mode=checkin（默认，每天 09:00）或 #mode=keepalive（每小时保活）。
//       也可以直接加 #token=<uuid> 手动指定 token（优先于本地存储）。
// 保活成功不发通知，只在失败时通知；签到每次都通知结果。

const DEFAULT_MODE = "checkin";
const VERSION = "2026-12-08.qx2";
const BASE = "https://h5.bj.10086.cn";
const SIGNIN_PATH = "/ActSignIn2023/getSignIn/JT/ActSignIn2023JT";
const DOPRIZE_PATH = "/ActSignIn2023/doPrize/JT/ActSignIn2023JT";
const UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148/wkwebview leadeon/12.5.9/CMCCIT";
const DEFAULT_REFERER = BASE + "/cmcc_app/checkin/index.html?channelId=P0000132551";
const DEFAULT_CONST_ID = "6b176d27t5zfR1oPP1twHXQxwE6hd4L9YquJfk01";
const TOKEN_KEY = "cmcc_token_v2";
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

function jsonSafe(text) { try { return JSON.parse(text); } catch (e) { return null; } }

function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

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

function readToken(params) {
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

function apiHeaders(referer) {
  return {
    "accept": "application/json, text/plain, */*",
    "origin": BASE,
    "referer": referer,
    "user-agent": UA,
    "accept-language": "zh-CN,zh-Hans;q=0.9"
  };
}

function httpPost(url, referer) {
  return new Promise(function (resolve, reject) {
    $task.fetch({ url: url, method: "POST", headers: apiHeaders(referer) }).then(function (resp) {
      resolve({ status: resp.statusCode, body: resp.body });
    }).catch(reject);
  });
}

function getSignIn(t) {
  var url = BASE + SIGNIN_PATH + "?token=" + encodeURIComponent(t.token) + "&transactionid=" + Date.now();
  return httpPost(url, t.referer).then(function (r) {
    if (r.status < 200 || r.status >= 400) throw new Error("getSignIn HTTP " + r.status);
    var j = jsonSafe(r.body);
    if (!j || typeof j.result === "undefined") throw new Error("getSignIn 返回异常");
    return j;
  });
}

function doPrize(t) {
  var url = BASE + DOPRIZE_PATH + "?token=" + encodeURIComponent(t.token) + "&type=sign&constId=" + encodeURIComponent(t.constId) + "&transactionid=" + Date.now();
  return httpPost(url, t.referer).then(function (r) {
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

  var t = readToken(params);
  if (!t.token) {
    var tip = "未配置凭证\n\n请先抓取签到 token：\n1. 确保重写资源已更新且开启（主机名 h5.bj.10086.cn）；\n2. 打开中国移动 App → 我的 → 签到有礼，等页面完全加载；\n3. 收到「✅ 中国移动凭证已更新」通知后再运行签到。\n\n也可以把 #token=<uuid> 直接加在任务 URL 后面手动指定。";
    notify("中国移动 ❌ 未配置凭证", "", tip);
    log(tip);
    saveStatus(false, "未配置凭证");
    done();
    return;
  }

  try {
    var res = mode === "keepalive" ? await runKeepalive(t) : await runCheckin(t);
    var body = res.lines.join("\n");
    if (mode === "keepalive") {
      // 保活成功不打扰，只记日志；失败才通知
      if (!res.ok) notify("中国移动 ❌ 会话保活失败", "", body);
      else log("保活成功");
    } else {
      notify("中国移动 " + (res.ok ? "✅ 签到完成" : "❌ 签到失败"), "", body);
    }
    saveStatus(res.ok, body);
  } catch (e) {
    var errBody = "❌ " + (mode === "keepalive" ? "保活失败" : "签到失败") + ": " + (e.message || e) + "\n凭证可能已失效，请打开 App 签到页刷新一次。";
    notify("中国移动 ❌ " + (mode === "keepalive" ? "保活失败" : "签到失败"), "", errBody);
    log("失败: " + (e.message || e));
    saveStatus(false, errBody);
  }
  done();
}

main();
