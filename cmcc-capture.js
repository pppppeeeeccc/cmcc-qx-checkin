// 中国移动 App 签到凭证自动抓取 —— Quantumult X 专用版
// 版本：2026-12-08.qx2（新接口 ActSignIn2023）
// 触发：QX 重写规则命中 https://h5.bj.10086.cn/ActSignIn2023/ 下任意请求时，
// 本脚本从请求 URL 中提取 token=（每次会话变化的 UUID）和 constId=（doPrize 请求才有），
// 连同 Referer（签到页地址）保存到 $prefs（键 cmcc_token_v2），签到脚本下次运行即用。
// 只在 token 变化时通知一次。结束时把原始请求体原样放回，不影响 App 本次请求。
// 注意：打开签到页只抓到 token；constId 需点一次「签到」让 App 发出 doPrize 请求后才能抓到。
// 抓不到 constId 时签到脚本会用 2026-12-08 实测值作默认值。

const STORE_KEY = "cmcc_token_v2";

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

function param(url, name) {
  var m = String(url || "").match(new RegExp("[?&]" + name + "=([^&#]*)"));
  return m ? decodeURIComponent(m[1]) : "";
}

function main() {
  var url = "";
  try {
    if (typeof $request !== "undefined") {
      url = $request.url || "";
      if ($request.body) requestBody = $request.body;
    }
  } catch (e) {}

  var token = param(url, "token");
  var constId = param(url, "constId");
  var referer = "";
  try {
    if (typeof $request !== "undefined" && $request.headers) {
      referer = $request.headers.Referer || $request.headers.referer || "";
    }
  } catch (e) {}

  if (!token) {
    console.log("[中国移动] ActSignIn2023 请求无 token，跳过");
    done();
    return;
  }

  var prev = null;
  try { prev = JSON.parse(storeRead(STORE_KEY) || "null"); } catch (e) {}

  var next = {
    token: token,
    constId: constId || (prev && prev.constId) || "",
    referer: referer || (prev && prev.referer) || "",
    saved_at: Date.now()
  };

  if (prev && prev.token === token && (!constId || prev.constId === constId)) {
    console.log("[中国移动] 凭证未变化，跳过通知");
    done();
    return;
  }

  storeWrite(JSON.stringify(next), STORE_KEY);
  notify(
    "✅ 中国移动凭证已更新",
    "",
    "凭证已保存，签到脚本下次运行将使用新凭证。" + (next.constId ? "（签到动作参数已就绪）" : "（首次只抓到 token，点一次签到可补齐动作参数）")
  );
  console.log("[中国移动] 凭证已更新");
  done();
}

main();
