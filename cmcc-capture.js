// 中国移动 App 凭证自动抓取 —— Quantumult X 专用版
// 版本：2026-12-08.qx2
// 触发：QX 重写规则命中 POST https://wx.10086.cn/qwhdsso/appTokenLogin 时，
// 本脚本保存该请求的完整 JSON 请求体到 $prefs（键 cmcc_account），
// 签到脚本下次运行时用它换会话。只在凭证变化时通知一次。
// 本脚本结束时把原始请求体原样放回（$done({body})），不影响 App 本次请求。
// 注意：App 若做证书 pinning，MITM 抓不到请求体，此时请用 Stream/Proxyman
// 手动抓包，把 appTokenLogin 请求体 JSON 用 #account=<URL 编码 JSON>
// 加在签到任务 URL 后面。

const STORE_KEY = "cmcc_account";

var requestBody = "";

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

function notify(title, sub, body) {
  try {
    if (typeof $notify !== "undefined") { $notify(title, sub || "", body || ""); return; }
    if (typeof $notification !== "undefined") { $notification.post(title, sub || "", body || ""); return; }
  } catch (e) {}
  console.log("[中国移动] " + title + " " + (sub || "") + " " + (body || ""));
}

function done() {
  // script-request-body：把原始请求体原样放回，不影响 App 本次请求
  try {
    if (typeof $done !== "undefined") {
      if (requestBody) $done({ body: requestBody });
      else $done();
      return;
    }
  } catch (e) {}
}

function main() {
  var body = "";
  try {
    if (typeof $request !== "undefined" && $request.body) body = $request.body;
  } catch (e) {}
  requestBody = body;

  if (!body) {
    console.log("[中国移动] appTokenLogin 请求无 body，跳过");
    done();
    return;
  }

  var obj = null;
  try { obj = JSON.parse(body); } catch (e) {}

  if (!obj || typeof obj !== "object" || !obj.token) {
    console.log("[中国移动] appTokenLogin 请求体不是预期的 JSON（无 token 字段），跳过");
    done();
    return;
  }

  // 只保留签到需要的字段，存为规范 JSON
  var keep = {};
  ["token", "userCheckId", "provinceCode", "cityCode", "carrierOperator", "appVersionCode"].forEach(function (k) {
    if (obj[k] != null) keep[k] = obj[k];
  });

  var phone = "";
  try { if (obj.userCheckId) phone = String(parseInt(String(obj.userCheckId), 16)); } catch (e) {}

  var text = JSON.stringify(keep);
  var prev = storeRead(STORE_KEY) || "";

  if (prev === text) {
    console.log("[中国移动] 凭证未变化，跳过通知");
    done();
    return;
  }

  storeWrite(text, STORE_KEY);
  var tag = phone ? ("手机尾号 " + String(phone).slice(-4)) : "";
  notify("✅ 中国移动凭证已更新", tag, "凭证已保存，签到脚本下次运行将使用新凭证。");
  console.log("[中国移动] 凭证已更新" + (tag ? ("（" + tag + "）") : ""));
  done();
}

main();
