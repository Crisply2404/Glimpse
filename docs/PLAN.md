# Glimpse 方案

## 做什么

Glimpse 帮网友找回想不起名字的东西（游戏、电影、书、软件、网站、产品）：用户说出零碎印象，Agent 把它理解成几条能单独核对的线索，上网和各大目录里找证据，逐条核对，给出最可能的答案和每条线索的原文出处。

两个用途：

- 部署成公开网站给网友用，用部署者自己的 Key，按 IP 限制次数；网友也可以在网页里填自己的 Key。
- 作为求职作品，对应大厂 Agent 开发岗 JD 里的工具调用、Agent 运行时、上下文管理、多 Agent、评测、可观测、安全等要求（对照表在私有 JD 库的 `projects/Glimpse.md`）。

架构和每个机制的设计理由见 [ARCHITECTURE.md](ARCHITECTURE.md)。

## 定下的规则

- 2026-11-26：模型只用一套通用配置 `LLM_API_KEY`、`LLM_BASE_URL`、`LLM_MODEL`，接任何 OpenAI 兼容接口；不按服务商分别设变量。
- 2026-11-27：部署者自己不用 MCP，不做"由 Claude 当编排者"的 MCP 工具模式。
- 2026-11-27：部署目标是公开网站给网友用。
- 2026-12-02：默认模型用 DeepSeek（`deepseek-flash`）。
- 2026-12-02：全网搜索是可选项；不配搜索 Key 时 Agent 只用免 Key 的目录。

## 做到哪一步

1. ✅ 2026-11-26 重构为证据约束的检索 Agent：规划器、编排循环、核查员、引用校验、证据矩阵打分、会话续跑、Trace、自带 Key、SSRF 防护、限流、MCP Server（提交 `3f9061b`）。
2. ✅ 2026-11-26 CI：类型检查、测试、构建（提交 `f282bc2`，GitHub Actions 通过）。
3. ✅ 2026-11-26 原话直接搜索的基线：Tavily，32 条，Top 1 命中 66%。
4. ✅ 2026-12-02 客户端把带思考模型返回的 `reasoning_content` 原样带回后续请求（DeepSeek 文档要求请求里有 tools 时带回）；真实 DeepSeek 上的测试 `npm run test:live` 通过。
5. ✅ 2026-12-02 费用按缓存分开计算：读取 `usage.prompt_tokens_details.cached_tokens`，新增 `LLM_PRICE_CACHED_INPUT`。
6. ✅ 2026-12-02 用 `deepseek-flash` 跑完 32 条评测（结果在 `eval/results/2026-12-02-*.json`，表格在 README「评测」）：
   - 模型闭卷猜：Hit@1 94%，每次 0.0005 美元，3.4 秒；
   - Agent + Tavily：Hit@1 100%，每次 0.011 美元（高峰价），35 秒，约一半输入 token 命中缓存；
   - Agent 只用目录：Hit@1 100%，每次 0.011 美元，34 秒。
   结论：DeepSeek Flash 够用；在这 32 条知名作品上，有没有 Tavily 准确率一样。

## 还要做的

- **公开部署。** 在选定的平台上配置 `LLM_API_KEY`、`LLM_BASE_URL`、`LLM_MODEL`、`RATE_LIMIT_PER_HOUR`（可选 `TAVILY_API_KEY`），用网址跑通一次寻找。
- **更难的评测集。** 现有 32 条都是知名作品，模型闭卷就能答对 94%，测不出 Agent 和网页搜索在冷门作品上的作用。做完的样子：一批来自真实网友求助帖、已经有公认答案的样本，三种方法（闭卷、Agent + 网页搜索、Agent 只用目录）都跑过，结果写进 README。

## 要用户定的

- **部署平台和域名。** 需要用户自己的账号。网友主要在国内时，Vercel 默认的 `vercel.app` 域名访问常常不稳定，建议绑一个自己的域名。
- **难评测集的来源。** 建议用 Reddit r/tipofmytongue 上已解决的求助帖：问题是真实网友写的，答案由提问者确认。公开仓库里只放帖子链接、答案和自己改写的简短描述，帖子原文只存在本地。等用户决定，因为这会用到第三方网站的内容。
