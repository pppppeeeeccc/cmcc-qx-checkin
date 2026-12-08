# 中国移动 App 每日签到（Quantumult X 远程资源版）

每天 09:00 自动签到并领取累计 / 连签奖励；每小时保活一次（成功静默，失败才通知）。

## 安装（两步，都是粘一个链接）

**1. 重写资源（抓凭证用）**

QX → 配置文件 → 引用 → 资源 - 重写 → 添加，资源路径粘贴：

```
https://cdn.jsdelivr.net/gh/pppppeeeeccc/cmcc-qx-checkin@main/cmcc-rewrite.conf
```

标签填 `中国移动签到`。资源解析器不用开，这是原生 QX 格式。
这份资源自带重写规则和 `[mitm] hostname = wx.10086.cn`，不用再手动改配置。

**2. 任务图库（签到 + 保活用）**

QX → 风车 → 任务 → 右上角任务仓库 → 添加图库，粘贴：

```
https://cdn.jsdelivr.net/gh/pppppeeeeccc/cmcc-qx-checkin@main/gallery.json
```

然后在图库里把「中国移动签到」（每天 09:00）和「中国移动保活」（每小时）两个任务都加上。

**3. 抓一次凭证**

- QX 设置里 MITM 开关打开，证书已安装并在 iOS 设置 → 通用 → 关于本机 → 证书信任设置里信任。
- 打开中国移动 App → 我的 → 签到有礼，等页面完全加载，QX 会弹「✅ 中国移动凭证已更新」。
- 之后每天 09:00 自动签到，第一次运行前建议长按「中国移动签到」任务手动跑一次验证。

## 原理

- 打开签到页时，App 请求 `POST wx.10086.cn/qwhdsso/appTokenLogin`，重写脚本把该请求的 JSON 请求体（登录票据）存到手机本地 `$prefs`（键 `cmcc_account`），只在凭证变化时通知一次。
- 签到脚本优先用缓存的 30 天 JWT 续期，失败回落 App 票据重新登录；会话建立后查状态、必要时签到、再领奖；会话异常时重建重试一次。
- 票据服务端约 2 小时过期，每小时保活重置计时。App 退出登录或被踢下线后凭证彻底失效，须重新打开签到页抓取。

## 凭证只存手机

登录票据只保存在用户手机本地，不会发到聊天里，也不会上传到本仓库。本仓库只有脚本和配置。

## 手动备用（抓包脚本失效时）

如果 App 做了证书 pinning、QX 解不开请求体，改用 Stream / Proxyman 手动抓 `appTokenLogin` 的请求体 JSON，URL 编码后加在任务 URL 后面：

```
https://cdn.jsdelivr.net/gh/pppppeeeeccc/cmcc-qx-checkin@main/cmcc.js#account=%7B%22token%22%3A%22...%22%7D
```

保活任务同样处理（用 `cmcc-keepalive.js#account=...`）。`#account=` 优先于本地存储。

## 没收到凭证提醒，先查这四点

1. 重写资源已添加且开启（不是只加了图库）。
2. MITM 三件套：QX 里 MITM 开着、证书装了且在 iOS 里信任了、重写资源里的 hostname 生效。
3. 先把中国移动 App 从后台划掉，重新打开 → 我的 → 签到有礼，等页面完全加载。页面已经开着时，请求可能早就发完了。
4. 还不行大概率是 App 做了证书 pinning，QX 解不开请求体，改走上面的手动备用。

## 风险提示

绕过 App 正常操作可能违反服务条款、触发风控，奖励不大，用户自行决定。

## 文件

- `cmcc.js` — 签到入口（每天 09:00）
- `cmcc-keepalive.js` — 保活入口（每小时）
- `cmcc-capture.js` — 抓包脚本（重写规则触发）
- `cmcc-rewrite.conf` — 重写资源（规则 + MitM 主机名）
- `gallery.json` — QX 任务图库
