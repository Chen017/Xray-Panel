# Mihomo / Clash Verge Rev 订阅

保留现有 DNS、TUN、策略组和分流规则，只添加远程 `proxy-providers` 并在策略组引用它。订阅只提供节点，不会替换本地主配置。

## 1. 准备设备授权

使用支持 XHTTP 和 `age-secret-key` 的 Mihomo；本项目已用 v1.19.32 验证。Clash Verge Rev 的应用版本不等于内置核心版本，应检查实际核心。

在面板「设备与订阅」创建设备，选择节点、出口与模式：

| 模式 | 适用网络 |
| --- | --- |
| `split` | 客户端和节点都能使用 IPv4 + IPv6 |
| `single4` / `vision4` | 仅用 IPv4 |
| `single6` / `vision6` | 仅用 IPv6 |

在浏览器本地生成 age 密钥，保存仅显示一次的配置；私钥不会上传服务器。也可执行 `mihomo age keygen`，将 `age1…` 公钥填入面板，`AGE-SECRET-KEY-1…` 私钥留在客户端。

保存授权会自动部署设备独立 UUID。等有关 Agent 任务成功后再拉取，不需要先把旧配置重新部署一遍。手动生成密钥时，记得自行填入客户端私钥。

## 2. 合并 provider

优先使用面板生成的配置。下面是字段示例，URL、Token、私钥和 CF 凭据均需替换：

```yaml
proxy-providers:
  xray:
    type: http
    url: "https://sub.example.com/v1/subscriptions/设备ID"
    path: ./proxy_providers/xray.yaml
    interval: 3600
    proxy: Subscription Download
    age-secret-key: "AGE-SECRET-KEY-1本设备私钥"
    header:
      Authorization:
        - "Bearer 本设备的面板TOKEN"
      CF-Access-Client-Id:
        - "本设备的CF服务令牌Client ID"
      CF-Access-Client-Secret:
        - "本设备的CF服务令牌Secret"
    health-check:
      enable: true
      url: https://cp.cloudflare.com/generate_204
      interval: 300
```

已有 `proxy-providers` 时，只把 `xray` 子项合并进去，不要重复顶层键；每个 provider 使用独立的缓存路径。

订阅域名开启 Service Auth 时必须保留两个 CF 头，见 [Cloudflare 配置](cloudflare.md)。未启用该层认证才删除这两个头，保留面板的 Authorization。公钥已在面板登记，无需发送 `X-Age-Public-Key`。

同时追加下面的组到原 `proxy-groups` 列表。把 `Existing Proxy` 替换为你已有且独立可用的代理组名称；已有顶层列表时只追加组条目，不要再写一次 `proxy-groups:`。

```yaml
proxy-groups:
  - name: Subscription Download
    type: fallback
    hidden: true
    proxies:
      - Existing Proxy
      - DIRECT
    url: https://cp.cloudflare.com/generate_204
    interval: 60
    timeout: 5000
    lazy: false
    expected-status: 204
```

`hidden: true` 让支持该字段的客户端界面隐藏下载组，组仍在后台处理订阅请求。已导入旧配置的设备需在本地 `Subscription Download` 组补上这一行并重载；仅刷新 provider 不会修改本地策略组。字段说明见 [代理组通用字段](https://wiki.metacubex.one/config/proxy-groups/#hidden)。

先使用已有代理，健康检测失败后回退 `DIRECT`，恢复后重新优先代理。这不是每次订阅请求失败就立即直连重试；订阅服务器返回错误而检测正常时不会因此切换。

`Existing Proxy` 不得直接或间接引用 `Subscription Download`，也不能只依赖本次下载的 `xray` provider，否则可能循环依赖。首次没有节点缓存时，已有代理和直连至少一种必须能访问订阅域名；否则不能下载，需先准备独立可用的代理。检测 URL 也需在当前网络支持代理和直连，如被拦截可换成自己的稳定 HTTP 204 地址。

字段说明：[proxy-providers](https://wiki.metacubex.one/config/proxy-providers/)、[fallback](https://wiki.metacubex.one/config/proxy-groups/fallback/)。

## 3. 让策略组使用节点

在现有目标策略组的 `use` 列表追加 `xray`，其他成员和本地规则保留。例如：

```yaml
proxy-groups:
  - name: "节点选择"
    type: select
    proxies:
      - DIRECT
    use:
      - xray
```

这是合并示例，不要用它覆盖已有 `proxy-groups`。Clash Verge Rev 中保存到持久化本地配置或 Merge / Script 配置，避免修改生成的临时运行文件。重载后查看 provider 拉取状态；也可用 `mihomo -t -f config.yaml` 检查完整配置。

## 4. 自定义名称与顺序

统一命名：进入「节点管理 → 管理」，在草稿操作栏点击「订阅名称」。基础名称留空沿用备注，默认附加配置文件、出口和连接模式；也可给每一条填写**任意完整名称**，无需遵循命名规则。修改基础名称会恢复逐条默认名称，再按需填写完整名称。保存一次，所有有该节点授权的设备刷新 provider 后共用新名称，预览和加密订阅一致；无需部署 Xray 或更新 Agent。

旧设备名称会自动迁到节点。同一条线路的旧名称不一致时，采用最早授权设备的名称并在编辑窗口列出旧值；合并后重名的条目会自动区分。旧值保留在加密数据中供恢复，不能再覆盖新设置。已经移除且无法归属的历史条目仅保留在旧数据中。可在统一命名窗口核对或恢复默认。所有导出条目名称须唯一，不能使用 `DIRECT`、`Subscription Download` 等保留名称。

统一排序：进入「节点管理」，点击「所有节点」列表右侧的「节点排序」，上下移动并保存。列表顺序直接对应所有设备订阅及预览；设备只收到自己已授权且已发布的节点，同一节点的文件、出口和模式连续排列。新节点追加到末尾，暂时停用或未发布的节点保留位置，重新发布后回到原位置。旧的设备独立排序不再生效，无需逐台调整；刷新客户端 provider 即可，无需部署 Xray 或更新 Agent。客户端若另外按名称或延迟排序，显示顺序仍可能不同。

策略组用 `use: [xray]` 会自动载入新名称；如果本地规则、策略组或筛选表达式写死了旧节点名称，改名后也要相应修改。

## 5. 按设备设置下行 H2 窗口

在「设备与订阅」点击某台设备的「下行 H2 窗口」，可对每条已授权的 XHTTP 双栈分离节点独立开关和填写大小，不同配置文件与出口也可分别设置。默认关闭；启用时可输入 `1M`、`10M` 或 `1.5M`，其中 **1M = 1048576 字节（MiB）**。面板转换为整数字节，例如 `10M` 导出为：

```yaml
xhttp-opts:
  # 原有字段保留
  download-settings:
    # 原有下载连接字段保留
    max-receive-buffer-per-stream: 10485760
```

需要使用支持该字段的 Mihomo（上游 PR #3331 已合并）或对应 [Mihomo fork](https://github.com/Chen017/mihomo)。数值须大于 0，转换后不超过 2147483647 字节。关闭开关会移除此设备相应节点的参数，沿用核心默认行为。本设置通过 Mihomo YAML Provider 下发，作用于双栈分离的下载连接。

设置只影响所选设备，保存后手动刷新 provider 或等待订阅自动刷新即可；无需部署 Xray 或更新 Agent。改名和排序不会改变设置对应的节点。较大窗口可能改善吞吐，也可能增加内存和满载延迟，需要按链路实测。

## NAT IPv4 与线路 IPv6 分路

需要 [定制 Mihomo](https://github.com/Chen017/mihomo/releases/latest) 支持独立下行拨号与 Provider 内部前置代理引用。Panel 1.3.11 配置 NAT 上传时会在下载设置内显式导出 `dialer-proxy: ""`，使 IPv6 下载直连；反向分路则只对下载指定 NAT 入口。入口保持随机加密与零 RTT，关闭入口客户端 TFO。

选择「本机直出」也可通过 NAT 公开入口接入线路机。 同一条线路的多个出口使用同一个托管 NAT 入口时，订阅只发布一个共用的 NAT 入口。各出口继续使用独立的线路凭据。选择托管 NAT 后，订阅须等待线路机和 NAT 都部署成功。Panel 使用加密 Provider，Script 使用 Mihomo YAML。旧配置中的 IPv4 Vision 可继续直连原 NAT。重新选择 NAT 入口后，Vision IPv4 也会经过线路机并使用所选出口。

## 更新与排错

provider 默认每小时刷新，节点部署成功后下次拉取生效，也可手动刷新。控制中心故障时，已有 VPS 配置继续运行，客户端使用最后可用缓存；首次导入仍需服务可访问。

| 现象 | 检查 |
| --- | --- |
| 302 / HTML / Access 登录页 | 两个 CF 头、Service Auth 策略及令牌有效期 |
| 403 / 1010 | [Cloudflare 机器请求例外](cloudflare.md#troubleshoot) |
| 面板 JSON 401 | 设备 Token 是否撤销 / 轮换，是否误用 Agent Token |
| 503 / 节点为空 | 设备授权、UUID 部署任务、节点发布开关、所选模式的地址条件 |
| age 解密失败 | 私钥是否对应面板公钥，响应是否确实为 age armor |
| 能拉取但组内无节点 | 策略组是否添加 `use: [xray]` |

轮换面板 Token 后更新 Authorization；轮换 UUID 还需等待 VPS 同步；更换公钥时同步更换本地私钥。设备撤销无法抹除已下载配置，离线 VPS 需恢复在线后才能删除其旧 UUID。

本地 YAML 含真实 Token 和私钥，应作为凭据保管。官方字段说明见 [Mihomo proxy-providers](https://wiki.metacubex.one/config/proxy-providers/)。
