---
name: zhihu-reading-search
description: 为「看山书房」根据正在读的段落或问题检索知乎相关文章和回答，展示作者、原文链接与摘要。
---

# 看山书房 · 相关阅读

从选段提取主题，保留有助于定位资料的专有名词。用一条简短的主题查询发起搜索。读者给出具体问题时优先采用其原话。

从项目根目录运行搜索，例如查询检索质量的评估方法。

```sh
python scripts/kanshan_zhihu.py "检索增强生成 如何评估检索质量"
```

陪读服务使用同一个 Python 模块的 `search_related(query)`。服务进程从 `ZHIHU_ACCESS_SECRET` 读取开放平台 Access Secret。开发者可在[知乎开放平台个人中心](https://developer.zhihu.com/profile)申请。把它作为环境变量注入服务端，避免写入网页或项目配置文件。

保留返回的标题、作者、原文 URL 和短摘要。针对读者的问题，说明每条材料与当前段落的具体联系。空列表表示本次查询没有合适结果。凭证失效或限流时显示对应提示，等待问题解决后再查。

## 官方来源

本项目随附知乎发布的 `zhihu-cli-skill` 0.8.0，来源为 [S3 官网「技术支持」](https://hackathon-s3.event.zhihu.com/) 的[官方 Skill 下载包](https://developer-cdn.zhihu.com/zhihu-cli/releases/stable/skill/zhihu-cli-skill.zip)。服务端采用[官方 HTTP API 中的「知乎搜索 API」](../zhihu/references/http-api.md)，用于读取 `Data.Items` 并保留带来源标记的原文地址。需要交互式官方 CLI 时，按[官方 Skill](../zhihu/SKILL.md)进行状态检查和配置，再用检查结果提供的可执行文件运行 `search zhihu --query "主题" --count 5`。
