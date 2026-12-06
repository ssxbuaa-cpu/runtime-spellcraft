<!-- lang:zh-CN -->
# 招式运行接口：宿主与模型部件

[English](#spell-runtime-host-and-model-components) · 中文

本页说明效果代码可调用的自建接口；Quarks、Three.js 与 Rapier 的原生签名和执行语义由 Agent 按需查当前安装包的类型声明、源码和随包说明。3D 建模仅需下方模型部件交付约定，不需要完整粒子运行手册。招式采用 three.quarks/quarks.core 0.17.1、Three.js 0.187.0 和 Rapier 0.21.0，不提供旧实体、动作、集合或绑定接口。

<!-- agent-reference:start -->
## 唯一程序格式

```json
{"version":4,"name":"效果名称","config":{"rate":120},"source":"return new Q.ParticleSystem({ /* 原生参数 */ });"}
```

上面只展示封装格式；完整手写测试例子统一在 [原生测试样例](../src/runtime/visualExample.ts)，不注入模型提示。必填 version/name/source，可选 config；其他字段被拒绝。旧 v4 的 segments/actions/collections/bindings 也被拒绝。只保留一个当前实现，不自动迁移历史响应。

source 是普通 JavaScript 函数体，在每次运行创建时同步执行一次。注入 Q、THREE、shared(key,factory)、own(resource)、config、world、RAPIER；config 为 JSON 深拷贝。source 返回独立 Q.ParticleSystem，或包含 ParticleEmitter 的 THREE.Object3D/QuarksPrefab 树；Promise、空树和已有 parent 的根被拒绝。可以用函数、类、循环、数组、闭包定义行为与状态；不存在隐含的 refs、state、rng、solveRoot 等宿主名字。需要的算法直接写成函数。

招式可通过 `world.camera.frame({center:{x,y,z},radius,direction?:{x,y,z}})` 决定真实玩家构图。球心、球半径由主体和交互范围决定；方向由球心指向相机，省略使用入口斜视方向。宿主按实际视场角和宽高比计算容纳该范围且留 15% 边距的距离；源码在构造期设置，在共享 `Behavior.frameUpdate` 中更新即可跟踪和变焦，坐标为世界空间。接口复制参数，`world.camera.reset()` 或结束/停止/失败清理后回到入口视图。实时 UI 与所有玩家采样走同一实现；`observation.camera` 仍只控制额外诊断图，不能覆盖招式镜头。制作期非隔离采样也返回同刻真实玩家图，以便修改前看到最终播放尺度。此契约使用 `player-view-v3`，旧协议图像不作为新协议证据。

| 参数/函数 | 类型、返回和约定 |
|---|---|
| Q | three.quarks 的公开运行时导出；直接使用，无需 import |
| THREE | Three.js 命名空间；不含单独分发的 addons |
| RAPIER | 已初始化的 Rapier 模块；现有物理世界通过 world.physics 获取 |
| config | 当前运行独立的 JSON 配置；宿主不覆盖 origin/direction 等模型自定义参数。当前 Agent 拼装结果使用空对象，代码阶段只交付 source/observation |
| world | 下方世界服务对象；完整效果代码可用，模型工厂不可用 |
| own(resource): resource | 登记并原样返回有 dispose() 的资源；无此方法则抛错。构造中间几何、材质、纹理时立即登记，不能传普通状态对象 |
| shared(key, factory): resource | key 必须为非空字符串；无缓存时调用 factory 创建并登记资源，有缓存则返回已有资源并登记引用；引用归零后释放并移出缓存。相同 key 不能代表不同配置，消费者不能原地修改共享资源 |

Group/Object3D/Prefab 只用于组织系统；粒子可以采用 billboard、mesh、trail 等原生模式。返回树中的普通 Mesh/Line/Points/Light/Camera 被拒绝，几何与材质用于粒子系统。THREE 为完整 Three.js 命名空间，可以直接使用 Shape/ExtrudeGeometry、LatheGeometry、TubeGeometry、自定义 BufferGeometry 等建模工具；通过 renderMode:Q.RenderMode.Mesh 与 instancingGeometry 将完整三维造型作为单个实体渲染。由 AI 按语义与造型需要判断表现方式，一般优先考虑粒子；粒子无法合理表达物体时必须使用三维建模，可以混合表现。所有系统必须在 source 首次同步执行并返回之前创建并加入返回树；宿主在返回后只遍历注册一次。运行中 root.add(newSystem.emitter) 不会注册新系统。阶段效果先创建系统，在触发时启动粒子发射；动态发射粒子不等于动态创建或注册系统。

<!-- agent-reference:end -->

## 全面规律合并

模型必须在所有表现和接口调用中提取共同结构：运动、外观、初始化、发射、条件、阶段、寿命、事件、系统构造与资源。相同结构只定义一次，差异由参数、初始化公式或数据表提供；数量变化不增加规则定义份数。只共享部分时仅提取公共部分。共享定义和不可变资源，各系统与粒子的可变状态独立。

[原生契约](../server/prompt.ts) 维护宿主约束摘要；Agent 各阶段附加各自输入/输出契约。代码制作、模型制作与评审按需读取本页 agent-reference 标记内的宿主章节，由 [references.ts](../server/agent/references.ts) 每次生成读取一次；原生 API 通过 [dependencies.ts](../server/agent/dependencies.ts) 直接查询本地包。制作与评审预载必要基础声明，其余事实通过查询获得；原文按来源去重，没有结果长度截断。建模制作与模型评审仅保留 [模型工厂契约](../server/agent/compose.ts)，消费者的粒子接入说明只用于分流和效果代码侧。完整效果示例 [MERGED_SOURCE_EXAMPLE](../src/runtime/visualExample.ts) 仍仅作手写回归样例，不注入模型。集成器原样包装模型函数体；修复由评审输出精确行级补丁，原始响应保持不可覆盖。

<!-- agent-reference:start -->
## 时间、方程和生命周期

宿主只有 60Hz 固定时钟；每渲染帧最多追赶5步，RAF 不承担效果逻辑。先推进 Rapier（若启用试验场），再推进 Prefab、更新矩阵和原生 BatchedRenderer。生成代码不创建 renderer、RAF、定时器，不自行 step 世界或 update 系统。Behavior 的触发条件和原生积分顺序直接查安装包 ParticleSystem、Behavior 的声明与源码。通过 Rapier 施加的力/冲量由后续物理步处理。

手动位置计算必须与原生积分、坐标空间及其他行为协作，具体调用和执行顺序查当前包。方程、ODE 积分、隐式数值求解可以自行用 JS 实现，不需要专用运动接口。

有限效果安排停发与回收；子系统可非循环，也可循环发射后由控制逻辑结束，不统一指定 looping/autoDestroy。duration 是发射周期，不是总寿命；只爆发需 emissionOverTime=0。子系统也应安排停发与销毁。所有原生系统销毁且 Prefab 停止后整树结束；autoDestroy:false 的空系统保持可恢复，宿主不会猜测它是否应该结束。

暂停冻结固定步，单步推进一次；结束/停止/失败移除整树、粒子、批次、资源和生成的原生物理对象，保留宿主物体的状态与命中证据。每次施放都从原始 source/config 与本次施法输入重建，不调用模型。实验台重放及隔离验证恢复布局、生命与受力位移；连续游戏使用 Runtime.start 的 preserveWorld 选项，下一次施放保留已经发生的位移、速度和生命变化。continuousWorld 开启时，没有活跃招式也继续推进宿主物理；只有明确重开/重置才恢复世界。world.time 是世界模拟时间，不能假设每次施放为零；本次相对时钟应保存施放初始值并做差。当前宿主同一时刻只运行一份招式。工厂及同步更新抛错会终止并清理当前整份程序，错误显示在界面。未提供逐粒子容错、脚本超时或沙箱，非终止循环仍可能卡住页面。

## 场景交互

world 的可执行接口参考统一在 [scene.ts](../src/world/scene.ts) 的 WORLD_REFERENCE，与模型收到的约定一致。objects/get 提供场景快照，sweepSphere/raycast/overlapSphere 提供过滤查询，impact 显式报告命中及可选伤害/冲量，events/stats 提供观察。world.physics 是原生 Rapier 世界，RAPIER 为原生模块；contacts 返回上一物理步接触事件。没有新的物理实体 DSL。

以下 V 为 `{x:number,y:number,z:number}`，不是数组；坐标以米为单位、+Y 向上，时间为模拟秒。查询向量必须有限，半径必须为正有限数。

```ts
type Cast = {casterId:string; targetId?:string; point?:V};
type ObjectSnapshot = {
  id:string; name:string; kind:string; position:V; forward:V;
  bounds:{min:V;max:V}; size:[number,number,number];
  dynamic:boolean; collidable:boolean; health?:number;
};
type Filter = {ids?:string[]; kinds?:string[]; exclude?:string[]};
type Hit = {
  objectId:string; colliderHandle:number; fraction:number;
  point:V; normal:V; center:V;
};
type Impact = {
  sequence:number; time:number; objectId:string;
  point:V; normal:V; tag:string; damage:number;
};
```

| 接口 | 返回与副作用 |
|---|---|
| world.cast: Cast | 本次运行的施法输入副本；targetId 与 point 最多一个，也可以都没有。只有主体与可选指向，没有关卡目标、任务对象、保护名单或目的地。修改副本不会改变宿主输入 |
| world.objects(): ObjectSnapshot[] | 人物和宿主场景对象的当前快照；不等于物理世界中所有生成的刚体列表 |
| world.get(id): ObjectSnapshot \| null | 按身份查询；不存在返回 null。保存快照是锁定位置，重新查询才会跟随 |
| world.sweepSphere(from, to, radius, filter?): Hit \| null | 球心沿 from→to 扫掠当前碰撞场景，返回首次命中；只查询，不自动阻挡、反弹或伤害 |
| world.raycast(from, to, filter?): Hit \| null | 检查有限线段，不是无限射线；命中时 center 与 point 相同 |
| world.overlapSphere(center, radius, filter?): string[] | 返回相交对象 ID，去重并排序；没有命中时为空数组 |
| world.impact(hit, {tag?,damage?,impulse?}?): Impact | 显式记录命中；tag 默认“命中”，damage 默认 0 且必须非负有限，impulse 为有限向量。宿主 kind=target 的对象扣血，冲量作用于命中刚体；不自动去重。失效的 colliderHandle/objectId 组合抛错 |
| world.time: number | 宿主模拟时钟，连续世界中跨次施放累积；本次相对时间可保存起始值后做差，不能用真实墙钟代替效果时间 |
| world.events(): Impact[] | 最近 128 条显式 impact 记录副本；不会自动记录每次查询 |
| world.stats(): {hits,queries,bodies,colliders} | 命中累计、查询累计与当前刚体/碰撞体数量；查询增加 queries，impact 增加 hits |
| world.physics: RAPIER.World | 现有物理世界，可创建招式自己的刚体/碰撞体；不自行 step/free，不删除宿主设施。宿主结束时回收生成对象 |
| world.contacts(): {a,b,started,time}[] | 上一物理步的接触事件副本，a/b 为 collider handle；相应碰撞体需启用 ActiveEvents.COLLISION_EVENTS |

Filter 各条件取交集：ids/kinds 限制包含项，exclude 排除；省略 Filter 查询所有符合碰撞条件的对象。生成的原生碰撞体使用 `collider:<handle>` 身份与 generated 类别。Hit.fraction 为 0..1 的路径比例，point 是障碍表面接触点，normal 是外法线，center 是接触时球心；响应时不要混用 point 与 center。查询与命中不要求已设置施法目标。

实验台、游戏与独立验证通过同一个 world.cast 提供施法上下文 `{casterId,targetId?,point?}`。主体身份及可选指向不等于发射点、生成区域或命中点；空间规则由招式需求决定，具体位置由代码运行时查询和计算。指向可为对象、世界空间点或缺省；宿主不提供关卡目的地、任务对象或保护对象，也不替招式选择受力对象、自动施力或屏蔽伤害。实验台可提交初始布局与施法输入供隔离验证，不进入设计或制作提示；游戏工坊不提交当前游戏 cast/layout，候选在独立通用试验场检查，只复用 game 入口的相机与渲染配置。layout 是初始布景，不是含姿态与速度的实时世界存档。上下文不改写原始 v4 source/config，不覆盖 origin/direction 等模型参数。相同招式在不同环境中可以命中、被阻挡、落空或造成不同物理后果；验收检查这些响应是否符合用户给出的能力规则，不要求每个场景都通关。验证后由玩家把候选带回游戏，用当次真实施法输入运行。

world.objects/get 包含木偶及环境的当前 position、forward、bounds、size、collidable 等空间事实。position 是对象根节点，不保证几何中心；bounds 是世界轴对齐包围盒。木偶虽无碰撞体，仍可查询作为空间参照；碰撞查询仅检查真实碰撞体。对象的位置和指向只是数据，程序按设计自行计算生成区域、朝向与运动。

空间方案由一次性设计描述决定：作用对象、一个或多个空间参照、相对位置/范围、朝向、锁定或跟随、缺失输入时的行为。设计保留用户明确的空间语义；分流阶段确定模型与非建模代码的接口和状态归属；制作阶段用原生代码和实时场景查询实现。目标上方、主体周围、指定空间区域等没有宿主模板或固定锚点。锁定位置应由程序保存查询快照，跟随对象应重新查询；目标缺失不应悄悄改为主体附近。

WORLD_REFERENCE 不包含默认测试布景。语义角色不自动绑定同名场景 ID；通过 world.cast 或程序设计的运行时选择规则解析。若响应以接触为条件，触发必须读取实际查询/接触结果；条件未成立时不执行该响应，生命周期结束不等于满足接触条件。运行时对象状态改变是否影响定位与查询，取决于需求约定的锁定或跟随语义。用户明确要求的定时、定点行为仍遵守其触发条件。

所有查询使用世界坐标；局部粒子需自行变换。查询本身不改变运动。命中返回接触点、法线、球心、比例、对象ID和碰撞体handle；起始穿入时法线可能不稳定。报告不是自动去重的伤害系统，穿透/持续伤害由程序维护命中集合或时间间隔。目标生命为试验观测值，归零不会自动删除对象。事件面板仅显示最近6条，world.events 保留最近128条，stats保留总数。

只需粒子反射时可以直接使用原生 ApplyCollision resolver；需要半径、扫掠、对象过滤才使用世界服务。需要动力学时创建原生刚体，再由原生 Quarks Behavior 同步外观，避免两个积分器争用位置。程序可不查询、过滤环境、使用传感器、关闭重力或切换刚体类型，不能自行重复推进宿主时钟。

仅当需求赋予对象实体接触或阻挡语义时，运动计算才需落实相应接触约束；查询粒度取决于共享运动还是独立运动，查询形状和路径取决于实际尺寸与轨迹。若对象须位于接触面外侧，初始位置需结合接触法线、几何范围及生成分布确定，不能只保证中心点在外侧。重力只改变运动，不自动提供接触响应。手动与原生积分共同存在时，每个运动分量应有明确的更新归属，避免重复推进。接触检测、视觉响应与交互结算是不同职责，是否上报事件、施加作用及去重均由需求决定；无接触约束的表现不因此增加碰撞或伤害逻辑。

独立原生能力测试/基准可不配置 Playground，此时 world/RAPIER 未注入实际实例；工作台和真实模型验证始终配置完整场景。

## 资源和渲染

全场景一个 BatchedRenderer。批次按原生材质、纹理、几何、模式及其他渲染条件分组；合批不融合粒子计算。shared 按 key 共享不可变资源，差异配置必须体现在 key 中。返回树的系统资源自动纳入所有权；自定义 uniforms、Shape 采样几何等中间资源用 own 注册。可能抛错的构造过程应在分配时立即 own。未注册的外部资源与异步回调仍由作者负责。

引用计数归零后释放资源，空批次回收，销毁回调抛错仍继续清理其余资源。Three 0.187 PBR shader 适配、softParticles 深度预通道保持。Quarks JSON 不保存 JS 闭包；原始 source/config 是重新构造依据。

实验台、模型预览与独立取证统一采用线性 HalfFloat HDR 场景合成，亮部辉光后由 OutputPass 一次完成 ACES 色调映射与显示色彩转换。光层先按自身混合方式叠加，再映射到屏幕；曝光、灯光和后处理由宿主管理，生成程序不能控制它们。使用 softParticles 时，场景深度来自隐藏效果的预通道。

## 模型部件交付接口

这是独立建模需要遵守的交付约定，不要求建模工厂实现粒子系统、运动或碰撞。定义与校验以 [compose.ts](../server/agent/compose.ts) 为准。

模型 source 接收 `Q, THREE, shared, own`，返回 `{create}`；消费者调用 `assets[id].create()`，无参数，每次返回 `{parts:[{name,geometry,material,color}]}`。`assets` 由集成器提供给效果代码，不是完整 v4 的额外宿主参数。

| 字段 | 约定 |
|---|---|
| name | 必须与约定的部件名一致且唯一 |
| geometry | 非空 BufferGeometry，含有限 position/normal；几何已烘焙到统一模型局部坐标，不返回 Mesh/Group |
| material | 单个 THREE.Material；共享材质不能由消费者原地修改 |
| color | 粒子 RGBA 数组，RGB 为非负有限数，alpha 在 0..1；材质 color/opacity 不能代替粒子颜色 |
| 尺寸/原点 | 米、右手坐标、+Y 上、+Z 前；遵守 task.contract.size/origin，尺寸容差 2% 或 1 毫米 |

代码制作方为部件创建 `Q.ParticleSystem`，设置 `renderMode:Q.RenderMode.Mesh`、`instancingGeometry:part.geometry`、`material:part.material`、`startColor:new Q.ConstantColor(new Q.Vector4(...part.color))`，并将 `system.emitter` 放入返回树。这样用模型几何替换粒子的默认平面外形；一个粒子可以承载完整模型部件。多部件由效果代码保持一致的变换。粒子的运动、Quaternion 朝向、尺寸、颜色、碰撞与收尾都由效果代码管理。

模型工厂没有 begin/update/stop，也不访问 world。创建的几何、材质、纹理通过 own/shared 登记，释放由宿主负责。

<!-- agent-reference:end -->

## 验证

原生测试保留全部21个 Behavior、9种 Shape、6种模式及生成器、子系统、Prefab、资源生命周期覆盖。新 Runtime 测试验证旧接口拒绝、暂停/单步/重跑/清理、构造及更新错误、同一份规则在不同数量下的逐粒子轨迹、颜色、尺寸、透明度、发射、事件与寿命。

浏览器验证使用仓库 Playwright、`.local/browsers` 内的无头 Chromium 和临时上下文；渲染回归和工作台均使用相同运行实现。验证命令见 [README](../README.md)，证据与记录边界见 [记录说明](recording.md)。手写测试夹具和接口 stub 不代表模型生成成果。

<!-- lang:en -->
# Spell runtime: host and model components

English · [中文](#招式运行接口宿主与模型部件)

This page documents project-owned interfaces. Query the installed package declarations, source and bundled documentation for native Quarks, Three.js and Rapier signatures and execution semantics. Independent modelling needs the model-component contract below, not the whole particle-runtime manual. Current dependencies are three.quarks/quarks.core 0.17.1, Three.js 0.187.0 and Rapier 0.21.0. Removed entity/action/collection/binding interfaces are unavailable.

## The only program format

```json
{"version":4,"name":"Effect name","config":{"rate":120},"source":"return new Q.ParticleSystem({ /* native parameters */ });"}
```

This demonstrates packaging only. The complete handwritten [native example](../src/runtime/visualExample.ts) is not injected into model prompts. `version/name/source` are required; `config` is optional. Other fields, including former v4 `segments/actions/collections/bindings`, are rejected. There is one current implementation and no automatic migration of historical responses.

`source` is an ordinary JavaScript function body executed synchronously once at each run's construction. Injected parameters are `Q`, `THREE`, `shared(key,factory)`, `own(resource)`, `config`, `world`, `RAPIER`; config is deep-copied JSON. Return an independent `Q.ParticleSystem` or a `THREE.Object3D/QuarksPrefab` tree containing ParticleEmitters. Promises, empty trees and roots with existing parents are rejected. Functions, classes, loops, arrays and closures are permitted; there are no implicit `refs/state/rng/solveRoot` host names. Implement needed algorithms as functions.

`world.camera.frame({center:{x,y,z},radius,direction?:{x,y,z}})` controls the actual player composition in world space. Choose centre/radius from the main form and interaction range; direction points from centre toward camera and defaults to the entry's oblique direction. The host uses actual FOV/aspect ratio and a 15% margin. Set it during construction and update from shared `Behavior.frameUpdate` for tracking or zoom. Parameters are copied. `world.camera.reset()` and end/stop/failure cleanup restore the entry view. Live UI and all player samples share this implementation. `observation.camera` controls additional diagnostic images only; it cannot override the spell camera. Nonisolated construction sampling also supplies actual player images at the same time. The contract is `player-view-v3`; old-view images do not qualify as new-view evidence.

| Parameter/function | Contract |
| --- | --- |
| `Q` | Public runtime exports of three.quarks; use directly without imports |
| `THREE` | Three.js namespace without separately distributed addons |
| `RAPIER` | Initialized Rapier module; existing world at `world.physics` |
| `config` | Independent JSON configuration per run. The host does not override author parameters such as origin/direction. Current Agent assembly uses `{}`; code construction delivers source/observation. |
| `world` | Services below, available to effect code but not model factories |
| `own(resource)` | Registers and returns a resource with `dispose()`; otherwise throws. Register intermediate geometry/materials/textures at allocation, not ordinary state objects. |
| `shared(key,factory)` | Nonempty string key. Creates/registers on cache miss, otherwise retains a reference. Zero references dispose and evict the resource. Different configurations require different keys; consumers must not mutate shared resources. |

Group/Object3D/Prefab organize systems. Native billboard, mesh, trail and other particle modes are available. Ordinary Mesh/Line/Points/Light/Camera nodes in the returned tree are rejected; geometry/materials belong to particle systems. Use the full Three.js modelling namespace, including Shape/ExtrudeGeometry, LatheGeometry, TubeGeometry and custom BufferGeometry. `renderMode:Q.RenderMode.Mesh` with `instancingGeometry` can render a complete 3D form as one particle. Choose representation from semantics: generally consider particles first, but use modelling when particles cannot reasonably express an object; combinations are allowed.

Create every system and add it to the tree before the first synchronous return. The host traverses/registers once. Adding another emitter during execution does not register a new system. Precreate staged systems and start their emissions on triggers. Dynamic particle emission is different from dynamic system creation.

## Shared rules

Extract common structure across motion, appearance, initialization, emission, conditions, phases, lifetimes, events, system construction and resources. Define each common rule once; parameters, formulas and data tables express differences. Increasing quantity must not duplicate rules. Share definitions and immutable resources while retaining independent mutable state per system/particle.

[Native contracts](../server/prompt.ts) summarize host constraints, with stage-specific input/output contracts added by the Agent. [references.ts](../server/agent/references.ts) reads host sections marked `agent-reference` once per generation; [dependencies.ts](../server/agent/dependencies.ts) queries local packages. Foundations are preloaded and other facts queried as needed, deduplicated by source without result truncation. Modelling/review retain the [model factory contract](../server/agent/compose.ts); particle-consumption instructions belong to effect construction. The handwritten `MERGED_SOURCE_EXAMPLE` is regression material, not prompt input. Assembly wraps original bodies; review repairs use precise line patches and raw responses remain immutable.

## Time, equations and lifecycle

The host has one 60 Hz fixed clock, catching up at most five steps per render frame. RAF does not own effect logic. It advances Rapier, then Prefab, matrices and the native BatchedRenderer. Generated code creates no renderer, RAF or timers and does not step the world or update systems itself. Consult installed ParticleSystem/Behavior source for trigger and integration ordering. Rapier forces/impulses take effect on subsequent physics steps.

Manual position calculations must cooperate with native integration, coordinate spaces and other behaviours. Equations, ODE integration and implicit solvers can be ordinary JavaScript; no special motion API is needed.

Finite effects must stop emission and dispose. Subsystems may be nonlooping or loop until control logic ends them; there is no universal looping/autoDestroy prescription. `duration` is an emission cycle, not total lifetime; burst-only effects need `emissionOverTime=0`. Arrange subsystem cleanup too. The tree ends when all native systems are destroyed and Prefab stops. Empty `autoDestroy:false` systems remain resumable; the host does not guess their ending intent.

Pause freezes fixed steps; Step advances once. End/stop/failure removes the effect tree, particles, batches, resources and generated native physics objects, preserving host object state and hit evidence. Each cast reconstructs original source/config with current cast input without a model call. Workbench replay and isolated verification restore layout, health and force-induced displacement. Continuous gameplay uses `Runtime.start` with preserveWorld: subsequent casts retain position, velocity and health. With `continuousWorld`, host physics continues even without an active spell; explicit restart/reset restores it. `world.time` accumulates across casts; save the starting value and subtract for spell-relative time. Only one spell is active at once. Factory/update exceptions terminate and clean up the whole program. There is no per-particle fault tolerance, script timeout or sandbox; nonterminating loops can block the page.

## Scene interactions

The executable reference is `WORLD_REFERENCE` in [scene.ts](../src/world/scene.ts), matching the model contract. Objects/get return snapshots; sweepSphere/raycast/overlapSphere query with filters; impact explicitly reports hits and optional damage/impulse; events/stats expose observations. `world.physics` is native Rapier, and contacts returns prior-step events. There is no new physical-entity DSL.

Here `V={x:number,y:number,z:number}`, not an array. Coordinates use metres, +Y up; time is simulation seconds. Vectors must be finite and radii positive and finite.

```ts
type Cast = {casterId:string; targetId?:string; point?:V};
type ObjectSnapshot = {
  id:string; name:string; kind:string; position:V; forward:V;
  bounds:{min:V;max:V}; size:[number,number,number];
  dynamic:boolean; collidable:boolean; health?:number;
};
type Filter = {ids?:string[]; kinds?:string[]; exclude?:string[]};
type Hit = {objectId:string; colliderHandle:number; fraction:number; point:V; normal:V; center:V};
type Impact = {sequence:number; time:number; objectId:string; point:V; normal:V; tag:string; damage:number};
```

| Interface | Return value and effects |
| --- | --- |
| `world.cast:Cast` | Copy of this cast's input, with at most one targetId/point; both may be absent. No level goals, task objects, protected list or destination. Editing the copy does not change host input. |
| `world.objects():ObjectSnapshot[]` | Current caster and host-object snapshots, not all generated rigid bodies |
| `world.get(id):ObjectSnapshot \| null` | Identity lookup; absent returns null. Saving a snapshot locks position; querying again follows it. |
| `world.sweepSphere(from,to,radius,filter?):Hit \| null` | Sweep centre from→to through the current scene; first hit only. No automatic blockage, bounce or damage. |
| `world.raycast(from,to,filter?):Hit \| null` | Finite segment, not an infinite ray. On hit, centre equals contact point. |
| `world.overlapSphere(center,radius,filter?):string[]` | Sorted, deduplicated intersecting IDs, or an empty array |
| `world.impact(hit,{tag?,damage?,impulse?}?):Impact` | Explicit hit report. Tag defaults to `命中`, damage to 0 and must be finite/nonnegative; impulse is finite. Host targets lose health; impulse affects the hit body. No automatic deduplication. Stale colliderHandle/objectId pairs throw. |
| `world.time:number` | Accumulated simulation clock; subtract cast start for relative time. Do not use wall-clock time for effects. |
| `world.events():Impact[]` | Copies of the latest 128 explicit impacts, not every query |
| `world.stats():{hits,queries,bodies,colliders}` | Cumulative hits/queries and current body/collider counts |
| `world.physics:RAPIER.World` | Existing world for spell-owned bodies/colliders. Do not step/free it or remove host fixtures. Host cleanup removes generated objects. |
| `world.contacts():{a,b,started,time}[]` | Prior-step events; a/b are collider handles. Enable `ActiveEvents.COLLISION_EVENTS` on the colliders. |

Filters intersect: ids/kinds include, exclude removes. An omitted filter queries all eligible colliders. Generated colliders use identity `collider:<handle>` and kind `generated`. `fraction` is path fraction 0..1, `point` is obstacle-surface contact, `normal` is outward and `center` is the swept sphere centre at impact; do not confuse point and centre. Queries/impacts do not require a cast target. Starting penetrations can have unstable normals.

The workbench, game and independent verification share `world.cast`. Caster identity and targeting do not prescribe emission point, region or hit point; source derives those from runtime queries and request semantics. The host neither supplies puzzle destinations/protected objects nor chooses force recipients, applies forces automatically or shields damage. Workbench layout/cast settings are verification inputs only. The game studio sends no current cast/layout; it checks candidates in a general arena with the game entry's camera/render settings. Layout is initial scenery, not a live archive of orientations and velocities. Context never rewrites v4 source/config or overrides custom origin/direction. A spell may hit, miss or be blocked in different scenes; acceptance checks the ability rules, not universal puzzle success. Players then cast the candidate in the actual game world.

Snapshots include position, forward, bounds, size and collidable. Position is the object root, not necessarily its geometric centre; bounds are world AABBs. The caster has no collider but can serve as a queried spatial reference. Collision queries examine real colliders only. Design determines affected objects, references, relative positions/ranges, orientation, locking/following and missing-input behaviour. Construction owns the actual code and queries. There are no fixed templates for “above the target” or “around the caster”. Lock by saving snapshots and follow by requerying. A missing target must not silently relocate an effect to the caster.

`WORLD_REFERENCE` excludes the default test layout. Semantic roles do not automatically bind matching scene IDs; resolve through cast input or runtime selection rules. Contact-triggered responses require real query/contact results and must not execute before contact. Lifecycle ending is not a contact trigger. Object changes affect targeting according to locking/following semantics; explicit timed or positioned actions retain their own conditions.

All queries use world coordinates; transform local particles yourself. Queries do not change motion. Penetrating or continuous damage needs source-owned hit sets or intervals. Health reaching zero does not delete targets. The panel shows six recent events; events retains 128 and stats retains totals.

Native ApplyCollision resolvers suffice for simple particle reflection; use world services for radii, sweeps and filtering. For dynamics, create native bodies and synchronize visuals in Quarks Behavior without two integrators fighting over position. A spell may skip queries, filter walls, use sensors, disable gravity or change body type, but cannot advance the host clock again.

Enforce contact constraints when the request requires physical contact or blockage. Query granularity follows shared versus independent motion; shapes/paths follow actual geometry and trajectory. An object required outside a contact surface needs its geometry and emission distribution outside, not just its centre. Gravity does not imply collision response. Assign each motion component one update owner. Detection, visual response and mechanical settlement are separate; do not add damage/collision to purely visual semantics. Isolated native benchmarks may omit Playground and actual world/RAPIER instances; the workbench and model verification use the complete scene.

## Resources and rendering

One BatchedRenderer serves the scene. Native materials, textures, geometry, mode and other settings determine batching; batching does not merge particle computation. Shared immutable resources require configuration-specific keys. Returned system resources are owned automatically; register intermediate/custom-uniform resources with `own` immediately when allocated. Authors remain responsible for unregistered external resources and asynchronous callbacks.

Zero references dispose resources; empty batches are removed. Throwing disposal callbacks do not prevent other cleanup. Three 0.187 PBR shader adaptation and the softParticles depth prepass remain supported. Quarks JSON cannot save JavaScript closures; original source/config reconstructs them.

Workbench, model previews and independent evidence use linear HalfFloat HDR composition, bloom, then one OutputPass for ACES tone mapping and display conversion. Layers blend before mapping. The host owns exposure, lights and postprocessing; generated programs cannot alter them. Soft particles use scene depth from a prepass with effects hidden.

## Model-component delivery

Independent factories implement geometry/material assets, not particle systems, motion or collision. [compose.ts](../server/agent/compose.ts) defines and validates this contract.

Model source receives `Q,THREE,shared,own` and returns `{create}`. `assets[id].create()` takes no arguments and returns `{parts:[{name,geometry,material,color}]}` each time. Assembly supplies assets to effect code; it is not another v4 host parameter.

| Field | Contract |
| --- | --- |
| name | Unique and equal to the agreed part name |
| geometry | Nonempty BufferGeometry with finite position/normal, baked into common model-local coordinates; no Mesh/Group return |
| material | One THREE.Material; consumers cannot mutate shared material |
| color | Particle RGBA array, finite nonnegative RGB and alpha 0..1. Material colour/opacity do not replace particle colour. |
| Size/origin | Metres, right-handed, +Y up, +Z forward. Follow task.contract.size/origin within 2% or 1 mm. |

Effect code creates a Q.ParticleSystem per part with `renderMode:Q.RenderMode.Mesh`, `instancingGeometry:part.geometry`, `material:part.material`, `startColor:new Q.ConstantColor(new Q.Vector4(...part.color))`, and places `system.emitter` in the returned tree. A particle can carry a complete model part. Effect code maintains shared transforms across parts and owns particle movement, Quaternion orientation, size, colour, collision and ending. Factories have no begin/update/stop or world access. Register geometry, materials and textures through own/shared; the host releases them.

## Verification

Native regressions cover all 21 Behaviors, nine Shapes, six modes, generators, subsystems, Prefab and resource lifetimes. Runtime checks cover obsolete-interface rejection, pause/step/replay/cleanup, construction/update errors and quantity-independent rules for trajectories, colour, size, opacity, emission, events and lifetime.

Browser verification uses repository Playwright, headless Chromium under `.local/browsers` and temporary contexts with the same runtime as the workbench. See [README](../README.md) and [recording](recording.md). Handwritten fixtures and interface stubs are not model-generation results.
