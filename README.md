# Glimpse

**想不起名字的东西，帮你找回来。**

小时候玩过的游戏、看过一半的电影、只记得一个情节的小说、用过但忘了叫什么的软件或网站——把你还记得的零碎印象告诉 Glimpse，它会把记忆分成几条线索，去网上和各大目录里找证据，**逐条核对**，最后告诉你最可能是什么、**凭什么**。

> 例：「小时候在手机上玩过一个游戏，你控制的是一滩水，靠倾斜屏幕让它流过各种机关」
> → **Puddle**：✓ 控制液体「…guide the liquid through…」✓ 靠倾斜控制「…tilt the world…」✓ 手机「…PlayStation Vita, iOS…」，每条都附原文出处。

和直接问聊天机器人的区别：

- **每个结论都有出处。** 一条线索要么有来源原文的逐字引用支撑，要么算"未核实"。模型编的引用会被系统逐字比对后作废，不计分。
- **排名是算出来的，不是模型说的。** 置信度由"线索 × 候选"的证据矩阵按固定公式计算，同样的证据永远得到同样的排名，你删掉或调低一条线索，排名立刻重算。
- **会追问，也能接着找。** 几个候选难分高下时，它会问一个你容易回答的问题（"是在手机上还是电脑上玩的？"）；你说"不是它"、补一条线索，它从上次停下的地方继续，不从头再来。
- **过程全透明。** 每一步搜了什么、读了哪页、核对了谁，实时可见；每次运行有完整的 Trace（耗时、token、费用）。

## 快速开始

需要 Node.js 20.11+，和一个支持工具调用的 OpenAI 兼容模型 Key（OpenAI、DeepSeek、通义千问、Kimi、智谱、OpenRouter……都行）。

```bash
git clone https://github.com/Crisply2404/Glimpse.git
cd Glimpse
npm install
cp .env.example .env.local   # 填 LLM_API_KEY，可选 TAVILY_API_KEY
npm run dev                  # http://localhost:3000
```

不在 `.env.local` 里填 Key 也能用：打开网页后在右上角「设置」里填自己的 Key，只存在浏览器里。

网页搜索是可选的。不配 Tavily / Brave 时，Agent 只用免 Key 的目录：Steam、App Store、维基百科（多语言）、Open Library、GitHub、iTunes 电影。在现有评测集上，配不配 [Tavily](https://tavily.com) 准确率相同（见下文「评测」）；目录里查不到的网站、小工具和冷门作品更依赖全网搜索。Tavily 每月有 1000 次免费额度，额度用完后搜索调用会报错，Agent 会接着用目录。

## 部署给别人用

任何能跑 Next.js（Node 运行时）的平台都行，例如 Vercel：导入仓库，按需配置环境变量即可。

| 场景 | 怎么配 |
|---|---|
| 只给自己用 | 配 `LLM_API_KEY`（+ `TAVILY_API_KEY`） |
| 公开给网友，用你的额度 | 同上，再设 `RATE_LIMIT_PER_HOUR`（默认每 IP 每小时 20 次） |
| 公开给网友，各用各的 Key | 什么都不配，访客在「设置」里填自己的 Key |

用 DeepSeek 的配置：

```bash
LLM_API_KEY=sk-...
LLM_BASE_URL=https://api.deepseek.com
LLM_MODEL=deepseek-flash
TAVILY_API_KEY=tvly-...      # 可选
RATE_LIMIT_PER_HOUR=20
```

按评测实测，`deepseek-flash` 每次寻找平均花 0.011 美元（约 8 分人民币，按高峰价；DeepSeek 非高峰时段半价），平均 35 秒。

访客自带的 Key 只随请求转发给模型服务，服务器不保存、不写日志；错误信息里的 Key 会被打码。服务器不存会话：会话保存在访客自己的浏览器里，下次运行时随请求发回。

## 在 Claude / Cursor 里用（MCP）

Glimpse 同时是一个 MCP Server，提供 `recall` 工具：

```json
{
  "mcpServers": {
    "glimpse": {
      "command": "npx",
      "args": ["tsx", "/path/to/Glimpse/scripts/mcp.ts"],
      "env": { "LLM_API_KEY": "sk-...", "LLM_BASE_URL": "https://api.deepseek.com", "LLM_MODEL": "deepseek-flash", "TAVILY_API_KEY": "tvly-..." }
    }
  }
}
```

## 它是怎么工作的

```mermaid
flowchart LR
  U[你的描述] --> P[规划器<br/>分成原子线索 + 首轮检索计划]
  P --> O{编排 Agent<br/>假设→检索→核实 循环}
  O -->|search_web / search_catalog / read_page| T[(网页 · Steam · App Store<br/>维基 · Open Library · GitHub)]
  T --> O
  O -->|add_candidates| S[会话状态<br/>线索 · 候选 · 来源 · 笔记]
  O -->|verify_candidates| V[核查员 ×N 并行<br/>逐条线索给判断 + 原文引用]
  V --> G[引用校验<br/>原文里找不到 → 作废]
  G --> S
  S --> R[证据矩阵 → 置信度<br/>确定性计算]
  R --> O
  O -->|ask_user| U
```

- **规划器**把一段话分成 3~8 条能单独核对的线索（"手机上"、"控制液体"、"靠倾斜控制"），标出"是/不是"和确定度，你可以改。它凭自身知识想到的怀疑对象只作为待核实的假设交给编排 Agent。
- **编排 Agent** 用原生 function calling 驱动检索：可以并行调用多个检索工具，候选必须引用它真实看到的来源才能入池。
- **核查员**是独立的模型调用（可以配更便宜的模型），只看一个候选的来源原文，对每条线索给出 一致 / 矛盾 / 未知 和逐字引用。来源太少时运行时会先自动读取候选的本体页。
- **运行时**负责预算（步数、搜索、读页、核查、token、时长）、上下文压缩（旧的工具结果折叠成摘要，每步重新注入一份状态摘要）、收敛检测（连续两步达标即停）、错误恢复（工具出错返回给模型自行调整）和取消。

设计取舍和每个机制的细节见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。

## 评测

[`eval/cases.jsonl`](eval/cases.jsonl) 是 32 条手写的"话到嘴边"描述（游戏 13、电影 8、书 5、软件 4、网站 2），描述里不出现答案。

```bash
npm run eval -- --mode search-only   # 基线：把原话直接扔给搜索引擎，前 10 条结果里有没有提到答案（不需要模型）
npm run eval -- --mode closed-book   # 基线：只靠模型自身知识猜 5 个
npm run eval -- --mode agent         # Glimpse 完整流程
npm run eval -- --mode agent --no-web   # 只用免 Key 的目录，不用全网搜索
```

2026-12-02，模型 `deepseek-flash`，费用按 DeepSeek 高峰价计算（输入每百万 token 0.3 美元、命中缓存 0.006 美元、输出 1.2 美元）：

| 方法 | Hit@1 | Hit@5 | MRR | 平均耗时 | 平均步数 | 平均 token | 缓存命中 | 每次费用 |
|---|---|---|---|---|---|---|---|---|
| 原话直接搜索（Tavily，不用模型） | 66% | 78% | 0.70 | 1.6s | - | - | - | - |
| 模型闭卷猜（不搜索） | 94% | 100% | 0.96 | 3.4s | - | 0.5k | 0% | $0.0005 |
| Glimpse Agent + Tavily | 100% | 100% | 1.00 | 35.0s | 6.2 | 35.6k | 51% | $0.0109 |
| Glimpse Agent，只用目录 | 100% | 100% | 1.00 | 33.5s | 6.3 | 33.4k | 53% | $0.0105 |

- 原话直接搜索的判定只看"答案是否出现在前 10 条结果的标题或摘要里"，用户还得自己去读网页。
- 同一配置的 Agent 两次运行，Hit@1 分别是 97% 和 100%。
- 这 32 条都是知名作品，模型自身已经知道大部分答案，所以闭卷猜也有 94%。这个评测集能说明 Agent 给出的答案带原文证据、而且没有比闭卷差，还说明不了冷门作品上的差距。

结果文件在 [`eval/results/`](eval/results/)。用户在网页上确认"就是它"并选择贡献后，案例会以同样的格式写入 `FEEDBACK_DIR`，可以直接加进评测集做回归。

## 开发

```bash
npm test          # 单元测试 + 用脚本化模型跑完整 Agent 循环的集成测试
npm run typecheck
npm run build
```

代码结构：

```
src/core/            与框架无关的 Agent 内核（网页、评测脚本、MCP Server 共用）
  agent.ts           运行时：循环、工具执行、预算、压缩、收敛
  planner.ts         规划器
  verifier.ts        核查员
  scoring.ts         证据矩阵 → 置信度
  session.ts         会话状态与引用校验
  llm.ts             OpenAI 兼容客户端：重试、退避、JSON 模式降级、Key 打码
  tools/             网页搜索、目录、读网页（含 SSRF 防护）
src/app/api/run      流式运行接口（NDJSON）
src/components/      网页界面
scripts/eval.ts      评测
scripts/mcp.ts       MCP Server
```

## License

MIT
