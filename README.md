# 中国移动 App 每日签到（Quantumult X 远程资源版）

每天 09:00 自动签到；每小时保活一次（成功静默，失败才通知）。

> 2026-12-08 更新到 v2：老接口 `wx.10086.cn/qwhdsso/appTokenLogin` 已确认作废，
> 现用新接口 `h5.bj.10086.cn/ActSignIn2023`（`getSignIn` 查状态，`doPrize?type=sign` 签到）。
> 上游 Surge/Python 仓库截至当日仍是老接口，不要直接照搬。

## v3：长期凭证（2026-12-10 新增，试验中）

v2 有个硬伤：签到页 token 服务端约 2 小时过期，v2 的保活只查状态、不续期，所以 09:00 能不能签，全看你最近有没有打开过 App 签到页。

v3 改走上游的长期凭证路线：抓一次 `appTokenLogin` 票据，脚本用它走 SSO 换会话并缓存一个账号级长期 jwt（30 天），每小时保活就是走一遍换会话（续期 jwt、重置票据 2 小时计时），签到用的新 token 每次现换。一次抓包，长期自动跑。

> 试验状态：SSO 换会话能不能给新签到页（h5.bj.10086.cn）换到 token，还没验证过。第一次手动跑 v3 签到会直接告诉你行不行。

### 安装（v2 不用动，v3 是另一套任务）

1. 重写资源点进去下拉刷新（同一个链接，已加 wx.10086.cn 抓包规则），确认开启。
   链接：`https://raw.githubusercontent.com/pppppeeeeccc/cmcc-qx-checkin/main/cmcc-rewrite.conf`
2. 任务图库加 v3：
   `https://raw.githubusercontent.com/pppppeeeeccc/cmcc-qx-checkin/main/gallery-v3.json`
   把「中国移动签到 v3」（每天 09:00）和「中国移动保活 v3」（每小时）两个任务都加上。
3. 抓一次长期凭证：把中国移动 App 从后台划掉，重新打开 → 我的 → 签到有礼，等页面完全加载，收到「✅ 中国移动长期凭证已更新」。
4. 长按「中国移动签到 v3」手动跑一次，看通知：
   - 显示签到完成 → v3 通了，之后每天 09:00 自动签到；
   - 显示 SSO 返回旧活动页 / appTokenLogin 失败 → v3 不适用，继续用 v2 半自动（凭证过期就打开 App 签到页刷新一次）。

### 注意

- 加了 wx.10086.cn 的抓包规则后，如果 App 打不开或登录失败，说明该域名被证书 pinning，马上告诉我，v3 抓包走不通，删掉这条规则就行，v2 不受影响。
- 长期凭证只存手机本地（`cmcc_account_v3`、`cmcc_jwt_v3`），不发聊天、不上传仓库。

## 安装（两步，都是粘一个链接）

**1. 重写资源（抓凭证用）**

QX → 配置文件 → 引用 → 资源 - 重写 → 添加，资源路径粘贴：

```
https://raw.githubusercontent.com/pppppeeeeccc/cmcc-qx-checkin/main/cmcc-rewrite.conf
```

标签填 `中国移动签到`。资源解析器不用开，这是原生 QX 格式。
这份资源自带重写规则和 `hostname = h5.bj.10086.cn`，不用再手动改配置。
如果之前加的是旧版，点进那条资源下拉刷新即可（链接没变）。

**2. 任务图库（签到 + 保活用）**

QX → 风车 → 任务 → 右上角任务仓库 → 添加图库，粘贴：

```
https://raw.githubusercontent.com/pppppeeeeccc/cmcc-qx-checkin/main/gallery.json
```

然后在图库里把「中国移动签到」（每天 09:00）和「中国移动保活」（每小时）两个任务都加上。
如果之前加的是旧版任务，把任务 URL 里的 `cdn.jsdelivr.net/gh/pppppeeeeccc/cmcc-qx-checkin@main/`
换成 `raw.githubusercontent.com/pppppeeeeccc/cmcc-qx-checkin/main/`，或删掉重加。

**3. 抓一次凭证**

- QX 设置里 MITM 开关打开，证书已安装并在 iOS 设置 → 通用 → 关于本机 → 证书信任设置里信任。
- 打开中国移动 App → 我的 → 签到有礼，等页面完全加载，QX 会弹「✅ 中国移动凭证已更新」。
- 点一次「签到」可顺手把签到动作参数（constId）也抓下来；抓不到时脚本会用 2026-12-08 实测值作默认值。
- 之后每天 09:00 自动签到，第一次运行前建议长按「中国移动签到」任务手动跑一次验证。
  注意：当天已经在 App 里签过时，手动跑会显示「今日已签到」，这是正常的，真正验证是次日 09:00。

## 原理

- 打开签到页时，App 请求 `h5.bj.10086.cn/ActSignIn2023/*`，URL 里带 `token=`（每次会话变化的 UUID）。
  重写脚本把 token、constId（doPrize 请求才有）和 Referer（签到页地址）存到手机本地 `$prefs`
  （键 `cmcc_token_v2`），只在 token 变化时通知一次。
- 签到脚本先调 `getSignIn` 查状态（返回 `isSignIn`），未签时调 `doPrize?type=sign` 签到，
  再调一次 `getSignIn` 复核。两个接口都是 POST 空请求体，参数放 URL 里。
- token 每次会话都会变，失效后脚本会通知，重新打开一次签到页即可刷新。

## 凭证只存手机

token 只保存在用户手机本地，不会发到聊天里，也不会上传到本仓库。本仓库只有脚本和配置。

## 手动备用（抓包脚本失效时）

如果 QX 解不开请求，把签到页任意 `ActSignIn2023` 请求 URL 里的 `token=` 值
（不要发给别人）加在任务 URL 后面：

```
https://raw.githubusercontent.com/pppppeeeeccc/cmcc-qx-checkin/main/cmcc.js#token=<uuid>
```

保活任务同样处理（用 `cmcc-keepalive.js#token=...`）。`#token=` 优先于本地存储。

## 没收到凭证提醒，先查这四点

1. 重写资源已更新到 v2 且开启（旧版主机名是 wx.10086.cn，新版是 h5.bj.10086.cn）。
2. MITM 三件套：QX 里 MITM 开着、证书装了且在 iOS 里信任了、重写资源里的 hostname 生效。
3. 先把中国移动 App 从后台划掉，重新打开 → 我的 → 签到有礼，等页面完全加载。页面已经开着时，请求可能早就发完了。
4. 还不行大概率是 App 做了证书 pinning，QX 解不开请求，改走上面的手动备用。

## 本版暂不做的事

- 累计 / 连签奖励领取（`queryAwardInfo` 领奖接口还没确认），先只做每天签到；领奖请先在 App 里手动领。

## 风险提示

绕过 App 正常操作可能违反服务条款、触发风控，奖励不大，用户自行决定。

## 文件

- `cmcc.js` — 签到入口（每天 09:00）
- `cmcc-keepalive.js` — 保活入口（每小时）
- `cmcc-capture.js` — 抓包脚本（重写规则触发）
- `cmcc-rewrite.conf` — 重写资源（规则 + MitM 主机名）
- `gallery.json` — QX 任务图库
- `cmcc-v3.js` — v3 签到/保活入口（长期凭证版，`#mode` 区分）
- `cmcc-v3-capture.js` — v3 长期凭证抓包脚本
- `gallery-v3.json` — v3 任务图库
