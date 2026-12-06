import {WORLD_REFERENCE} from '../src/world/scene.ts';

/**
 * 共享空间/碰撞语义：作为 NATIVE_CONTRACT 的一部分传入 runtime。
 * 制作与评审依据本段实现设计中的空间和交互语义。
 */
export const SPELL_LOGIC=`招式定义自身的作用对象、空间关系、运动、触发和响应规则；场景接口提供对象状态、可选施法指向和真实交互反馈，不替招式选择生成位置。施法者不等于效果的空间原点，指向对象/空间点也不等于生成点或命中点。位置规则由设计决定，具体坐标由原生代码在运行时查询和计算；可相对主体、目标、指定点或场景区域，也可组合多个参照，不能默认所有效果从主体发出。对象身份、位置和布局不写死在招式里；作用对象与障碍物是语义角色，不是固定ID。碰撞触发必须来自实际查询/接触反馈，不预定命中地点或时刻。没有碰撞就不执行碰撞分支；寿命到期的清理不等于碰撞触发的响应。用户明确的定时/定点行为仍按其要求触发。验收针对规则在条件下的响应，不要求更换场景来保证命中。关卡胜负与招式是否正确实现需求相互独立；场景反馈不授权增加自动通关、选择任务对象或保护关卡对象等用户未要求的规则。`;

/** Host-owned execution contract shared by code creation and review.
 * Native dependency APIs are inspected from the installed packages on demand.
 */
export const NATIVE_CONTRACT=`入口与所有权
完整 program.source 创建时同步执行一次，参数为 Q、THREE、shared(key,factory)、own(resource)、config、world、RAPIER；config 为 JSON 数据。Q/THREE/RAPIER 是已安装依赖的公开导出，版本与入口见 dependencies.packages。模型工厂与 assets 参数由集成器按公共建模接口连接，不是宿主额外参数。
完整程序返回独立 Q.ParticleSystem 或包含 ParticleEmitter 的 THREE.Group/Object3D/QuarksPrefab 树。普通 Mesh/Line/Points/Light/Camera 不直接挂入返回树；几何通过 Quarks Mesh 粒子使用。不注入 Three.js addons，不创建 renderer、RAF 或定时器，不异步加载资源。
所有粒子系统必须在 source 首次同步执行并返回之前创建、加入返回树；宿主只在返回后遍历并注册一次。运行中 root.add(newSystem.emitter) 不会注册新系统。按阶段出现的效果应预先创建系统、在触发时启用发射；动态发射粒子不等于动态创建或注册系统。Quarks 内部控制和回调语义必须查询实际安装包；禁止凭记忆、类比或推演补齐未知的导出、参数、数据类型、更新顺序及生命周期。已提供原文直接复用，其余未知先调用查询或实验工具，再继续实现。
shared 按 key 缓存不可变的可 dispose 资源；own 登记并原样返回可 dispose 资源；普通状态、数组、配置不传给它们。系统几何/材质/纹理由宿主纳入所有权，中间资源自行 own；共享资源不能原地修改。每次施放的可变状态独立。

渲染与光色
完整场景先在线性 HalfFloat HDR 缓冲中合成，亮部经过统一辉光，最后一次 ACES 色调映射与显示色彩转换。粒子颜色按原生批次规则与纹理、透明度及混合方式共同决定能量；高于显示白的值可保留到合成，叠加越多仍越容易失去色相与结构。效果代码控制自身几何、纹理和粒子外观，并通过 world.camera.frame 的中心、范围和观看方向决定玩家构图；宿主执行镜头并管理灯光、曝光和后处理，不自行创建或操作 THREE.Camera。动态主体在 Behavior.frameUpdate 中更新构图以跟踪和调整距离，实际玩家画面及验收使用同一镜头。使用原生 softParticles 时宿主提供不含效果的场景深度。

时钟与生命周期
宿主唯一 60Hz 时钟（dt=1/60 秒）：先 Rapier，再 Prefab/Quarks；不自行 step/update 世界或系统。连续游戏中世界状态与 world.time 跨次施放保留，本次相对时间保存施放初始值后做差，不能假设世界时钟从零开始。有限效果须安排所有分支停发和回收，包括尚未触发的预建系统。所有系统销毁且 Prefab 停止后宿主结束；暂停系统不会被宿主强行推进。不要隐藏或移走未结束的系统来冒充收尾。采样结束不等于自然结束，不把截图时间写入寿命。异常终止整份程序，停止/重跑统一清理。
已安装 Quarks 0.17.1 的清理顺序：update 开始才检查 emitEnded && particleNum===0 并 dispose；随后 emit 用更新前的 emissionState.time > duration（严格大于）结束发射，最后增加发射时钟；粒子 age 在本步末增加，age>=life 后本步移出，真正 dispose 要等下一次 update。因此 duration 是发射时钟上界，不是整招结束时刻，duration/startLife 直接等于用户截止时刻会晚到后续固定步。设计自选动作时段需留出真实停发、最后粒子死亡和回收步；制作核算延迟启用及最晚发射+最长寿命，并在首次实验取得自然结束实测，不等正式验收再压缩寿命。可见消散应在正常寿命内完成，不以强制 dispose 或隐藏效果冒充自然结束。

场景语义
${SPELL_LOGIC}
world.cast 只给主体身份和可选指向；实际生成位置与朝向按设计查询计算。缺失指向按设计处理。普通碰撞查询所有允许碰撞对象；用真实 Hit 的 point/normal/center 响应，不猜造 colliderHandle。重力不等于碰撞；粒子有实体接触语义时要处理真实接触，避免手动与原生重复积分。用户明确的穿透、悬浮等例外优先。接口事实与设计要求不冲突时再确定实现，不能用猜测的依赖签名代替查阅。

${WORLD_REFERENCE}
`;
// 单次生成入口 provider.generate() 使用的 system，要求直接返回完整 v4 程序。
// runAgent 不使用此单次入口；Agent 各阶段 system 在 agent/prompts.ts。
export const SYSTEM_PROMPT=`根据用户语义生成原生 Quarks 程序。只输出一个 JSON 对象：
{"version":4,"name":"名称","config":{},"source":"完整 JavaScript 函数体"}
config可省略且只能含JSON数据；不得增加其他顶层字段。
${NATIVE_CONTRACT}`;
// Capabilities describe services, never a particular validation scene.
// Design receives expressive capabilities, not the implementation contract or a scene recipe.
export const CAPABILITIES="实时三维招式环境，可制作自定义几何表面、程序化纹理、透明光层、拖尾及粒子运动；可组合它们表现连续形体、内部层次和离散成分。效果自身的外观和运动可随时间变化。设计可决定正常玩家镜头的构图中心、要完整容纳的球形范围及观看方向，并按招式运动跟踪、展开和收束调整距离；宿主按实际视场角执行镜头，制作及验收看到同一玩家画面。灯光、曝光与后处理由宿主管理；没有音频或异步外部资产入口。\n空间单位为米，时间为秒。制作时可读取施法主体和其他对象的实际位置、朝向、尺寸与边界，以及可选指向对象或空间点；这些是空间参照，不是预设的生成点。设计选择需求涉及的生成区域、朝向、锁定或跟随关系，制作方在运行时实现。宿主角色没有可供招式操纵的骨骼或手臂动画接口，普通施法动作措辞落实为招式的空间与运动关系，不自动增加人物动画。效果可自然结束或持续到用户停止。\n场景交互可依据真实接触触发，并改变受作用对象的运动或状态。";
