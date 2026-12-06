<!-- lang:zh-CN -->
# 架构与职责

[English](#architecture-and-responsibilities) · 中文

Runtime Spellcraft 的核心是从原始描述创作、运行和修复能力的 Agent。工作台与小游戏提供不同的验证环境，共用原生 v4 运行实现。

## 正式流程

原始描述 → 资料查询 → 设计 → 效果代码与可选模型制作 → 静态检查与拼装 → 隔离运行 → 图片和事实评审 → 必要的局部修订与复测 → 返回结果。

| 模块 | 职责 |
| --- | --- |
| [agent.ts](../server/agent/agent.ts)、[design.ts](../server/agent/design.ts) | 设计、并行制作与评审修复循环 |
| [schema.ts](../server/agent/schema.ts)、[contracts.ts](../server/agent/contracts.ts) | 原生工具参数、结构与业务校验 |
| [references.ts](../server/agent/references.ts)、[dependencies.ts](../server/agent/dependencies.ts) | 读取项目知识与当前安装依赖，按来源去重 |
| [experiments.ts](../server/agent/experiments.ts)、[skills.ts](../server/agent/skills.ts) | 草稿试验、可执行诊断与同条件复测 |
| [verify.ts](../server/agent/verify.ts)、[AgentProbe.ts](../src/runtime/AgentProbe.ts) | 仓库无头浏览器执行、截图和真实运行事实 |
| [acceptance.ts](../server/agent/acceptance.ts)、[requirements.ts](../server/agent/requirements.ts) | 证据资格与明确用户期限的确定性核验 |
| [revisions.ts](../server/agent/revisions.ts)、[recovery.ts](../server/agent/recovery.ts) | 源码补丁、哈希与已接受检查点恢复 |
| [session.ts](../server/agent/session.ts)、[provider.ts](../server/provider.ts) | 调用、工具对话、纠错、取消、重试和用量 |

设计决定能力、造型关系和验收观察点；稳定实体可交给独立模型制作，时变效果由效果代码实现。宿主按契约拼装原始函数体，不替模型改写创作内容。未知接口通过已安装依赖的声明与源码查询。

制作期可以运行真实草稿或独立探针，但其结果仅用于工程诊断。正式评审同时读取用户原文、源码、玩家图和实际事实；需要时查询归档数据、补测或提交行补丁。修改后重跑，不沿用旧版本验收。

## 能力与场景的边界

| 环节 | 输入与权限 |
| --- | --- |
| 创作 | 用户原始能力描述、通用宿主接口与制作知识 |
| 施法 | `world.cast={casterId,targetId?,point?}`，对象指向和空间点最多一个 |
| 运行 | 真实对象、碰撞、物理世界、命中及生命反馈 |
| 验证 | 独立通用布局、玩家视角、可选施法输入和场景操作 |
| 小游戏 | 独立维护目标、计分与胜负，不把通关答案传给能力 |
| 显式修改 | 原程序、原始描述及用户提出的修改意见 |

游戏工坊不发送当前关卡布局或施法输入。实验台可指定验证初态，但它不进入设计和制作提示。游戏失败不自动成为能力缺陷；被墙阻挡、未命中或不适合当前局面都可能符合原始语义。

## 运行与证据

源程序是 v4 JSON 中的原生 JavaScript 函数体，使用 Quarks、Three.js、Rapier 和 `world`。宿主提供固定步时钟、资源回收和物理查询，具体运动及交互由源码实现。详见[运行接口](visual-effects.md)。

玩家视角采用 `player-view-v3`。工作台、游戏、制作预览及正式采样共用镜头和渲染规则；招式可用 `world.camera.frame` 设置真实构图。诊断机位或系统隔离图不替代普通玩家图。

证据携带源码哈希、场景、采样时间和实际相机。同版同条件可复用已有批次，显式重放可以检查随机性。分析工具只计算归档数据，不产生视觉通过结论。

- `failed`：当前版本存在已观测的确定性失败。
- `needs-review`：没有充分证据作通过判断，或制作在正式验收前结束。
- `verified`：当前版本在已观测条件下通过，不能推广为任意场景保证。

## 中断、用量与持久化

每次原始调用、有效提交、补丁、运行证据和费用回报都落在忽略的 `.local/`。图像按内容哈希去重，数值压缩不删除原始事实。恢复保留已接受源码及真实对话；显式上游截断不执行部分提交，也不把未知用量记作零。

网络与可重试服务错误退避恢复，认证等不可重试错误如实返回。用户可以取消模型与验证进程；不添加客户端总 token、时间、长度或修复次数限制。记录的具体含义见[记录与证据](recording.md)。

正式网页与命令行共用一个 `runAgent`。内部的制作阶段终点仅用于回归测试，不提供另一套模型、提示或历史设计注入入口。

## 国际化边界

工作台、小游戏及文档页支持中文与 English 切换，优先采用 URL 的 `lang`，其次为保存的偏好和浏览器语言；未支持的语言回退为英文。切换界面不会翻译用户描述、生成源码或原始证据。Agent 的输出语言独立跟随本次需求；显式修订以反馈语言为准，明确的输出语言要求优先。协议字段和证据引用保持原样。

<!-- lang:en -->
# Architecture and responsibilities

English · [中文](#架构与职责)

Runtime Spellcraft centres on an Agent that creates, runs and repairs abilities from an original description. The workbench and game provide different verification environments and share one native v4 runtime.

## Production workflow

Original description → reference lookup → design → effect code and optional model construction → static checks and assembly → isolated execution → image and fact review → local revisions and retesting as needed → result.

| Module | Responsibility |
| --- | --- |
| [agent.ts](../server/agent/agent.ts), [design.ts](../server/agent/design.ts) | Design, parallel construction and the review/repair loop |
| [schema.ts](../server/agent/schema.ts), [contracts.ts](../server/agent/contracts.ts) | Native tool parameters, structural validation and business rules |
| [references.ts](../server/agent/references.ts), [dependencies.ts](../server/agent/dependencies.ts) | Project knowledge and installed dependencies, deduplicated by provenance |
| [experiments.ts](../server/agent/experiments.ts), [skills.ts](../server/agent/skills.ts) | Draft experiments, executable diagnostics and retests under the original conditions |
| [verify.ts](../server/agent/verify.ts), [AgentProbe.ts](../src/runtime/AgentProbe.ts) | Repository-managed headless execution, screenshots and observed runtime facts |
| [acceptance.ts](../server/agent/acceptance.ts), [requirements.ts](../server/agent/requirements.ts) | Evidence eligibility and deterministic checks of explicit user deadlines |
| [revisions.ts](../server/agent/revisions.ts), [recovery.ts](../server/agent/recovery.ts) | Source patches, hashes and recovery of accepted checkpoints |
| [session.ts](../server/agent/session.ts), [provider.ts](../server/provider.ts) | Calls, tool conversations, submission repair, cancellation, retries and usage |

Design specifies ability semantics, form relationships and acceptance observations. Stable entities can be assigned to independent model construction; effect code implements changing behaviour. The host assembles original function bodies according to their contracts without rewriting creative content. Unknown interfaces are queried from installed declarations and source.

Construction may run real drafts or separate probes, but those results serve engineering diagnosis. Formal review reads the user's original text, source, player images and observed facts together. It can query archives, collect more evidence or submit line patches. A revision is rerun; acceptance of an older version does not transfer.

## Ability and scene boundaries

| Stage | Input and authority |
| --- | --- |
| Creation | Original ability description, general host interfaces and authoring knowledge |
| Casting | `world.cast={casterId,targetId?,point?}`; at most one of object target and point |
| Execution | Actual objects, collisions, physics world, hit and health feedback |
| Verification | Separate general layout, player view, optional cast input and scene operations |
| Game | Owns goals, scores and outcomes without passing puzzle solutions into abilities |
| Explicit revision | Original program, original description and user feedback |

The game studio sends neither the current level layout nor cast input. The workbench can specify verification initial conditions, but these do not enter design or construction prompts. Losing a game does not automatically identify an ability defect: blockage, misses or poor suitability can all match the original semantics.

## Runtime and evidence

The source is a native JavaScript function body inside a v4 JSON program, using Quarks, Three.js, Rapier and `world`. The host supplies fixed-step time, cleanup and physical queries; source code implements motion and interactions. See the [runtime interface](visual-effects.md).

The workbench, game, construction previews and formal sampling share `player-view-v3` camera and rendering rules. A spell can set its actual composition with `world.camera.frame`. Diagnostic cameras and isolated-system images do not replace ordinary player images.

Evidence identifies the source hash, scene, sampling times and actual camera. Existing batches can be reused for the same version and conditions; explicit replay can investigate randomness. Analysis tools calculate archived data and never declare visual acceptance.

- `failed`: the current version has an observed deterministic failure.
- `needs-review`: evidence is insufficient for acceptance, or construction ended before formal review.
- `verified`: the current version passed under the observed conditions; this is not a guarantee for arbitrary scenes.

## Interruptions, usage and persistence

Raw calls, accepted submissions, patches, evidence and reported usage are saved under ignored `.local/`. Images are deduplicated by content hash; numeric compression preserves original facts. Recovery retains accepted source and actual dialogue. Explicit upstream truncation never executes a partial submission or records unknown usage as zero.

Network and retryable service errors use backoff. Nonretryable errors such as authentication failures are returned accurately. Users can cancel model and verification processes. There are no client-side total-token, duration, length or repair-count limits. See [recording and evidence](recording.md).

The production web and CLI entries share one `runAgent`. The internal construction-only endpoint is for regression tests; it does not introduce another model, prompt set or historical-design injection path.

## Internationalization boundaries

The workbench, game and documentation support Chinese and English. Selection priority is URL `lang`, saved preference, then browser language; unsupported locales fall back to English. Switching the interface preserves user descriptions, generated source and raw evidence. Agent output independently follows the current request; explicit revisions follow the feedback language, and explicit output-language instructions take priority. Protocol fields and evidence quotations remain unchanged.
