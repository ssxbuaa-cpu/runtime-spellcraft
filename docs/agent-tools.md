<!-- lang:zh-CN -->
# Agent 工具与查询契约

[English](#agent-tools-and-query-contracts) · 中文

工具入口由 [schema.ts](../server/agent/schema.ts) 统一描述，由 [provider.ts](../server/provider.ts) 生成原生工具参数并执行同一 schema 校验；业务校验与实际执行分别在 [contracts.ts](../server/agent/contracts.ts) 和 [agent.ts](../server/agent/agent.ts)。工具名决定动作，参数不另加 verdict 或 result。所有阶段的原生 `read` 都使用顶层查询字段：`{summary,references?,packages?,...}`；完整评审的 `images/evidence/revisions/engineering/engineeringDetails` 同样放在顶层，不套 `read` 对象。内部调度对象由 provider 适配，模型不需要学习第二套参数。

## 工具职责

- `experiment` 是唯一的运行、采样、截图和复测入口。使用当前源码采样，或通过 `experiment.repeat` 按原条件复测。
- `read` 统一查询已有章节、安装依赖、证据、图片和修订。颜色分离方法用 `references:["skill:color-separation"]`。
- `skill_diagnose` 保留自动生成完整/背景/逐系统干预对照、提取实际材质和分析颜色贡献的专门能力；它不是普通截图的别名。
- 六种 `analyze_*` 分别计算几何、运动、渲染、实际作用、精确值及字段目录。它们查询归档数据，不运行程序，不看图，不产生美术通过结论。`read` 读取原件，`analyze` 返回可引用的计算结果与来源。
- `draft/revise/finish` 保存或交付源码；每次正式源码修改后宿主重跑并提供新玩家图；评审直接结合原始需求、实际图片和运行事实决定下一步；`pass/insufficient` 请求通过或如实结束。源码变化和终态提交必须单独进行。`pending=[]` 的草稿也可省略 observation，先做制作期 experiment；附 observation 或调用 finish 才正式交付。

## 唯一实验入口

新采样使用 `{summary,experiment:{purpose,observation,program?}}`。`observation` 是对象，其中 `samples` 为 `{time,camera,reason,diagnostic?}` 数组；场景控制、显式重放分别位于 `observation.scenario`、`observation.replay`。

| 调用阶段与程序 | 实际结果与证据用途 |
| --- | --- |
| 制作：省略 program 或 `{draftHash:code.hash}` | 运行已保存、按真实模型资产拼装的源码；工程事实和图像进入 engineering，仅用于诊断 |
| 完整评审：省略 program 或 `{draftHash:code.hash}` | 运行当前正式源码，结果进入 batches，拍摄宿主玩家图；满足源码、场景、时刻及视图条件的证据可用于验收 |
| 显式独立 v4 program | 运行隔离探针，结果进入 engineering；不能替代正式成品的玩家证据 |
| 独立模型评审 | 只接受 purpose、observation；运行当前模型并保留四个必需视角，不能改场景、隔离系统或换程序 |
| `{summary,experiment:{repeat:[id]}}` | 沿 engineering.catalog 中 repeatable=true 的原条件执行当前源码；可一次复测多组条件，不重传源码或采样 |

同版同采样默认复用；条件身份递归规范化对象字段顺序及系统/隐藏对象集合，保留采样日程、场景操作顺序和不同条件，只有明确检查随机性或间歇问题时 `replay:true` 才重跑。系统编号使用实际 `system.index`；修订前的编号不能证明新版身份。隔离图与独立探针不能冒充玩家图。修改源码不会自动使旧结果有效。

## 批量查询与接口事实

[prompts.ts](../server/agent/prompts.ts) 的设计、制作和评审规则禁止用记忆、类比或推演补齐接口事实，包括 Quarks 的导出、签名、粒子数据、回调顺序与生命周期。已有 runtime、schema 和安装版本原文直接使用；缺少事实先查询，可通过运行区分的行为使用实验。设计阶段只决定能力和艺术关系，不编造库接口。

每阶段将能预见的必要独立查询或实验一次并列提交，或放进 read 的列表；查询仅写简短目的与参数。只有结果揭示了此前未知的新依赖，才继续下一批查询。已有正文按来源和哈希复用，不逐轮猜路径、行号或确认同一事实。

设计、效果制作和每个模型制作开始前，先使用同名 `read` 入口做一次资料准备；此时只提供查询 schema，不提供设计或源码交付权限。资料准备和字段纠错使用 `thinking.type=disabled` 与 `tool_choice=required`；制作和工程评审使用独立的 low 推理强度，以实际工具反馈推进；语义设计保留配置的推理强度；直接看图、需求核验与修订均由同一评审完成。所有阶段均保留服务端单次 393216 token 上限，未设置客户端输出额度。准备阶段确无缺失知识时允许空查询。设计同时收到入口默认镜头的视距、视场角与像素投影尺度，并决定主形尺度与正式玩家构图。制作通过 `world.camera.frame({center,radius,direction?})` 设置构图，并在共享运动更新中跟踪或变焦；实时游戏、制作采样与正式验收使用同一实际玩家镜头。诊断特写保持独立，不能冒充玩家画面。

已知类、函数或类型名字时，`packages:[{package,action:"symbols",symbols:[...]}]` 一次返回安装包中匹配声明的真实文件和完整正文，不要求猜路径。symbols 的索引与正文分开保留，正文进入普通 read 的同一缓存；已提供 foundation 的行不重复发送，阶段交接保留真实原文，后续按文件读取也直接复用。查询到类声明不等于宿主或包入口暴露了该类，导出以实际入口原文为准。未知名字才用 `files/search` 定位；已有路径用 `read`。制作基础正文包含全部已安装 Quarks 生成器声明、区间/颜色实现，以及 Three 几何、材质、纹理声明与 DataTexture 实现。模型制作也共享实际 Quarks 渲染、材质及着色器基础正文；共同基础事实在制作与评审中共享正文，不在阶段交接时退回为目录、重新逐段查询。

多个原生调用完整校验后并行运行，整批收齐再继续模型对话。当前源码采样与独立工程实验也可同时进行。共享依赖查询合并在途重复读取，保留每项回执及正文地址；多个 read 不再覆盖先前的查询目的和回执。设计读取与模型制作读取同样支持批量。源码变更和最终交付不得与查询混批。当前证据 ID 只在 revisionLedger.currentEvidence 提供，业务校验仍按当前源码哈希拒绝旧证据；工具 schema 不再嵌入每次变化的证据枚举，保留稳定缓存前缀。

## 当前入口清单

共 **40 个阶段化原生入口**；前缀区分权限，不表示 40 种能力。

| 阶段 | 前缀 | 操作 | 数量 |
| --- | --- | --- | ---: |
| 设计 | submit_design | 交付、read | 2 |
| 效果制作 | submit_build_code_ | 六种 analyze、experiment、skill_diagnose、draft、revise、read、finish | 12 |
| 独立模型制作 | submit_model | 交付、read | 2 |
| 完整评审 | submit_review_ | 六种 analyze、experiment、skill_diagnose、pass、insufficient、revise、read | 12 |
| 模型评审 | submit_model_review_ | 六种 analyze、experiment、pass、insufficient、revise、read | 11 |
| 参数纠错 | repair_submission | 只修复尚未执行的错误提交 | 1 |

## 复现边界

真正完整实验使用 `npm run experiment:agent -- <request.json>`，request 仅含原始 prompt 和需要的正式验证设置；不传 `--resume`、旧设计、候选源码或手写生成结果。从设计、制作、拼装运行到直接评审验收全部走生产主循环。原始响应、PNG、失败、中断和逐调用用量都写入忽略的 `.local/experiments`。制作读工程图片用顶层 `engineering:[id]`；完整评审读玩家图片用顶层 `images:[id]`，不把评审专有字段提交到制作入口。实验入口和输出说明见 [README](../README.md)。

不设置客户端总 token、时限、重试或评审轮数上限。没有进展时由实际证据诊断并修复工具、契约或 prompt，明确取消受影响实验后从语义输入重跑；不把续跑或多次试验的合计冒充单次成功成本。

JSON 提交纠错提供已解码的 `correction.document`；原生 `repair_submission` 只提交 `edits`，待修提交身份/哈希由宿主绑定。结构校验纠错只接受 diagnostics 所指字段的修正，不允许因缺 summary 等错误重写已有正确补丁或删掉调用；缺字段用 `add`，已有字段按 JSON Pointer 直接 `replace`。错层字段只有在当前已存在对象中找到工具 schema 声明的唯一同名空目标、原值满足该字段契约且迁移不产生新结构错误时，才列入 `correction.relocations`；模型用 `{op:"move",from,path}` 选择该路径对，宿主原值搬运，不允许删除条件、改值、覆盖目标或跨调用迁移。例如 `experiment.scenario` 应迁入 `experiment.observation.scenario`，不能删掉场景条件后仍执行原实验意图。仅 `source` 源码字段允许 `op:text` 局部替换。不可解析文本仍用原文匹配或 UTF-16 坐标。补丁匹配一次返回全部错误，不接受模糊替换，也不把部分标识符的偶然匹配当作定位证据。

纠错操作失败后，`error/diagnostics` 仍保留待修业务根因；`lastRepairError` 单独记录修复参数或操作错误，不能删除根诊断或扩大修改范围。没有已证明的迁移目标时，原生 schema 不提供 `move`。`repairHints` 只说明契约事实和可确定的局部操作，由模型提交后重验：例如合法根层 `summary` 已存在时，提示删除额外的错层 `summary` 并保留全部条件；其他未知数据不会被一律建议删除。同值替换、仅调整 JSON 空白或对象字段顺序均不算有效修复，不改变待修提交版本。


所有 source 字段明确要求宿主注入参数后的函数体；静态检查直接指出未调用的箭头/函数包装会返回 undefined，防止构造错误被误诊为 Quarks 返回对象不兼容。

<!-- lang:en -->
# Agent tools and query contracts

English · [中文](#agent-工具与查询契约)

[schema.ts](../server/agent/schema.ts) defines tool entries. [provider.ts](../server/provider.ts) generates native parameters and validates them against the same schema; [contracts.ts](../server/agent/contracts.ts) and [agent.ts](../server/agent/agent.ts) handle business validation and execution. The tool name selects the action; parameters do not add `verdict` or `result`. Every native `read` uses top-level query fields: `{summary,references?,packages?,...}`. Formal-review fields `images/evidence/revisions/engineering/engineeringDetails` also belong at the top level, never inside a `read` object. Provider adaptation creates internal dispatch objects without teaching the model another parameter format.

## Tool responsibilities

- `experiment` is the sole execution, sampling, screenshot and retest entry. Sample current source or use `experiment.repeat` for saved conditions.
- `read` queries existing chapters, installed dependencies, evidence, images and revisions. Request colour-separation instructions with `references:["skill:color-separation"]`.
- `skill_diagnose` builds full/background/per-system controls, records effective materials and analyses colour contributions. It is not an alias for ordinary screenshots.
- Six `analyze_*` tools calculate geometry, motion, rendering, interactions, values and field listings from archives. They neither run code nor inspect images nor declare artistic acceptance. `read` retrieves originals; analysis returns calculations and source paths.
- `draft/revise/finish` save or deliver source. Formal source changes trigger a rerun and new player images. Review combines the original request, actual images and facts to select the next action; `pass/insufficient` request acceptance or finish honestly. Source changes and final submissions run separately. A draft with `pending=[]` may omit `observation` to experiment first; attaching an observation or calling `finish` formally delivers it.

## One experiment entry

New sampling uses `{summary,experiment:{purpose,observation,program?}}`. `observation.samples` is an array of `{time,camera,reason,diagnostic?}`. Scene control and explicit replay belong in `observation.scenario` and `observation.replay`.

| Stage and program | Result and evidence authority |
| --- | --- |
| Construction: omit program or use `{draftHash:code.hash}` | Run saved source assembled with real model assets; engineering images/facts are diagnostic only |
| Complete review: omit program or use `{draftHash:code.hash}` | Run current formal source into `batches`, capturing host player images; evidence meeting source, scene, time and view requirements can support acceptance |
| Explicit independent v4 program | Run an isolated probe into `engineering`; it cannot replace the finished spell's player evidence |
| Independent model review | Accept only purpose and observation; run the current model with four required views, without scene changes, system isolation or program replacement |
| `{summary,experiment:{repeat:[id]}}` | Execute current source under original conditions marked `repeatable=true` in `engineering.catalog`; multiple conditions need no source or sampling retransmission |

The same version and sampling reuse results by default. Condition identity recursively normalizes object-field order and system/hidden-object sets while preserving sampling schedules, scene operation order and distinct conditions. Set `replay:true` only to investigate randomness or intermittency. Use observed `system.index` values; old indices do not establish new-version identity. Isolated images and probes are not player views. Changing source does not make old evidence valid.

## Batched queries and interface facts

[prompts.ts](../server/agent/prompts.ts) prohibits filling interface gaps from memory, analogy or speculation, including Quarks exports, signatures, particle data, callback order and lifecycle. Use supplied runtime/schema facts and installed-version source; query missing facts and experiment on behaviour that execution can distinguish. Design determines ability and artistic relationships, not invented APIs.

Submit foreseeable independent queries or experiments together, or as lists within `read`, using a short purpose and parameters. Another batch is warranted when results reveal a new dependency. Reuse bodies by provenance and hash instead of repeatedly guessing paths or confirming the same fact.

Design, effect construction and each model construction start with their normal `read` entry in a reference-preparation mode that exposes query schemas only. Preparation and submission repair use `thinking.type=disabled` with `tool_choice=required`; construction and engineering review independently use low reasoning effort; semantic design retains configured effort. The same reviewer inspects images, checks requirements and revises. All stages retain the server's 393216-token response allowance without client output quotas. Empty preparation queries are allowed when supplied knowledge is sufficient.

Design receives the default player's distance, field of view and pixel projection scale, then chooses the main form's scale and actual player composition. Construction calls `world.camera.frame({center,radius,direction?})` and follows shared motion for tracking/zoom. Live gameplay, construction sampling and acceptance use that same actual player camera. Diagnostic close-ups remain separate.

For known classes, functions or types, `packages:[{package,action:"symbols",symbols:[...]}]` returns actual matching declaration files and full bodies. Symbol indexes and bodies are retained separately; bodies use the ordinary read cache. Foundation lines already supplied are not resent. Stage handoffs retain original bodies, and later file reads reuse them. A declaration does not prove an entry point exports a symbol; inspect actual exports. Use `files/search` for unknown names and `read` for known paths.

Construction foundations include installed Quarks generator declarations, interval/colour implementations, Three geometry/material/texture declarations and DataTexture implementation. Model construction also receives actual Quarks rendering, material and shader foundations. Shared facts retain their bodies across construction and review rather than reverting to catalog entries.

Fully validated independent calls execute concurrently, then the complete batch returns before conversation continues. Current-source sampling can accompany independent experiments. Duplicate in-flight dependency reads are merged while each query retains its receipt and body address; subsequent reads do not erase earlier purposes. Design and model-construction reads also support batching. Source changes and final delivery cannot mix with queries. Current evidence IDs are supplied in `revisionLedger.currentEvidence`; business checks still reject stale hashes, while stable tool schemas avoid per-call evidence enums.

## Current entry inventory

There are **40 stage-specific native entries**. Prefixes indicate permissions, not 40 different capabilities.

| Stage | Prefix | Operations | Count |
| --- | --- | --- | ---: |
| Design | submit_design | Deliver, read | 2 |
| Effect construction | submit_build_code_ | Six analyze tools, experiment, skill_diagnose, draft, revise, read, finish | 12 |
| Independent model construction | submit_model | Deliver, read | 2 |
| Complete review | submit_review_ | Six analyze tools, experiment, skill_diagnose, pass, insufficient, revise, read | 12 |
| Model review | submit_model_review_ | Six analyze tools, experiment, pass, insufficient, revise, read | 11 |
| Submission repair | repair_submission | Repair an unexecuted rejected submission | 1 |

## Reproduction and submission repair

A fresh complete experiment uses `npm run experiment:agent -- <request.json>` with the original prompt and required formal verification settings. Do not pass `--resume`, old designs, candidate source or handwritten generated results when measuring a fresh run. Design, construction, assembly, execution and direct review all follow the production loop. Raw responses, PNGs, failures, interruptions and per-call usage go under ignored `.local/experiments`. Construction reads engineering images with top-level `engineering:[id]`; complete review reads player images with top-level `images:[id]`. Review-only fields are invalid in construction. See [README](../README.md).

There are no client total-token, duration, retry or review-round limits. Diagnose stalled work using actual evidence, fix the tool/contract/prompt, explicitly cancel affected experiments and restart from semantic input. Never describe continuation or aggregate trials as the cost of a single successful run.

JSON repair provides decoded `correction.document`. Native `repair_submission` sends only `edits`; the host binds submission identity and hash. Structural repair is limited to fields identified by diagnostics. Missing `summary`, for example, does not authorize rewriting an otherwise-correct patch or deleting a call. Use `add` for missing fields and JSON Pointer `replace` for existing ones.

A misplaced field appears in `correction.relocations` only when an existing object offers one uniquely named empty schema target, the original value satisfies the target contract and moving it creates no new structural error. The model chooses `{op:"move",from,path}` from these pairs; the host moves the original value without deleting conditions, changing values, overwriting targets or crossing calls. For example, move `experiment.scenario` to `experiment.observation.scenario`; do not delete scene conditions and claim to preserve experiment intent. Only source fields allow `op:text` edits. Unparseable text uses exact matching or UTF-16 coordinates. Patch validation reports all errors together, rejects fuzzy replacement and does not treat accidental identifier fragments as reliable anchors.

After a failed repair, `error/diagnostics` retain the original business failure; `lastRepairError` separately describes the repair operation. Repair failure cannot erase root diagnostics or expand scope. Without a proven relocation, the native schema offers no `move`. `repairHints` state contract facts and deterministic local operations for model submission and revalidation. If a valid root `summary` exists, an extra misplaced summary may be deleted while preserving conditions; arbitrary unknown data is not always safe to remove. Same-value replacements, whitespace-only changes and object-field reordering are not effective repairs and do not advance the rejected version.

Every `source` field requires a function body with host-injected parameters. Static checks identify uncalled arrow/function wrappers that would return `undefined`, preventing construction errors from being mistaken for incompatible Quarks return values.

User-facing names, summaries, reasons and new comments follow the request language at every stage, including lookup and submission repair. Tool names, schema keys, IDs and verbatim evidence stay unchanged.
