<!-- lang:zh-CN -->
# Runtime Spellcraft

[English](#runtime-spellcraft--english) · 中文

Runtime Spellcraft 是一个用自然语言制作 3D 招式的 Agent 实验项目。输入是对形态、运动、触发、物理作用和结束方式的描述；输出是可保存、再次施放和修改的原生 JavaScript 程序，以及生成过程中的运行证据和评审结果。

Agent 编写 Three.js / Quarks / Rapier 代码，在本地无头浏览器中执行，读取真实截图与物理数据，再决定是否查询接口、补做实验或修改源码。仓库包含 Agent、本地模型服务、共享运行时，以及工作台和小游戏两个使用入口。

目前是研究原型。软件流程有自动回归检查，复杂招式的生成质量、评审一致性和成本仍需通过真实实验评估。内置招式与测试夹具为手写样例，不代表模型生成质量。

## 实际生成展示

**星穹王冠：引力新星**：以同义的中文和英文需求分别运行 DeepSeek Agent，制作三道旋转金环、蓝紫能量核心与青蓝星流；蓄能时牵引物体，坍缩后释放向外推进的冲击环。下图来自各自生成并经反馈精修的原生 v4 程序，不是内置手写样例。

![中文需求生成的星穹王冠，金色轨道环围绕蓝紫核心与青蓝星流](public/showcase/astral-crown-zh.png)

中文需求生成版本，蓄能阶段。

![英文需求独立生成的 Astral Crown，分段金环、紫色核心与发光青蓝螺旋](public/showcase/astral-crown-en.png)

英文需求独立生成版本，蓄能阶段。

两版均完成真实生成、运行、诊断与修订，最终 Agent 状态为 `verified`。额外空场复核中，施法者移动后效果仍固定于指定点；中文版约 12.02 秒、英文版约 11.78 秒自然结束，粒子与渲染批次回收。截图于 2026-12-06 使用仓库运行时与无头浏览器采集，分辨率 2560×1440：移除测试物体，隐藏人物、网格及地面外观，保留地面物理，人工选择时刻与机位，未做后期修图。这是一次具体实验的展示，不保证任意需求都能达到相同质量。

## 目录

- [实际生成展示](#实际生成展示)
- [设计目的](#设计目的)
- [本地运行](#本地运行)
- [使用方法](#使用方法)
- [架构与生成流程](#架构与生成流程)
- [Agent 工具为什么这样划分](#agent-工具为什么这样划分)
- [运行原理与证据](#运行原理与证据)
- [命令行实验与记录](#命令行实验与记录)
- [开发与文档](#开发与文档)
- [许可证](#许可证)
- [当前边界](#当前边界)

## 设计目的

项目研究的是：**模型能否把能力描述转化为有视觉表现、时序行为和实际场景作用的程序，并根据运行结果修正它。** 例如，“撞到物体后爆开并推动物体”同时涉及碰撞位置、爆发时机、视觉连续性和冲量；只生成一段代码或一张好看的图，无法确认这些关系是否成立。

为此，当前实现采用以下设计：

| 设计 | 原因与代价 |
| --- | --- |
| 直接生成原生 JavaScript | 允许模型使用函数、共享规则、几何构造和数值计算表达复杂行为。代价是必须处理真实库接口、资源生命周期和执行错误。 |
| 制作过程中可查询、运行和诊断 | 接口正确性从当前安装包确认，行为从运行中观察；模型不必等整份代码完成后才发现问题。 |
| 外观与实际作用共同验收 | 截图用于判断形态、颜色和可读性；运行数据用于检查运动、碰撞、伤害与受力。两类证据互相补充。 |
| 能力与具体关卡解耦 | 生成依据能力语义；运行时再接收施法者和指向。关卡目标与计分由游戏维护，同一程序可以在不同场景使用。 |
| 保留源码修订与证据身份 | 让一次修改、一次运行和一次结论可以对应起来；旧版截图不能证明新版已经修好。 |

工作台用于检查生成过程、源码和运行状态；小游戏用于观察同一能力在连续物理世界中的表现。两者共用执行实现。小游戏只是验证环境，通关与否不直接决定能力是否符合描述。

## 本地运行

需要 **Node.js 24+**，交互浏览器需要支持 **WebGL2**。

```sh
npm ci
npm run dev
```

打开终端显示的本地地址：

| 路径 | 用途 |
| --- | --- |
| `/?mode=lab` | 工作台：生成、查看源码、检查场景、暂停、单步和重新运行 |
| `/` | 小游戏：移动、瞄准，在连续世界中重复施放能力 |
| `/docs/` | 本文及专题文档的 HTML 阅读页 |

不配置模型也可以运行两种[内置手写招式](src/examples/demoSpells.ts)。游戏中用 WASD / 方向键移动，鼠标瞄准，点击或空格施法，数字键换招；触屏使用方向按钮和“施放”。

### 启用 Agent

先安装仓库管理的验证浏览器：

```sh
npm run browser:install
```

**仓库不附带 API Key，默认等待使用者填写自己的凭据。** 先在 [DeepSeek 开放平台的 API Keys 页面](https://platform.deepseek.com/api_keys)创建个人 Key，再选择以下一种配置方式（[官方接入说明](https://api-docs.deepseek.com/)）：

1. **在界面填写**：运行 `npm run dev`，打开 `/?mode=lab` 工作台，在“招式描述”下方的 **DeepSeek 设置 → API Key** 输入框粘贴 Key，选择思考强度，然后点击 **保存并测试连接**。连接成功后即可生成。此方式只保存在本地服务进程内，重启服务后需要重新填写。
2. **在本机文件填写**：复制 [.env.example](.env.example) 为仓库根目录的 `.env.local`，将 `DEEPSEEK_API_KEY=` 的等号后填入自己的 Key，保留 `MODEL_PROVIDER=deepseek-cloud`，然后启动或重启 `npm run dev`。模型与思考强度配置以 `.env.example` 为准。

连接测试会验证图片与工具调用，连接测试和真实生成都会产生 API 用量。Key 只用于服务端请求；不要使用 `VITE_` 前缀，也不要把 Key 写入源码、README、HTML、截图或提交记录。`.env.local` 已被 Git 忽略，`.env.example` 中的 Key 必须保持空白。如果曾设置系统或终端的 `DEEPSEEK_API_KEY` 环境变量，启动时也会读取它；要恢复“等待填写”，需移除该变量、清空 `.env.local` 中的 Key，并重启终端与本地服务。静态 GitHub Pages 页面不会保存 Key，也不能直接调用这个本地生成服务。

模型接口仅在 `npm run dev` 的本地服务中可用。`npm run build` 生成的静态应用可以离线试玩和阅读文档，生成能力仍需本地模型服务。Agent 验证需要启动 Node / Chromium 子进程，出现 `spawn EPERM` 时应检查执行环境是否允许子进程。

## 使用方法

工作台、小游戏和文档页可通过 **中文 / English** 切换语言；首次访问跟随浏览器语言，也可用 `?lang=en` 或 `?lang=zh-CN` 指定。偏好保存在本机。界面切换保留当前输入与运行状态，不改写已保存的程序或证据。

Agent 的名称、说明与评审输出跟随需求语言，与界面语言独立；修改已有招式时以本次反馈语言为准，也可明确要求“用英文回答”或“respond in Chinese”。源码字段、API 名称与用户原文引用保持原样。英文硬约束解析支持独立、无条件的整招结束句及阿拉伯数字、英文数字，例如 `The whole spell must end within 2.5 seconds.`、`The effect should dissipate within six seconds.`。条件、局部阶段、相对时钟或冲突期限仍交给语义评审，不强行编译为整招限制。现有翻译覆盖中文和英文；其他语言界面回退到英文。

1. 打开工作台，配置模型并测试连接。按需要调整试验场布局和施法指向；它们用于验证初态，不进入设计与制作提示。
2. 在“招式描述”中写出能力规则，点击“生成招式”。描述可以包含主形、运动、触发条件、作用对象、物理后果和结束条件。
3. 等待设计、制作、运行和评审。界面显示当前阶段、模型用量和实际等待时间；可以通过“取消制作”中止。
4. 查看生成源码、程序 JSON 和“Agent 验收结果”，结合运行画面检查结果。`verified`、`needs-review`、`failed` 的含义见下文。
5. 使用“再次释放”重新执行保存的程序；这一步不调用模型。在小游戏中，可以装备已有招式，或进入工坊制作并带回游戏；需要修改时提交具体反馈。

例如，下面是一段可用作输入的**手写需求**，并非已经完成的实验结果：

> 从施法者前方向指向发射一枚青色光球。光球遇到第一个可碰撞物体后停止前进，爆成向外扩散的光环，并向被击中的物体施加沿飞行方向的冲量。没有命中时继续飞行并在 3 秒后消散。

这个输入提供了命中和未命中两条路径，便于分别检查。它不指定关卡答案；墙壁、目标和空地可能产生不同结果。显式修改会携带原程序、原始描述与反馈，从已有成品进入修订。

## 架构与生成流程

```text
工作台 / 游戏工坊                    命令行实验
        │ /api/model/generate              │
        └──────────────┬───────────────────┘
                       ▼
                   runAgent
                       │
       资料准备 → 语义设计与实现分工
                       │
              ┌────────┴────────┐
              ▼                 ▼
         效果代码制作       可选模型部件制作
         查询 / 草稿       独立几何与材质工厂
         实验 / 修订       模型预览与评审
              └────────┬────────┘
                       ▼
               静态检查与确定性拼装
                       │ native v4 程序
                       ▼
        无头 Chromium → 共享运行时 → 玩家图与运行事实
                       │
                       ▼
                  完整效果评审
                       │
           查询 / 补测 / 行补丁 ──→ 重新运行与评审
                       │
                       ▼
              候选程序、状态与实验记录
```

### 各层的职责

| 层 | 主要实现 | 负责什么 |
| --- | --- | --- |
| 入口与本地服务 | [vite.config.ts](vite.config.ts)、[BehaviorPanel.ts](src/ui/BehaviorPanel.ts)、[run-agent.ts](scripts/run-agent.ts) | 接收需求、服务端配置、进度与取消；网页和命令行调用同一 Agent。 |
| Agent 调度 | [agent.ts](server/agent/agent.ts)、[design.ts](server/agent/design.ts)、[session.ts](server/agent/session.ts) | 管理阶段、调用模型、准备上下文、执行工具、维护修订与用量。 |
| 制作与契约 | [schema.ts](server/agent/schema.ts)、[contracts.ts](server/agent/contracts.ts)、[compose.ts](server/agent/compose.ts) | 定义工具参数、业务约束、模型部件与效果代码的拼装方式。 |
| 执行与渲染 | [Runtime.ts](src/runtime/Runtime.ts)、[VisualEffects.ts](src/world/VisualEffects.ts)、[Playground.ts](src/world/Playground.ts) | 固定步推进、Quarks 粒子系统、Three.js 渲染、Rapier 物理及资源清理。 |
| 取证与验收 | [verify.ts](server/agent/verify.ts)、[AgentProbe.ts](src/runtime/AgentProbe.ts)、[acceptance.ts](server/agent/acceptance.ts) | 在临时浏览器上下文中运行、采样、截图，并检查证据是否属于当前候选及适用条件。 |

### 为什么分开设计、效果代码与模型部件

设计阶段确定能力语义、造型关系、生命周期和验收观察点，再决定哪些部分由粒子表达，哪些需要三维建模。具体库接口由制作阶段查询当前安装版本，不由设计阶段凭记忆规定。

效果代码负责时序、运动和场景交互。需要稳定三维形体时，可以另外制作几何与材质工厂，并通过 Quarks 的 Mesh 粒子使用；效果制作与独立部件制作可以并行。模型工厂不获得 `world`，也不独立管理场景或动画。宿主按契约原样拼装函数体，完整评审再检查拼装后的实际效果。

独立模型的预览通过，只说明该部件在模型检查条件下可用；它进入完整招式后的尺度、运动、渲染和交互仍需验收。阶段分工与数据边界详见[架构文档](docs/architecture.md)。

## Agent 工具为什么这样划分

工具按“获取事实、开展实验、分析数据、修改候选、提交结论”分工。阶段前缀决定当前权限，例如 `submit_build_code_read` 与 `submit_review_read` 共享查询能力，但评审可以读取正式玩家证据。完整参数与阶段入口清单见 [Agent 工具契约](docs/agent-tools.md)。

| 工具类别 | 用途 | 为什么独立存在 |
| --- | --- | --- |
| `read` | 读取项目知识、已安装依赖的声明与源码，以及已有图片、证据和修订。 | 查询已知事实不应触发重跑；依赖版本与真实导出需要有来源。已知符号可直接用 `symbols` 批量定位，无需猜文件路径。 |
| `experiment` | 运行当前草稿、正式候选或独立探针，按指定场景和模拟时刻采样；也可按已有条件复测。 | 静态源码不能回答实际行为。统一入口保留程序身份与实验条件，区分制作诊断和正式验收。 |
| `skill_diagnose` | 执行颜色分离诊断，自动生成完整画面、背景和逐系统对照，并读取实际材质与像素数据。 | 透明混合或多个系统叠加的问题需要受控对照，仅增加一张普通截图不足以区分原因。方法正文通过 `read` 获取。 |
| `analyze_*` | 对已归档证据做确定性查询与计算。 | 将数据处理与模型解释分开；返回结果及来源路径，不重新运行，也不自动给出视觉通过结论。 |
| `draft` / `revise` / `finish` | 保存初版、提交局部行补丁、交付已完成源码及采样计划。 | 使制作可以增量推进；修改绑定当前源码哈希，保留改了什么与为何修改。 |
| `pass` / `insufficient` | 请求当前候选通过，或说明未解决障碍并结束。 | 结论要经过宿主证据检查；模型提交“通过”并不直接等于验收成功。 |
| `repair_submission` | 修正尚未执行的错误工具参数。 | 参数格式错误与程序运行缺陷分开处理，避免因为缺字段而重新生成整份已正确的源码。 |

六种数据分析分别回答不同问题：

| 分析 | 可读取的事实 | 解释时的限制 |
| --- | --- | --- |
| `analyze_geometry` | 实际 Mesh 几何缓冲、范围、顶点和三角形数量 | 数量不能证明造型正确；公告板与轨迹不适用 Mesh 测量。 |
| `analyze_motion` | 采样时刻的系统聚合范围、位置及场景物体运动 | 聚合范围不等于逐粒子轨迹；范围不变也可能正在旋转。 |
| `analyze_render` | 实际渲染设置、已有截图的前景范围与颜色统计 | 像素范围不等于单颗粒尺寸；统计不能代替看图。 |
| `analyze_interaction` | 命中事件、对象初末状态与场景运动 | 没有事件只说明未观察到事件，不能据此判定交互成功。 |
| `analyze_values` | JSON Pointer 指定的原始值及数值汇总 | 只处理已保存数据，不补造未采集的事实。 |
| `analyze_fields` | 报告某处已有的字段、路径和类型 | 用于定位下一次查询，不执行新的观测。 |

以“光球撞墙却没有推动物体”为例，Agent 可以先读取实际事件和对象状态，确认是否检测到命中；再查询当前宿主的 `impact` 接口；必要时用独立探针区分碰撞查询、冲量调用和物体约束。修改正式源码之后，仍需在完整效果中重跑，检查视觉爆发与物理响应是否同步。探针成功不能替代成品验收。

独立查询和实验可以批量执行，整批返回后继续模型对话；源码修改与终态提交单独执行，避免同一批动作读写不同版本。已有资料按来源和哈希复用，相同源码和采样条件默认复用结果；显式重放才用于检查随机性。

## 运行原理与证据

### 一份招式如何执行

唯一程序格式是 native v4：必填 `version: 4`、`name`、`source`，可选 `config`。`source` 是 JavaScript **函数体**，不是完整模块；宿主注入 `Q`、`THREE`、`RAPIER`、`world`、`config`、`own` 和 `shared`。它同步返回 Quarks 粒子系统，或包含粒子发射器的对象树。完整可执行的手写样例见 [visualExample.ts](src/runtime/visualExample.ts)，接口与返回约束见[运行手册](docs/visual-effects.md)。

- **时钟与运动**：宿主以 60 Hz 固定步推进物理、效果和渲染状态。生成代码不另开 RAF 或定时器，也不自行推进物理世界。暂停、单步与采样使用同一模拟时钟。
- **碰撞与作用**：`world` 提供对象查询、射线、球扫掠和范围查询；查询只返回接触信息。源码通过 `world.impact` 显式记录命中、伤害和冲量，也可以使用原生 Rapier 对象。
- **资源与生命周期**：`own` 登记资源，`shared` 管理共享资源引用；效果结束、停止或失败后，宿主清理系统、批次和生成的物理对象。有限效果的停发与结束规则由源码安排。
- **再次施放**：从保存的 `source/config` 和当次施法输入重建，不再次调用模型。工作台重放恢复验证布局；小游戏保留已有位移、速度、生命和世界时间，当前同一时刻只运行一份招式。

### 画面与数据如何用于验收

工作台、游戏、制作预览和正式采样共享 `player-view-v3` 的镜头与渲染规则。招式可以通过 `world.camera.frame` 指定构图；宿主记录实际相机。额外特写、隐藏物体或隔离系统的图像用于诊断，不替代普通玩家图。

每批证据绑定源码哈希、场景条件、采样时刻和视图。评审同时读取原始需求、当前源码、真实图片和运行事实。修改后重新执行，旧版本的通过判断不能沿用。确定性检查负责证据资格与可核验约束，模型负责结合这些材料评审语义和外观。

| 状态 | 含义 |
| --- | --- |
| `verified` | 当前候选在已观测条件下通过；不保证任意场景、任意随机重放均成立。 |
| `needs-review` | 证据不足，或制作在正式验收之前结束；候选仍可能可运行。 |
| `failed` | 当前候选存在已观测的确定性失败。 |

取证不是完整模拟录像，也不是可恢复全部 JS 闭包和刚体状态的快照。具体记录字段、压缩方式和证据限制见[记录与证据](docs/recording.md)。

## 命令行实验与记录

网页和命令行都使用 `runAgent`。完成环境与 Key 配置后，创建已忽略的 `.local/request.json`：

```json
{
  "prompt": "从施法者前方向指向发射一枚青色光球，遇到首个物体后爆开并推动它；未命中时在 3 秒后消散。",
  "playerView": { "entry": "game" }
}
```

```sh
npm run experiment:agent -- .local/request.json
```

命令行实验会启动所需验证环境，无需先开网页服务。输出目录由终端打印，位于 `.local/experiments/`：

| 文件或记录 | 用途 |
| --- | --- |
| `manifest.json` | 原始请求、配置、Git 与源文件身份 |
| `result.json` | 最终候选与 Agent 结果 |
| `summary.json` | 结果、耗时、逐阶段用量与未知用量计数 |
| 调用、修订、报告与 PNG | 查看实际提交、失败原因、源码变更和运行证据 |

恢复已有完整评审可在同一命令后加 `--resume <原实验目录>`；恢复不是一份新的从零实验，需合并两段记录解释成本。验证正常网页生成入口时，先启动 `npm run dev`，再运行：

```sh
npm run verify:agent -- "--prompt=你要验证的能力描述"
```

DeepSeek 单次响应请求服务端已验证的最大额度 **393216 tokens**，思考强度独立配置。客户端不设置总 token 预算、生成或验证期限、源码长度配额、重试或修复次数上限。用户可以取消；上游截断如实记录，不执行不完整提交，并保留已接受的工作。费用与用量采用服务端回报，缺失值保持未知。

## 开发与文档

```sh
npm test
npm run build
npm run check:repository
npm run test:browser
```

浏览器验证使用仓库管理的 Playwright、`.local/browsers` 中的无头 Chromium 和临时上下文，不依赖个人浏览器或登录状态；报告写入 `.local/`。Linux 如缺系统库，可运行 `node scripts/browser-tests.mjs install --with-deps chromium --only-shell`。[GitHub Actions](.github/workflows/ci.yml) 在推送和 PR 时运行这些检查，不配置模型 Key，也不执行付费生成。

这些检查覆盖软件协议、执行、取证、修复、取消和资源清理。接口模拟及手写回归夹具不证明真实模型的成功率或视觉质量；新生成的实验原件和报告仅写入本机忽略的 `.local/`，不随源码发布。

Git 仓库保留 `tests/`、`browser-tests/`、必要的手写夹具、验证脚本和 `.github/workflows/`，使其他开发者与 CI 能从检出复现检查。测试报告、浏览器二进制与临时目录、实验产物放在忽略的 `.local/`；`node_modules/`、`dist/`、`coverage/` 和私有 `.env*` 文件也不提交。空白的 `.env.example` 保留为配置模板。

公开仓库从当前实现开始，不携带公开前的开发提交、旧实验记录或测试报告。版本控制只保留复现当前实现所需的源码、配置、文档、展示资源和测试。

| 目录 | 内容 |
| --- | --- |
| `server/agent/` | Agent 调度、工具、知识查询、证据和修订 |
| `server/` | 模型接入、配置、生成历史与记录服务 |
| `src/runtime/`、`src/world/`、`src/rendering/` | 程序执行、场景、物理与渲染 |
| `src/ui/`、`src/game/` | 工作台与小游戏 |
| `scripts/` | 实验入口、浏览器验证、文档渲染与仓库检查 |
| `tests/`、`browser-tests/` | 单元测试与真实浏览器回归 |
| `docs/` | 文档页面模板与专题 Markdown |

### 文档入口与维护方式

| 文档 | 适合查什么 |
| --- | --- |
| 本 README | 项目目的、系统全貌、工具分工与上手方法 |
| [架构与职责](docs/architecture.md) | 阶段数据流、权限边界、运行与持久化 |
| [Agent 工具](docs/agent-tools.md) | 工具参数、阶段入口、批量调用、纠错与证据资格 |
| [运行接口](docs/visual-effects.md) | v4 程序、宿主 API、时间、场景交互与模型工厂 |
| [制作知识](docs/effect-authoring.md) | 运动、几何、材质、渲染和物理制作方法 |
| [记录与证据](docs/recording.md) | 实验原件、证据字段、重放、取消与用量解释 |

README 是总览的唯一正文来源，`docs/index.html` 是文档布局模板。开发服务和构建过程从 Markdown 渲染 HTML，总览与专题文档无需再手写一份网页文案。修改 README 或专题 Markdown 后，刷新 `/docs/` 即可阅读；`npm run build` 会生成静态文档和其中链接的源码文本，`npm run preview` 可检查构建结果，生成的 `dist/docs/index.html` 也可直接打开。

开发约束见 [AGENTS.md](AGENTS.md)。

## 许可证

本项目采用 [BSD Zero Clause License（0BSD）](LICENSE)，标准英文许可文本见该文件。允许任何目的的使用、复制、修改与再分发，包括商业用途和闭源再分发，不要求保留版权或许可文本。软件按原样提供，不附带担保。第三方依赖仍遵循各自的许可证；本许可不会替代它们的条款。许可分类与说明见 [Open Source Initiative](https://opensource.org/license/0bsd) 和 [GitHub Choose a License](https://choosealicense.com/licenses/0bsd/)。

## 当前边界

- 视觉评审可能不一致，复杂需求可能经历多次修订；目前没有稳定的质量、成功率、耗时或成本承诺。
- 原生源码在 JavaScript 环境执行，不是安全沙箱；非终止循环可能卡住页面，本地模型服务不面向公开托管。
- 无头 Chromium 的软件渲染验证不代表真实 GPU 帧率。粒子数量、几何复杂度和透明覆盖仍有运行成本。
- 程序 v4 与浏览器录制 v3 是不同 schema；不支持已移除的 M1 实体／动作／集合／绑定接口。

<!-- lang:en -->
# Runtime Spellcraft — English

English · [中文](#runtime-spellcraft)

Runtime Spellcraft is an Agent research project for creating 3D spells from natural language. Describe form, motion, triggers, physical effects and ending conditions. The result is a native JavaScript program that can be saved, cast again and revised, together with runtime evidence and review results.

The Agent writes Three.js / Quarks / Rapier code, executes it in a local headless browser, reads real screenshots and physics data, then decides whether to query interfaces, experiment or revise the source. This repository includes the Agent, local model service, shared runtime, workbench and a small game.

This is a research prototype. Automated regressions cover software behaviour; complex spell quality, review consistency and cost still require real experiments. Built-in spells and test fixtures are handwritten and do not demonstrate model generation quality.

## Generated showcase

**Astral Crown: Gravitational Nova** was created in two independent DeepSeek Agent runs using equivalent Chinese and English requests: three rotating golden orbits surround a blue-violet core and cyan star streams, draw objects inward while charging, then collapse into an expanding shock ring. These are native v4 programs generated and refined through feedback, separate from the handwritten demos.

![Chinese-request Astral Crown with golden orbital rings, a blue-violet core and cyan star streams](public/showcase/astral-crown-zh.png)

Chinese-request version during charging.

![Independently generated English-request Astral Crown with segmented gold rings and luminous cyan spirals](public/showcase/astral-crown-en.png)

English-request version during charging.

Both runs completed real generation, execution, diagnosis and revision, ending with Agent status `verified`. Additional empty-arena checks confirmed that the effect stayed at the indicated point after the caster moved; the Chinese version ended naturally at approximately 12.02 seconds and the English version at 11.78 seconds, with particle systems and render batches reclaimed. These 2560×1440 captures were taken on 2026-12-06 using the repository runtime and headless browser. Test objects were removed; caster, grid and ground visuals were hidden while ground physics remained. Times and cameras were chosen manually, with no image retouching. This demonstrates one experiment, not a quality guarantee for arbitrary requests.

## Purpose

The project asks whether a model can turn an ability description into a program with visible form, temporal behaviour and real effects on a scene, then improve it using observed results. “Explode on contact and push the object” requires the contact position, explosion time, visual continuity and impulse to agree. Code or an attractive still image alone cannot establish those relationships.

| Design choice | Reason and tradeoff |
| --- | --- |
| Generate native JavaScript directly | Functions, shared rules, geometry and numerical calculations express complex behaviour, but require correct interfaces, resource lifetimes and error handling. |
| Query, execute and diagnose during construction | Installed packages establish interface facts; actual execution establishes behaviour before the entire program is finished. |
| Review appearance and actual effects together | Images establish form, colour and readability; measurements establish motion, collision, damage and forces. |
| Separate abilities from levels | Generation follows ability semantics. Runtime supplies the caster and target; the game owns goals and scoring. The same program can work in different scenes. |
| Preserve source and evidence identities | Each revision, run and conclusion can be traced. An old screenshot cannot prove a new version is fixed. |

The workbench exposes generation, source and runtime state. The game tests the same ability in a continuous physical world. Winning the game does not itself establish whether the ability matches its description.

## Run locally

Requires **Node.js 24+** and an interactive browser with **WebGL2**.

```sh
npm ci
npm run dev
```

Open the local address printed by the terminal:

| Path | Purpose |
| --- | --- |
| `/?mode=lab` | Workbench: generate, inspect source and scene, pause, step and replay |
| `/` | Game: move, aim and cast repeatedly in a continuous world |
| `/docs/` | HTML reader for this README and the topic documents |

Two [handwritten demo spells](src/examples/demoSpells.ts) work without model configuration. Move with WASD or arrow keys, aim with the mouse, click or press Space to cast, and use number keys to switch spells. Touchscreens provide movement buttons and Cast.

### Enable the Agent

Install the repository-managed verification browser:

```sh
npm run browser:install
```

**No API key is included; users supply their own credentials.** Create a personal key on the [DeepSeek API Keys page](https://platform.deepseek.com/api_keys), then choose one setup method ([official API guide](https://api-docs.deepseek.com/)):

1. **Enter it in the UI:** run `npm run dev`, open the `/?mode=lab` workbench, and paste your key into **DeepSeek settings → API Key**, below the spell description. Choose a reasoning effort and select **Save and test connection**. Once connected, you can generate spells. This method stores the key only in the local server process; enter it again after restarting the server.
2. **Enter it in a local file:** copy [.env.example](.env.example) to `.env.local` at the repository root, put your key after `DEEPSEEK_API_KEY=`, keep `MODEL_PROVIDER=deepseek-cloud`, then start or restart `npm run dev`. See `.env.example` for model and reasoning-effort settings.

Connection testing verifies images and tool calls; testing and generation incur API usage. Keys are used only by the server. Do not use a `VITE_` prefix or put keys in source, README, HTML, screenshots or commits. `.env.local` is ignored by Git, and the key in `.env.example` must stay blank. A system or terminal `DEEPSEEK_API_KEY` environment variable is also read at startup. To return to the unconfigured state, remove that variable, clear the key in `.env.local`, and restart the terminal and local server. Static GitHub Pages hosting does not store keys or provide the local generation service.

Model endpoints are available only through the local `npm run dev` server. The static build supports offline demos and documentation; generation still needs the local service. Agent verification launches Node and Chromium subprocesses. A `spawn EPERM` error means the execution environment should be checked for subprocess permissions.

## Use the application

1. Open the workbench, configure the model and test the connection. Adjust the verification layout and cast target as needed; these initial conditions do not enter design or construction prompts.
2. Enter a spell description and select Generate spell. Include form, motion, triggers, targets, physical consequences and ending conditions.
3. Wait through design, construction, execution and review. The UI shows stage, model usage and real elapsed time. Cancel generation stops the task.
4. Inspect JavaScript, program JSON, Agent review and the actual animation. The status meanings are described below.
5. Cast again reuses saved code without calling the model. Equip a spell in the game, or create one in the studio and bring it back. Submit specific feedback to revise an existing spell.

This **handwritten example request** is an input, not a completed experiment:

> Launch a cyan orb from in front of the caster toward the cast target. On contact with the first collidable object, stop, expand into a ring and apply an impulse to that object along the direction of travel. If nothing is hit, continue flying and disappear after three seconds.

It defines hit and miss branches for separate checks without specifying a puzzle solution. Walls, targets and empty space can produce different outcomes. Explicit revisions carry the original program, description and feedback.

### Language selection

The workbench, game and documentation have a **中文 / English** selector. The initial language follows the browser; use `?lang=en` or `?lang=zh-CN` to override it. The choice is saved locally. Switching the interface preserves inputs, source and current execution.

Generated names, descriptions and review explanations follow the request language independently of the interface. Revisions follow the current feedback language. Explicit instructions such as “respond in Chinese” or “用英文回答” take priority. JSON keys, API names and exact quotations remain unchanged. The interface currently supports Chinese and English; other locales fall back to English.

The deterministic requirement parser accepts standalone, unconditional whole-spell completion sentences with numeric or English-word durations, such as `The whole spell must end within 2.5 seconds.` and `The effect should dissipate within six seconds.` Chinese numeral equivalents are supported too. Conditions, local stages, relative clocks and conflicting deadlines remain for semantic review. Uncompiled text still contains requirements; this parser is not a general natural-language understanding system. These deadlines constrain spell behaviour, never generation or verification time.

## Architecture and generation

```text
Workbench / game studio                 CLI experiment
            └─────────────────┬────────────────┘
                              runAgent
                                 │
                 References → semantic design
                                 │
                ┌────────────────┴───────────────┐
           Effect code                   Optional model assets
      query / draft / experiment          geometry/material factory
             / revision                       preview / review
                └────────────────┬───────────────┘
                   Static checks and deterministic assembly
                                 │ native v4
                    Headless Chromium + shared runtime
                                 │ player images and facts
                        Complete-effect review
                                 │
                 Query / sample / patch → rerun and review
                                 │
                    Candidate, status and experiment records
```

| Layer | Main implementation | Responsibility |
| --- | --- | --- |
| Entries and service | [vite.config.ts](vite.config.ts), [BehaviorPanel.ts](src/ui/BehaviorPanel.ts), [run-agent.ts](scripts/run-agent.ts) | Requests, server configuration, progress and cancellation; web and CLI share the Agent |
| Orchestration | [agent.ts](server/agent/agent.ts), [design.ts](server/agent/design.ts), [session.ts](server/agent/session.ts) | Stages, model calls, context, tools, revisions and usage |
| Construction contracts | [schema.ts](server/agent/schema.ts), [contracts.ts](server/agent/contracts.ts), [compose.ts](server/agent/compose.ts) | Tool parameters, business rules and model/effect assembly |
| Runtime and rendering | [Runtime.ts](src/runtime/Runtime.ts), [VisualEffects.ts](src/world/VisualEffects.ts), [Playground.ts](src/world/Playground.ts) | Fixed-step updates, Quarks, Three.js, Rapier and cleanup |
| Evidence and acceptance | [verify.ts](server/agent/verify.ts), [AgentProbe.ts](src/runtime/AgentProbe.ts), [acceptance.ts](server/agent/acceptance.ts) | Temporary-browser execution, sampling, screenshots and evidence eligibility |

Design defines semantics, form relationships, lifecycle and observations, then assigns particle and modelling responsibilities. Construction queries the installed library instead of treating design-time API guesses as facts. Effect code owns timing, movement and interactions. Independent geometry/material factories are useful for stable forms; they have no `world`, scene or animation authority. They can be built alongside effect code and are consumed as Quarks Mesh particles. The host assembles function bodies unchanged. Passing an isolated model preview does not validate its scale, motion or interactions inside the final spell. See [architecture](docs/architecture.md).

## Why the Agent tools are separated

Tools distinguish fact lookup, experimentation, data analysis, candidate changes and conclusions. Stage prefixes define access: for example, construction and review both have `read`, while review can read formal player evidence. Full arguments and entries are in [Agent tools](docs/agent-tools.md).

| Category | Purpose |
| --- | --- |
| `read` | Read project knowledge, installed declarations/source, images, evidence and revisions. Known symbols can be located in a batch without guessing paths. Reading existing facts does not rerun a program. |
| `experiment` | Run a draft, formal candidate or isolated probe under specified scenes and simulation times, or repeat saved conditions. Source and condition identities distinguish diagnosis from acceptance. |
| `skill_diagnose` | Produce full/background/per-system controls and inspect actual materials and pixels for colour separation. An ordinary extra screenshot cannot isolate blending contributions. |
| `analyze_*` | Deterministically query archived evidence and return calculations with provenance. No execution or automatic visual acceptance. |
| `draft` / `revise` / `finish` | Save first source, apply local hash-bound line patches, and deliver source with a sampling plan. |
| `pass` / `insufficient` | Request acceptance or finish with explicit unresolved obstacles. Host evidence checks still determine eligibility. |
| `repair_submission` | Correct unexecuted malformed tool arguments without regenerating already-correct source. |

| Analysis | Available facts and limits |
| --- | --- |
| `analyze_geometry` | Mesh buffers, bounds, vertices and triangles. Counts do not establish correct form; billboard/trail geometry is not a Mesh measurement. |
| `analyze_motion` | Sampled aggregate system bounds/positions and scene movement. Bounds are not individual trajectories and may stay constant during rotation. |
| `analyze_render` | Effective rendering settings, foreground bounds and colour statistics. Pixel bounds are not individual particle sizes; numbers do not replace image inspection. |
| `analyze_interaction` | Hits, initial/final states and object motion. Missing events cannot establish interaction success. |
| `analyze_values` | JSON Pointer values and numeric summaries of saved data, without inventing uncollected facts. |
| `analyze_fields` | Existing fields, paths and types for planning a subsequent query. |

If an orb hits a wall without moving an object, the Agent can inspect events and object state, query the real `impact` contract and use a probe to separate collision, impulse and body constraints. After modifying the formal source, the full effect must run again to check that the visible burst and physical response coincide. Probe success does not replace acceptance.

Independent reads and experiments may run in batches; source changes and final submissions run alone. Bodies are reused by source and hash; identical source and sampling reuse results unless explicit replay is requested to investigate randomness.

## Execution and acceptance

The only program format is native v4 with required `version:4`, `name`, `source`, and optional `config`. `source` is a JavaScript **function body**, not a module. The host injects `Q`, `THREE`, `RAPIER`, `world`, `config`, `own` and `shared`. It synchronously returns a Quarks system or an object tree containing particle emitters. See the complete [handwritten example](src/runtime/visualExample.ts) and [runtime contract](docs/visual-effects.md).

- **Time:** the host advances physics and effects at 60 Hz. Source creates no separate RAF/timer loop and does not step physics itself. Pause, step and sampling share simulation time.
- **Interactions:** `world` supplies objects, segment rays, swept spheres and overlap queries. Queries return contact facts; `world.impact` explicitly records hits, damage and impulses. Native Rapier objects are also available.
- **Resources:** `own` registers disposable resources and `shared` reference-counts shared resources. Ending, stopping or failing cleans up generated systems, batches and physical objects. Source owns finite emission and ending rules.
- **Replay:** reconstruct from saved `source/config` and the current cast input without a model call. Workbench replay restores verification state; the game retains position, velocity, health and world time. Only one spell runs at a time.

The workbench, game, construction previews and formal sampling share `player-view-v3`. Source can define composition with `world.camera.frame`; the actual camera is recorded. Close-ups, hidden objects and isolated systems are diagnostic views, not substitutes for normal player images.

Each evidence batch binds source hash, scene conditions, sampling times and view. Review combines the request, current source, real images and runtime facts. Source changes require reruns. Deterministic checks establish evidence eligibility and measurable constraints; the model evaluates semantics and appearance.

| Status | Meaning |
| --- | --- |
| `verified` | Current candidate passed under observed conditions; no guarantee for every scene or random replay |
| `needs-review` | Evidence is insufficient or construction stopped before acceptance; the candidate may still run |
| `failed` | Current candidate has an observed deterministic failure |

Evidence is neither a complete simulation recording nor a snapshot of every closure and body state. See [recording and evidence](docs/recording.md).

## CLI experiments and records

After configuring the environment and key, create ignored `.local/request.json`:

```json
{
  "prompt": "Launch a cyan orb toward the cast target. On its first collision, burst and push the object. If it misses, disappear after three seconds.",
  "playerView": { "entry": "game" }
}
```

```sh
npm run experiment:agent -- .local/request.json
```

The command starts its verification environment; the web server need not be running. It prints a directory under `.local/experiments/` containing `manifest.json` (request, configuration, Git/source identity), `result.json` (candidate and Agent result), `summary.json` (outcome, elapsed time, per-stage usage and unknown-usage counts), plus call journals, revisions, reports and PNGs.

Append `--resume <original-experiment-directory>` to resume a complete-effect review. A continuation is not a fresh experiment; interpret both sets of records together. To verify the normal web entry, start `npm run dev`, then run:

```sh
npm run verify:agent -- "--prompt=Describe the ability to verify"
```

DeepSeek requests its verified server-side maximum of **393216 tokens per response**, independently of reasoning effort. The client imposes no total-token budget, generation/verification deadline, source-length quota or retry/repair cap. Users can cancel. Upstream truncation is recorded accurately, incomplete submissions are not executed, and accepted work is preserved. Usage comes from the server; missing values stay unknown.

## Development and documentation

```sh
npm test
npm run build
npm run check:repository
npm run test:browser
```

Browser checks use repository-managed Playwright, headless Chromium under `.local/browsers`, temporary contexts and reports under `.local/`. They do not use personal profiles or logged-in sessions. On Linux with missing system libraries, run `node scripts/browser-tests.mjs install --with-deps chromium --only-shell`. [GitHub Actions](.github/workflows/ci.yml) runs checks on pushes and PRs without model keys or paid generation.

These checks cover protocols, runtime execution, evidence, repairs, cancellation and cleanup. Mocks and handwritten fixtures do not establish real-model success rates or visual quality. Newly generated raw experiments and reports stay in local ignored `.local/` and are not published with the source.

The Git repository includes `tests/`, `browser-tests/`, necessary handwritten fixtures, verification scripts and `.github/workflows/` so contributors and CI can reproduce checks from a checkout. Test reports, browser binaries and temporary directories, and experiment outputs belong in ignored `.local/`. Do not commit `node_modules/`, `dist/`, `coverage/` or private `.env*` files. Keep the blank `.env.example` as the configuration template.

Public history starts with the current implementation and excludes pre-publication development commits, old experiments and test reports. Version control retains only the source, configuration, documentation, showcase assets and tests needed to reproduce the current implementation.

| Directory | Contents |
| --- | --- |
| `server/agent/`, `server/` | Agent orchestration, tools, evidence, revisions, model configuration and records |
| `src/runtime/`, `src/world/`, `src/rendering/` | Program execution, scene, physics and rendering |
| `src/ui/`, `src/game/`, `src/i18n/` | Workbench, game and language support |
| `scripts/`, `tests/`, `browser-tests/` | CLI entries, checks, document rendering and regressions |
| `docs/` | HTML layout template and bilingual topic Markdown |

Topic documents cover [architecture](docs/architecture.md), [Agent tools](docs/agent-tools.md), [runtime interfaces](docs/visual-effects.md), [effect authoring](docs/effect-authoring.md) and [recording](docs/recording.md). Each file contains Chinese and English; do not create language-specific copies. README is the authoritative overview and `docs/index.html` is the layout template. Refresh `/docs/` after editing Markdown. `npm run build` emits static documentation and linked source text; inspect it with `npm run preview` or open `dist/docs/index.html` directly. The HTML reader supports language switching and remains readable with JavaScript disabled. See [AGENTS.md](AGENTS.md) for repository workflow.

## License

This project uses the [BSD Zero Clause License (0BSD)](LICENSE); that file contains the standard English license text. It permits use, copying, modification and redistribution for any purpose, including commercial use and closed-source redistribution, without requiring preservation of copyright or license notices. The software is provided as is, without warranty. Third-party dependencies retain their own licenses; this license does not replace their terms. See the [Open Source Initiative](https://opensource.org/license/0bsd) and [GitHub Choose a License](https://choosealicense.com/licenses/0bsd/) for the license classification and explanation.

## Current limits

- Visual reviews may disagree and complex requests may need many revisions. There is no stable quality, success-rate, time or cost guarantee.
- Native JavaScript runs without a security sandbox. Nonterminating loops can block the page. The local model service is not intended for public hosting.
- Software-rendered headless checks do not establish real-GPU frame rates. Particles, geometry and transparent coverage still cost runtime work.
- Program v4 and recording v3 are separate schemas. Removed M1 entity/action/collection/binding interfaces are unsupported.
