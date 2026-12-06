<div align="center">

<img src="docs/readme/icon.webp" alt="看山书房图标：刘看山捧着一本书" width="112">

<img src="docs/readme/banner.webp" alt="看山书房 · 知乎长文沉浸伴读 —— 看山不是山团队 · 知乎黑客松参赛作品" width="100%">

<br>

[![知乎黑客松参赛作品](https://img.shields.io/badge/%E7%9F%A5%E4%B9%8E%E9%BB%91%E5%AE%A2%E6%9D%BE-%E5%8F%82%E8%B5%9B%E4%BD%9C%E5%93%81-1772f6?style=flat-square)](https://hackathon-s3.event.zhihu.com/)
[![Tests](https://img.shields.io/github/actions/workflow/status/DumanHaoqian/kanshan-reading-room/test.yml?branch=main&label=tests&style=flat-square)](https://github.com/DumanHaoqian/kanshan-reading-room/actions/workflows/test.yml)
![自动化测试 188 个](https://img.shields.io/badge/%E8%87%AA%E5%8A%A8%E5%8C%96%E6%B5%8B%E8%AF%95-188%20%E4%B8%AA-2ea44f?style=flat-square)
![离线长文 204 篇](https://img.shields.io/badge/%E7%A6%BB%E7%BA%BF%E9%95%BF%E6%96%87-204%20%E7%AF%87-0f766e?style=flat-square)
![Python 3.10+ · 仅标准库](https://img.shields.io/badge/Python-3.10%2B%20%C2%B7%20%E4%BB%85%E6%A0%87%E5%87%86%E5%BA%93-3776ab?style=flat-square)
![前端 原生 JS · 零构建](https://img.shields.io/badge/%E5%89%8D%E7%AB%AF-%E5%8E%9F%E7%94%9F%20JS%20%C2%B7%20%E9%9B%B6%E6%9E%84%E5%BB%BA-c99a2e?style=flat-square)
[![License: MIT](https://img.shields.io/badge/license-MIT-6b7280?style=flat-square)](LICENSE)

**把一篇知乎长文，翻成一本有人陪你读的书。**

[**下载离线包**](https://github.com/DumanHaoqian/kanshan-reading-room/releases/latest/download/Reading-Assistant.zip) &nbsp;·&nbsp;
[功能一览](#features) &nbsp;·&nbsp;
[快速开始](#quick-start) &nbsp;·&nbsp;
[技术架构](#architecture) &nbsp;·&nbsp;
[使用手册](docs/USER_GUIDE.md) &nbsp;·&nbsp;
[团队](#team)

</div>

<br>

<p align="center">
  <img src="docs/readme/hero.webp" alt="在知乎文章页点「陪读」，正在读的段落翻成双页书本，再往后翻两页" width="100%">
  <br>
  <sub>在文章页点右下角的<b>陪读</b>，正在读的那一段直接翻成双页书本，刘看山捧着书陪在一旁。</sub>
</p>

## 我们想解决的问题

知乎上最有价值的内容，常常是几千字、带公式和插图的长回答。可它们挤在信息流里：一屏一屏往下划，读到一半走神就找不回位置，看不懂没人可问，读完转头就忘，也不知道下一篇读什么。

**看山书房**把知乎长文从信息流里请出来，放进一本书里，再请刘看山当你的读书搭子：

| 读长文时的难处 | 看山书房的做法 |
| --- | --- |
| 信息流里没有读书的节奏 | **双页书本**排版，字号随调随重排；**四种阅读样式**按读法切换 |
| 走神、跳行、找不回读到哪 | **阅读尺**一句一句往下走，换字号、换设备也能对准那一句 |
| 看不懂没人问，AI 的话又不敢全信 | 刘看山**读过全文**再和你聊，引用能**一键回到原文**核对 |
| 读完就忘，不知道下一篇读什么 | 收藏句子，**扭蛋机**抽出来重温，**阅读盲盒**照你的口味挑下一篇 |

<a id="features"></a>

## 功能一览

### 📖 双页书本 · 四种阅读样式

同一页书，四种读法，在顶栏一键切换，互不打架。标注全部在本地生成（中文分词 + 随书关键词 + 句内规则），不调用模型，离线也有；公式、表格和代码保留原排版。

<img src="docs/readme/styles.webp" alt="原文、阅读尺、词首色块、彩字批注四种阅读样式" width="100%">

### 📏 阅读尺：一句一句读，读到哪记到哪

段落铺上粉、黄、橙、薄荷绿四色分区，页边把手指着正在读的句子。按 **↓** 往下走一句，拖把手换句。位置按文章记在浏览器里，下次打开、换字号或换成手机，色带仍对准这一句。

<img src="docs/readme/ruler.webp" alt="阅读尺：按向下键，下划线逐句移动" width="100%">

### 💬 和看山聊聊：他读过全文，说的话能回到原文

第一次翻开一篇文章，看山会先把**整篇正文**（公式转成 TeX、表格保留行列、配图用图注）读一遍，然后在头顶问你一个问题。你可以接他的话，也可以问自己的，粘贴截图也行。

<table>
  <tr>
    <td width="42%" valign="top"><img src="docs/readme/chat.webp" alt="回答看山的提问，看山结合全文回复" width="100%"></td>
    <td width="58%" valign="top"><img src="docs/readme/evidence.webp" alt="点「看原文」，书页翻到引文并标亮原句" width="100%"></td>
  </tr>
  <tr>
    <td valign="top"><sub>点 <b>回答他</b> 接话：看山结合全文解释，对话摘要和最近 8 条消息记在本篇里，下次接着聊。</sub></td>
    <td valign="top"><sub><b>可验证的引用</b>：只有能在本篇<b>唯一定位</b>的原句，回答下才会出现 <b>看原文</b>。点它收起对话、翻到那一页、标亮原句。编不出来的引用，就没有这个按钮。</sub></td>
  </tr>
</table>

### 🎙️ 动嘴就能问

<table>
  <tr>
    <td width="50%"><img src="docs/readme/voice.webp" alt="点麦克风说话，再点一下，识别出的文字进入输入框" width="100%"></td>
    <td width="50%" valign="top">

点 **麦克风** 开始说，再点一下结束。浏览器把声音转成 16 kHz 单声道 WAV，服务端经 WebSocket 交给**豆包流式语音识别 2.0**，识别出的文字放进输入框，改好再发。

- 录音时按钮变红，外圈随音量起伏，旁边计时
- 最长 60 秒；没给麦克风权限、找不到设备或识别失败，都会直接说明原因
- 一个输入框搞定：📎 传图或粘贴截图、🎤 语音、圆形发送键

</td>
  </tr>
</table>

### 🥚 收藏一句话 → 扭蛋机重温 → 阅读盲盒挑下一篇

在书页上选中几个字，点 **收藏这句**，整句就进了你的收藏。

<img src="docs/readme/gashapon.webp" alt="刘看山跑到扭蛋机旁扭动旋钮，扭蛋滚出，打开是一句收藏过的话" width="100%">

<p align="center"><sub><b>看山扭蛋机</b>：看山跑过来扭旋钮，扭蛋滚出来，打开是一句你收藏过的话。每一轮每句只出一次；属于这篇的句子可以 <b>在书里找到</b>。登录知乎后，罩子里还会多出三颗看山挑的礼物蛋。</sub></p>

<img src="docs/readme/blindbox.webp" alt="页面变暗，刘看山拉开蝴蝶结掀开盒盖，标题卡从光里升起，随后打开那篇文章" width="100%">

<p align="center"><sub><b>阅读盲盒</b>：看山按你最近收藏的句子在知乎挑一篇最合口味的文章，标题打开前保密。拉开蝴蝶结、掀开盒盖，标题卡从光里升起，书页直接翻到那篇。打开过的不再推荐，按浏览器返回回到刚才那页。</sub></p>

### 🐶 刘看山：会跑，会换装，会提醒你歇一歇

<img src="docs/readme/wardrobe-strip.webp" alt="刘看山的 13 套造型：原皮和 12 套职业装" width="100%">

<table>
  <tr>
    <td width="30%"><img src="docs/readme/wardrobe.webp" alt="在设置刘看山面板里依次换上不同职业装" width="100%"></td>
    <td width="70%" valign="top">

- **13 套造型**：原皮和 12 套职业装，从旅行者、化学博士到刘大夫。捧书翻页、吹泡泡、跑步、扭蛋、拆盲盒都穿着同一套，跑到一半换装也不打断。
- **陪你读**：他捧着书站在书页一角；在同一页停留太久，他会吹破一个泡泡，问你「还在看这一页吗？」
- **陪你动**：点 **运动一下**，他会跑过左右书页再回来捧书；**摸摸头** 有回应。
- 大小 75%–300%、左右朝向都能调，选好的造型在首页、文章页和书页之间一直跟着你。
- 打开系统「减少动态效果」时，所有动画都换成静态提示。

</td>
  </tr>
</table>

### 🎵 伴读唱机 · 🔐 我的知乎书房

<table>
  <tr>
    <td width="45%" valign="top"><img src="docs/readme/vinyl.webp" alt="伴读唱机：唱片、唱臂、曲名和陪读导听" width="100%"></td>
    <td width="55%" valign="top"><img src="docs/readme/account.webp" alt="知乎登录后的「我的知乎书房」面板，列出近期收藏" width="100%"></td>
  </tr>
  <tr>
    <td valign="top"><sub>左上角的<b>伴读唱机</b>：播放时唱臂落下、唱片转到 33⅓，换歌时旧唱片滑出。10 首按「深度专注」「人文漫读」「轻松扫读」分组，进出书页音乐不断。</sub></td>
    <td valign="top"><sub>用<b>知乎 OAuth</b> 登录，<b>我的知乎书房</b>列出近期收藏：本站收录了全文的直接在书房读，其余去知乎看原文。退出或令牌失效立即清除会话。<i>（截图为演示账号）</i></sub></td>
  </tr>
</table>

### 📱 手机上也一样好读

<img src="docs/readme/mobile.webp" alt="手机上的推荐首页、文章页和单页书本" width="100%">

<a id="quick-start"></a>

## 快速开始

| 你想 | 怎么做 | 需要什么 |
| --- | --- | --- |
| **马上读** | 下载 [离线包](https://github.com/DumanHaoqian/kanshan-reading-room/releases/latest/download/Reading-Assistant.zip)，解压后双击 `index.html` | 一个现代浏览器。不装软件、不要账号、不联网 |
| **完整体验**（看山聊天、语音、知乎登录与搜索） | 在仓库根目录运行下面两行，打开 <http://127.0.0.1:8746> | Python 3.10+，以及你自己的 API Key |
| **部署到公网** | 仓库自带 `railway.json`：在 Railway 新建项目，按 [`.env.example`](.env.example) 填好变量 | Railway 账号 |

```sh
python scripts/kanshan_server.py --save-keys   # 只需一次：密钥加密存进系统凭据
python scripts/kanshan_server.py               # 以后直接启动，自动读取
```

每个密钥打开一项功能，缺哪个就只少那一项，阅读本身永远可用：

| 环境变量 | 打开的功能 |
| --- | --- |
| `POE_API_KEY` | 和看山聊聊（默认 `claude-sonnet-5.5`，可用 `KANSHAN_MODEL` 更换） |
| `ZHIHU_ACCESS_SECRET` | 延伸阅读、找相关讨论、阅读盲盒的知乎搜索 |
| `ZHIHU_OAUTH_APP_ID` · `ZHIHU_OAUTH_APP_KEY` | 知乎登录与「我的知乎书房」（回调地址用 `ZHIHU_OAUTH_REDIRECT_URI` 指定） |
| `DOUBAO_API_KEY` | 语音输入（豆包流式语音识别 2.0） |

密钥存在 Windows 凭据管理器或 macOS 钥匙串里（需要 `pip install keyring`），不在项目文件夹中；已设置的环境变量优先。

安装到开始菜单 / 应用程序、从源码运行、给队友打包等，见 [使用手册](docs/USER_GUIDE.md)。

<a id="architecture"></a>

## 技术架构

一个**纯静态前端**，加一个**只用 Python 标准库**的小服务。没有构建步骤，没有运行时第三方依赖：双击 `index.html` 就能离线读完 204 篇长文；接上服务，AI、语音和知乎能力才逐项亮起。

```mermaid
flowchart LR
  subgraph B["浏览器 · 原生 JS 模块，无构建"]
    direction TB
    H["推荐首页 / 文章页<br/>src/site"] --> R["双页书本 · 阅读样式 · 阅读尺<br/>src/reader"]
    R <--> K["刘看山 · 扭蛋机 · 盲盒 · 唱机<br/>src/kanshan"]
    K <--> A["和看山聊聊 · 图片 · 语音<br/>src/agent"]
  end
  subgraph S["kanshan_server.py · Python 标准库"]
    direction TB
    G["Host / Origin 校验 · 限流 · 静态白名单"]
    G --> C["对话"]
    G --> Z["kanshan_zhihu · kanshan_oauth"]
    G --> V["kanshan_voice"]
  end
  B -- "同源 JSON /api/kanshan/*" --> G
  C -- HTTPS --> P["Poe 大模型"]
  Z -- HTTPS --> ZH["知乎开放平台<br/>搜索 · OAuth"]
  V -- WSS --> D["豆包语音<br/>流式识别 2.0"]
```

<details>
<summary><b>接口与目录</b></summary>

<br>

| 接口 | 用途 |
| --- | --- |
| `GET /api/kanshan/status` | 告诉页面哪些功能已启用 |
| `POST /api/kanshan/chat` | 和看山聊聊（全文 + 对话摘要 + 图片，经 Poe） |
| `POST /api/kanshan/related` | 延伸阅读、找相关讨论、阅读盲盒 |
| `POST /api/kanshan/transcribe` | 语音输入：16 kHz WAV → 文字 |
| `GET /api/kanshan/oauth/login` 等 | 知乎登录、回调、退出、近期收藏 |

```text
├─ home.html · index.html     推荐首页 · 文章页与书页入口
├─ src/
│  ├─ site/      推荐流、文章页、知乎登录与「我的知乎书房」
│  ├─ reader/    双页分页、阅读样式、阅读尺、收藏
│  ├─ kanshan/   刘看山动画与换装、扭蛋机、阅读盲盒、伴读唱机
│  └─ agent/     对话面板、图片、语音录制
├─ scripts/      kanshan_server.py 与 oauth / zhihu / voice 模块、打包与数据脚本
├─ data/         204 篇离线长文、曲库
├─ assets/ · music/            插图、看山素材、曲目
├─ tests/        Python 单元/接口测试 + Playwright 浏览器用例
└─ install/      Windows · macOS · Linux 安装脚本
```

</details>

### 技术亮点

- **离线优先**：204 篇长文、842 处插图、公式排版、看山动画全部本地加载。没有服务也能完整阅读，服务只负责需要密钥的能力。
- **可验证的 AI**：看山读的是本地收录的全文，不是摘要；回答里的引用要在本篇唯一定位才给「看原文」，把模型幻觉挡在按钮之外。
- **零依赖**：前端原生 JS 模块经 `window.Kanshan*` 和 `ks:*` 事件协作；服务端是 `ThreadingHTTPServer`，豆包的二进制 WebSocket 协议也用标准库手写。
- **为每个人设计**：常用阅读操作都有快捷键（← → 翻页、↑ ↓ 逐句、− + 字号、Esc 收起）；图标按钮都有无障碍名称；尊重「减少动态效果」；窄屏、横屏、300% 大看山都有专门布局。

## 安全与隐私

- **密钥**只从环境变量或系统凭据读取，从不写进代码、日志或打包产物；`.env` 被 Git 忽略，仓库里只有 `.env.example`。
- **知乎登录**用一次性登录标记和 HttpOnly、SameSite=Lax 的会话 Cookie（HTTPS 下加 Secure），回跳只接受站内页面。退出或令牌失效立即清除会话，**绝不回退到开发者账号的数据**。
- **请求校验**：所有 POST 接口检查 Host、Origin、`Sec-Fetch-Site` 和 `Content-Type` 并限制请求体大小；静态文件走白名单，`scripts/`、`tests/`、`.git` 一律 404。
- **限流**：聊天、语音、知乎搜索按访客计数，超出返回 429 和 `Retry-After`，公开部署时额度不会被刷光。
- **渲染**：知乎和模型返回的标题、摘要只以纯文本插入页面，外链只接受 `https://`。
- **本地数据**：对话、收藏、阅读进度都存在你自己的浏览器里，一键可清除。

## 开发与测试

```sh
npm ci --ignore-scripts   # 只装 Playwright 驱动，复用本机 Chrome
npm test                  # Python 单元/接口测试 + 浏览器用例
```

| 套件 | 命令 | 覆盖 |
| --- | --- | --- |
| **服务端** · 80 个 | `npm run test:py` | 接口校验、限流、知乎 OAuth、搜索、豆包协议、静态资源压缩与缓存。Poe、知乎、豆包都换成本地假服务，不联网、不要密钥 |
| **页面** · 108 个 | `npm run test:web` | Playwright 驱动 Chrome：分页、阅读尺、对话、语音、扭蛋机、盲盒、登录、手机布局 |

改过 `src/`、`data/` 或 `assets/` 里的脚本和样式后，运行 `python scripts/stamp-asset-versions.py`，给两个入口页的引用换上新的 `?v=` 内容哈希。服务端让浏览器把带 `?v=` 的文件缓存一周，版本号不变，用户就拿不到新文件；测试也会检查这一点。

每次推送都会运行 [Tests](.github/workflows/test.yml)；推送 `v*` 标签时，[Package demo](.github/workflows/package.yml) 打包离线版，在 Windows、macOS、Linux 上验证安装后发布 Release。

<a id="team"></a>

## 团队 · 看山不是山

> 见山是山，见山不是山，见山只是山。

队名取自禅宗的三重境界，也正好是读一篇好长文的三个阶段：初读，字面就是字面；细读，处处有疑问、有门道；读透了，再看还是那篇文章，心里却已经不一样。我们想让刘看山陪你走完这三步。

## 许可与致谢

本项目的源代码以 [MIT License](LICENSE) 开源。以下内容不在 MIT 许可范围内，版权归各自所有者：

- 知乎标志、刘看山形象与动画素材，以及 `.agents/skills/` 中的赛事官方知乎 Skill，归知乎所有，仅用于本次黑客松作品展示。
- `data/` 中收录的知乎回答与文章，版权归原作者所有，书页中保留作者署名和原文链接。
- `music/` 中的曲目按各自许可使用（Kevin MacLeod 的作品为 CC BY 4.0，《天鹅》录音为 CC BY-SA 2.0，其余为公有领域），署名见 [music/README.md](music/README.md)。

<p align="center"><sub>看山不是山 · 知乎黑客松 2026</sub></p>
