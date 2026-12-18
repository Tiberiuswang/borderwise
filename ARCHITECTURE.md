# Borderwise Agent 架构

核心流程参考 Hucci 写代码的《10 分钟学会设计 Agent 架构》。工作台继续支持本地规则。开启 AI 后，Worker 可以调用受审核的贸易工具，并随答案返回执行记录和可复查的来源。[视频](https://www.bilibili.com/video/BV1winH6DEgt/)

| 层 | 位置 | 职责 |
| --- | --- | --- |
| 领域层 | `worker/src/domain/`、`docs/engine.js` | 定义回答要求和工具审核规则，复用同一套货物复核规则。 |
| 应用层 | `worker/src/application/agent-service.mjs` | 读取会话，调用模型，审核并运行工具，将结果交回模型，汇总最终回答和来源。 |
| 适配层 | `worker/src/index.mjs`、`worker/src/adapters/`、`docs/session-store.js` | HTTP 鉴权与请求校验、会话保存、模型接入、官方税则查询与证据输出。Worker 入口负责接线。 |

```mermaid
flowchart LR
    UI[工作台] --> API[Worker]
    UI <--> Tab[标签页会话]
    API --> Agent[AgentService]
    Agent <--> Model[模型适配器]
    Agent <--> Store[本次请求的消息]
    Agent --> Review[工具审核]
    Review --> Tools[贸易工具]
    Tools -->|结果与来源| Agent
    Agent -->|回答与执行记录| API
```

## 会话与执行

- 货物表单可在浏览器内导入文字版 PDF、DOCX、XLSX、CSV、TSV 和 TXT。表单只填入能从中英文字段名明确识别的资料，冲突字段留给用户核对。导入不上传原文件，也不提交表单。Office 文件通过随站点分发的 fflate 0.8.2 读取，PDF 使用同源加载的 PDF.js 6.5.438。
- 标签页最多保存 12 轮对话，刷新可恢复。同一 Worker 只接收最近至多 8 条 AI 对话消息，整段历史最多 3 KiB。更换货物或开启新分析时重新开始对话。
- Worker 在每次请求内保存模型及工具消息。客户端只可传入用户和助手消息。每轮提问至多调用模型 4 次、审核 4 次工具请求。重复调用会被拦截，模型和工具共享 30 秒的请求时限。
- `review_shipment` 根据表单运行本地规则。`lookup_tariff` 校验目的地和 HS 编码后查询美国 USITC 或英国 HMRC。`official_sources` 提供按主题整理的官方入口。成功查到的基础税则附查询时间，适用税负仍需结合完整税号、原产地和额外措施复核。
- `plan_shipment_workflow` 根据货物资料和用户录入的节点，生成贸易术语分工、节点、交接单证、期限提醒和异常待办。`draft_freight_inquiry` 根据同一份货物和路线资料生成可复制的英文询价草稿。工作台也可直接在浏览器运行这两项功能。
- `compare_transport_quotes` 用与本地工作台相同的计算规则比较实际报价。附加费可录总额或分项，部分分项只计入已知小计。服务范围、报价有效期和汇率缺口影响排名。跨币种比较只向汇率接口发送币种，税费在基础运费以外另行核验。
- `web_search` 和 `read_page` 在用户开启「联网搜索」后可用。搜索从本轮问题提取查询词，读页使用本轮搜索结果或问题中公开链接的来源编号。工具把搜索摘要和已读取的正文分别标记，回答可用 `[w1]` 等编号引用本轮来源。

## 综合决策

工作台的综合报告依次汇总贸易合规、实际报价比较、单证审核、物流风险和落地成本。各部分共用本地规则，由一个协调流程归并结果。单证按同一票货录入，比较前核对币种、计量单位和可比口径。报告区分已知费用小计和完整预算，并单列可抵扣税费。物流风险以已录入的节点和异常为依据。

`logistics.decision` 只有在用户主动选择发送时才随 AI 请求提交。文件在本地解析，上传原件和文件名均不进入模型请求。Worker 的 `review_trade_decision` 可独立重算汇总，旧 Worker 也能使用 `report.decisionSummary` 中的本地计算结果。

## 到港追踪

「物流执行」可录入计划、预计、实际及最晚到港日，也可导入同一票货的 DCSA Track & Trace 2.2 JSON 事件。只处理港口到港、离港事件。到港日期按指定 UN/LOCODE 和同一次挂靠匹配，实际日期、预计日期与计划日期分开保留。工作台提示推迟、超期和需核对的记录，综合报告使用同一套规则。原始文件和事件编号不传给 AI。该功能使用手动或导入的数据，未配置承运商实时接口或后台推送。[DCSA 实施指南](https://reference.dcsa.org/content/standards/guidelines/implementation-guides/implementing-track-and-trace)

## 路线规划与专项审核

- 公路规划向 Open-Meteo 的 GeoNames 地点搜索发送公开地名，向 OSRM 发送坐标以取得有向时间与里程矩阵及地图路径。起终点固定，搜索最多六个中途站的顺序，并按时间或里程及给定时限筛选。里程来自 OSRM 的各段推荐公路路径。地图由 Leaflet 1.9.4 绘制，底图来自 OpenStreetMap。
- 多式联运按录入的有向运输段搜索可达且不重复节点的路径，计入换装时长和时限。缺失费用不参与最低费用挑选。地图虚线表示节点之间的关系，运输段费用和时长来自用户提供的资料或演示数据。
- 单证审核按同票同 SKU 对照发票、装箱单、提运单、合同、采购订单、原产地证、商品主数据、草单和实货记录。关务前置审核记录八类证据，核对数量、估价口径和库存差异，支持下载审核记录。
- 用户主动发起专项分析时，向 AI 提交计算摘要及适用的结构化字段。Worker 按 `logistics.skill.kind` 暴露对应专项工具。旧 Worker 可读取 `report.skillSummary` 中的计算结果。原单证文件保存在本地。

## 进口清关

工作台按美国、欧盟和大不列颠生成到货前、申报、放行与归档清单。用户可以核对各步骤、记录放行状态并下载清单。美国海运纳入 ISF，欧盟按申报成员国跟进 EORI、ICS2 与进口 VAT，大不列颠使用 GB EORI、ENS 和 CDS。清单提供官方查询入口，清关状态由用户根据主管机关回执录入。

Worker 的 `review_import_clearance` 根据 `logistics.skill.clearance` 和本票货物资料生成待办和来源，可从工作台主动调用，也可由明确的自然语言清关请求触发。

## 接口与部署

Worker `POST` 接口接受 `question`、`shipment`、`report` 和 `history`。传入 `protocol: 2` 时返回 `answer`、`steps` 和 `sources`。旧请求继续收到 `{answer}`，工作台也能读取只返回答案的旧 Worker。

`protocol: 2` 可附带 `logistics.workflow` 和 `logistics.comparison`，合计最多 8 KiB。工作台仅在相关 AI 提问中附带已录入的物流记录或实际报价，演示报价限于本地。首次调用模型只传入物流上下文可用状态。Worker 提供期限检查和草稿，现场状态与后续操作仍由业务人员确认。

`protocol: 2` 可传入 `webSearch: true` 以启用公开网页工具。查询只使用当前问题。工具返回编号、来源链接、查询时间以及可用的网页发布日期，前端将匹配当前回答来源的编号渲染成可点击引用。每轮最多进行一次搜索、读取两个来源，并受 Agent 现有的工具预算和 30 秒时限约束。

| `AI_PROVIDER` | 密钥 | 模型配置 |
| --- | --- | --- |
| `zhipu`（默认） | `ZHIPU_API_KEY` | `MODEL` 默认 `glm-5.3-flash`。可选 `ZHIPU_BASE_URL`、`THINKING`，兼容旧的 OpenAI 环境变量。 |
| `openai` | `OPENAI_API_KEY` | 设置支持工具调用的 `MODEL`，可选 `OPENAI_BASE_URL`。 |
| `anthropic` | `ANTHROPIC_API_KEY` | 设置支持工具调用的 `MODEL`，可选 `ANTHROPIC_BASE_URL`。 |

公开网页工具默认使用智谱开放平台的独立 Web Search 和 Reader，需有可用的 `ZHIPU_API_KEY` 和相应权限与额度。也可将 `TAVILY_API_KEY` 存为 Worker Secret，以使用 Tavily Search 和 Extract。Worker 向固定服务端点发起请求，并为搜索和读取设置时间与响应大小上限。

部署入口为 `worker/wrangler.toml`。在 Worker 设置 `ALLOWED_ORIGIN` 为工作台的 HTTPS 来源，并将 `APP_TOKEN` 和模型密钥存为 Worker Secrets。美国税则工具使用同源 `/api/tariffs/us`，部署工作台时需包含根目录的 `functions/`。

根目录 `wrangler.toml` 将 Pages 的 `/api/ai` 入口绑定到 `borderwise-ai-proxy`。设置页预填该同源地址。`POST {"action":"verify_token"}` 使用 Bearer Token 验证身份。同源入口签发 30 天有效的 `Secure`、`HttpOnly`、`SameSite=Strict` 会话，Cookie 仅包含签名会话信息。工作台通过 `session_status` 恢复 AI 模式，通过 `sign_out` 清除本浏览器会话。直接调用 Worker 的客户端继续使用 Bearer Token。

`AI_SESSION_SECRET` 可设置为单独的高熵 Worker Secret。未设置时使用现有模型密钥签名。签名绑定站点来源和 `APP_TOKEN`，轮换 `APP_TOKEN` 或当前签名密钥会使既有会话失效。

运行 `npm test` 可检查本地规则、会话、工具审核、接口兼容和模型适配器。涉及模型和官方税则的测试使用模拟响应。
