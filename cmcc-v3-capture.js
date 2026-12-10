// 中国移动 App 长期凭证抓取 —— Quantumult X 专用版（v3）
// 触发：QX 重写规则命中 https://wx.10086.cn/qwhdsso/appTokenLogin 时，
// 本脚本从请求体 JSON 中提取 token / userCheckId / provinceCode / cityCode /
// carrierOperator / appVersionCode，保存到 $prefs（键 cmcc_account_v3），
// v3 签到脚本下次运行即用它走 SSO 换会话、缓存长期 jwt。
// 只在 token 变化时通知一次。结束时把原始请求体原样放回，不影响 App 本次请求。
// 注意：匹配规则结尾不要加 $，真实请求带 ?sid=... 参数。

const STORE_KEY = "cmcc_account_v3";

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
  console.log("[中国移动 v3] " + title + " " + (sub || "") + " " + (body || ""));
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
  var url = "";
  try {
    if (typeof $request !== "undefined") {
      url = $request.url || "";
      if ($request.body) requestBody = $request.body;
    }
  } catch (e) {}

  var obj = null;
  try { obj = JSON.parse(requestBody || ""); } catch (e) {}

  if (!obj || typeof obj !== "object" || !obj.token) {
    console.log("[中国移动 v3] appTokenLogin 请求无有效请求体，跳过");
    done();
    return;
  }
  if (!obj.userCheckId || !obj.provinceCode || !obj.cityCode) {
    console.log("[中国移动 v3] 请求体缺少 userCheckId/provinceCode/cityCode，跳过");
    done();
    return;
  }

  var next = {
    token: String(obj.token),
    userCheckId: String(obj.userCheckId),
    provinceCode: String(obj.provinceCode),
    cityCode: String(obj.cityCode),
    carrierOperator: obj.carrierOperator ? String(obj.carrierOperator) : "",
    appVersionCode: obj.appVersionCode ? String(obj.appVersionCode) : "",
    saved_at: Date.now()
  };

  var prev = null;
  try { prev = JSON.parse(storeRead(STORE_KEY) || "null"); } catch (e) {}

  if (prev && prev.token === next.token) {
    console.log("[中国移动 v3] 长期凭证未变化，跳过通知");
    done();
    return;
  }

  storeWrite(JSON.stringify(next), STORE_KEY);
  notify(
    "✅ 中国移动长期凭证已更新",
    "",
    "长期凭证已保存，v3 签到/保活下次运行将用它换长期 jwt，不用再抓。"
  );
  console.log("[中国移动 v3] 长期凭证已更新");
  done();
}

main();
