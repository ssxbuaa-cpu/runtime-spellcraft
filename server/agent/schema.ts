/** Business contracts drive ordinary tool descriptions and exact local validation. */
export interface Schema {type?:'object'|'array'|'string'|'number'|'integer'|'boolean';description?:string;properties?:Record<string,Schema>;required?:string[];additionalProperties?:boolean;items?:Schema;enum?:unknown[];anyOf?:Schema[];pattern?:string;minimum?:number;exclusiveMinimum?:number;minItems?:number;maxItems?:number;uniqueItems?:boolean;dependentRequired?:Record<string,string[]>}
export const textSchema:Schema={type:'string',pattern:'\\S'};
const sourceBody:Schema={...textSchema,description:'原生 JavaScript 函数体字符串。宿主已注入 Q/THREE/shared/own 等参数：直接写 const 等语句和顶层 return；不要包成 (Q,THREE,...)=>{...} 或 function(...) {...}，也不导出函数。完整程序返回 ParticleSystem 或包含 emitter 的树；独立模型按 runtime 返回 {create}。'};
const number:Schema={type:'number'};
export const array=(items:Schema):Schema=>({type:'array',items});
export const choice=(...values:string[]):Schema=>({type:'string',enum:values});
export function objectSchema(properties:Record<string,Schema>):Schema{return {type:'object',properties,required:Object.keys(properties),additionalProperties:false};}
function optional(required:Record<string,Schema>,fields:Record<string,Schema>):Schema{
  return {type:'object',properties:{...required,...fields},required:Object.keys(required),additionalProperties:false};
}
const nonempty=(items:Schema):Schema=>({...array(items),minItems:1});
const index:Schema={type:'integer',minimum:0};
const indices:Schema={...array(index),uniqueItems:true};
const pointer:Schema={type:'string',pattern:'^(?:/(?:[^~]|~[01])*)*$',description:'JSON Pointer：空字符串表示根；/ 分隔字段，~1 表示字段内的 /，~0 表示 ~。证据查询支持 * 通配符；优先复用返回的 access/available/pointer。'};
const vector:Schema={...array(number),minItems:3,maxItems:3,description:'恰好三个有限数 [x,y,z]，世界轴顺序；长度单位为米。'};
const cast:Schema={type:'object',description:'施法主体与可选指向；targetId 和 point 互斥。',anyOf:[
  optional({casterId:textSchema},{targetId:textSchema}),
  objectSchema({casterId:textSchema,point:objectSchema({x:number,y:number,z:number})}),
]};
const camera:Schema={type:'object',description:'position 与 target 不能相同；都是 relativeTo 中心的世界轴偏移。world 中心为原点，effect 为效果可见范围中心，caster/target 为对象 bounds 中心。省略 projection 使用透视；正交须同时填写 projection 和正数 span（画面高度，米）。',anyOf:[objectSchema({position:vector,target:vector,relativeTo:choice('world','effect','caster','target')}),objectSchema({position:vector,target:vector,relativeTo:choice('world','effect','caster','target'),projection:choice('orthographic'),span:{type:'number',exclusiveMinimum:0}})]};
const sampleTime:Schema={type:'number',minimum:0,description:'从本次施放开始的秒数；同批会按实际模拟时间采样。'};
const samples=nonempty(objectSchema({time:sampleTime,camera,reason:textSchema}));
const diagnostic:Schema={type:'object',anyOf:[
  optional({systems:{...indices,description:'仅显示当前运行证据中的稳定 system.index；[] 隐藏所有招式系统。'}},{hideObjects:{...array(textSchema),uniqueItems:true,description:'隐藏 initial 中这些物体 id 的模型；不改变碰撞体或模拟。'}}),
  objectSchema({hideObjects:{...array(textSchema),uniqueItems:true,description:'隐藏 initial 中这些物体 id 的模型；不改变碰撞体或模拟。'}}),
]};
const diagnosticSamples=nonempty(optional({time:sampleTime,camera,reason:textSchema},{diagnostic:{...diagnostic,description:'可选同一时刻渲染隔离，用于定位叠加或遮挡。仅生成明确标记的诊断图，不生成玩家验收图；拍摄后立即恢复。'}}));
const sampling=optional({samples},{reason:textSchema,replay:{type:'boolean',description:'仅为检查随机性或间歇问题明确请求同条件重新运行时设 true；默认复用本版已完成的相同采样。每次实际重放有独立运行身份。'}});
const makerObservation:Schema={...sampling,description:'可选的正式交付。pending 为空且准备进入完整评审时提交；静态检查通过即运行评审，无需 finish。需要先做制作期实验时省略，即使 pending=[] 也只保存草稿。reason 说明本批目的，每个 sample.reason 说明对应帧的目标。'};
const scenario=optional({reason:textSchema},{placements:array(objectSchema({objectId:textSchema,position:vector})),moves:array(objectSchema({objectId:textSchema,position:vector,time:{...sampleTime,description:'实际移动时刻；必须位于 0 到 observation.samples 最大 time 之间。'}})),cast});
const revisionObservation={...optional({samples:diagnosticSamples},{reason:textSchema,scenario,replay:sampling.properties!.replay!}),description:'修订后先按这些时刻和相机拍普通基线；附带 diagnostic 仅保留为未执行意图。依据新版本实际系统索引重新 experiment 后才隔离，旧编号不能认定新系统身份。'};
export const observationSchema={...optional({samples:diagnosticSamples},{reason:textSchema,scenario,replay:sampling.properties!.replay!}),description:'对象 {samples:[{time,camera,reason,diagnostic?}],reason?,scenario?,replay?}；observation 本身不是数组，数组位于 observation.samples。'};
const experimentProgram:Schema={type:'object',anyOf:[
  optional({draftHash:{type:'string',description:'直接引用当前 code.hash，执行已保存源码；不用重传 source。引用仅对当前版本有效。'}},{version:{type:'integer',enum:[4],description:'可选原生格式标记；草稿引用只接受 v4，不附 source/config。'}}),
  optional({version:{type:'integer',enum:[4]},name:textSchema,source:{...sourceBody,description:sourceBody.description+' 仅当必须独立隔离时另写探针，不重写已有草稿，不依赖尚未交付的 assets。可在 system.emitter.userData.probe 写有限 JSON 测量值。'}},{config:{type:'object',additionalProperties:true,description:'可选有限 JSON 对象；与正式 v4 config 相同。'}}),
]};
const experimentRequest=optional({purpose:{...textSchema,description:'说明当前未知、可区分原因的实际观测及结果将改变的代码。保留正式关键算法/数据规模，覆盖触发和不触发或边界分支；模拟输入不能证明真实接触。'},observation:{...observationSchema,description:'仅含 samples、reason、scenario、replay；program 与 observation 同层，不能放进 observation。'}},{program:{...experimentProgram,description:'experiment.program 与 experiment.observation 同层（技能使用 skill.program）。省略即执行当前已保存源码。可显式填 {draftHash:code.hash}；仅隔离问题才传独立 v4 源码。'}});
// The skill creates its own render controls. Declare the actual input contract,
// so invalid per-sample isolation is caught with a precise JSON pointer.
const colorExperiment:Schema={...experimentRequest,properties:{...experimentRequest.properties,observation:{...observationSchema,properties:{...observationSchema.properties,samples}}}};
const engineeringActions:Schema[]=[
  {...objectSchema({verdict:choice('experiment'),summary:textSchema,experiment:{type:'object',anyOf:[experimentRequest,
    objectSchema({repeat:{...nonempty(textSchema),uniqueItems:true,description:'engineering.catalog 中 repeatable=true 的结果 id；沿原场景、时刻、相机和技能选择执行当前 code.hash。多个独立条件一次列齐，不同时填写 purpose/observation/program。'}}),
  ]}}),description:'唯一运行与截图入口。新条件用 {summary,experiment:{purpose,observation,program?}}；复用工程条件用 {summary,experiment:{repeat:[id]}}。省略 program 或填 {draftHash:code.hash} 执行当前源码：制作期为工程诊断，评审期进入 batches 并拍宿主玩家图，可用于当前版本验收。独立 v4 program 仅用于隔离，结果进入 engineering，不能用于成品验收。相同采样默认复用，明确检查随机性才 replay:true；不改源码。'},
  {...objectSchema({verdict:choice('skill'),summary:textSchema,skill:{type:'object',anyOf:[
    {...optional({id:choice('color-separation'),operation:choice('diagnose'),purpose:colorExperiment.properties!.purpose!,observation:colorExperiment.properties!.observation!},{program:colorExperiment.properties!.program!,systems:{...indices,description:'当前程序实际 system.index；省略或 [] 获取完整/背景及系统清单，填写索引时自动添加逐系统对照。samples 不带 diagnostic；replay 位于 skill.observation 内。'}}),description:'实际运行颜色分离：返回完整画面、隐藏招式背景、所选系统隔离 PNG，以及实际材质/像素数据。统计不替代模型看图。'},
  ]}}),description:'颜色分离诊断：同次模拟自动生成完整/背景/逐系统对照并分析混合贡献。参数为 {summary,skill:{id:"color-separation",operation:"diagnose",purpose,observation,program?,systems?}}。方法查询用 read 工具顶层 references:["skill:color-separation"]，不重复运行。'},
];
const analysisTarget={criterion:{...textSchema,description:'针对哪项修订目标诊断，填写 changes.criterion 的 ID；与 question 一起提交。'},question:{...textSchema,description:'该目标的哪一个未决机制问题由这些数据区分；不把无关实验当作诊断。'}};
const analysisDescriptions:Record<string,string>={
  geometry:'查询实际 Mesh 几何缓冲的顶点、三角形、范围等 geometryFacts。返回 samples、missing、notApplicable；公告板/轨迹不适用 Mesh 测量，不能由名称或顶点数量判断形状。',
  motion:'查询采样时刻的系统聚合位置、范围及场景物体运动，计算相邻采样中心/边界差值。返回 samples、deltas、sceneMotion；不是逐粒子轨迹，也不能仅由范围不变判定没有旋转。',
  render:'查询已经截图的实际渲染设置、前景像素范围和颜色统计。返回 samples 与 pixelScope；systems 选择已存在的隔离组合，不是元数据过滤。像素范围不是单颗粒尺寸。',
  interaction:'查询运行事件、初始/最终物体及场景运动，返回 events、eventCount、initial、finalObjects、sceneMotion 等。空事件表示未观察到事件，不表示碰撞或作用测试通过。',
  values:'按 JSON Pointer 读取已有报告的实际值；支持 * 批量取值，返回 values 中的原始 pointer/value，以及数值的 count/min/max/mean。pointer 与 pointers 二选一，不能填写 systems。',
  fields:'列出报告指定位置的已有字段及其路径/类型，帮助下一次精确取值。省略 pointer 查询根，空字符串也表示根；返回 fields[].available，不能填写 systems。',
};
const analysisEvidence={...nonempty({...textSchema,description:'实际 evidence id 字符串，例如 "program-r1-b1"；从 batches[].id 或 engineering.catalog[].id 原样复制，不传整张卡片、对象、数组或 access。'}),description:'一个或多个已归档证据的 id 字符串；此字段不接收证据正文对象。'};
const analysisRequest:Schema={type:'object',anyOf:[
  ...['geometry','motion'].map(operation=>optional({operation:choice(operation),evidence:nonempty(textSchema)},{...analysisTarget,systems:{...indices,description:'可选实际 system.index，用于筛选已有系统数据。省略查询全部系统。'}})),
  optional({operation:choice('render'),evidence:nonempty(textSchema)},{...analysisTarget,systems:{...indices,description:'此字段不是选系统元数据，而是选择已经拍摄的隔离组合。默认省略读取原截图；只有 access.renderScopes 列出完全相同的 systems 数组才可填。系统存在不等于已拍隔离图；单系统程序也不例外。'}}),
  optional({operation:choice('interaction'),evidence:nonempty(textSchema)},analysisTarget),
  optional({operation:choice('values'),evidence:nonempty(textSchema),pointer},analysisTarget),
  optional({operation:choice('values'),evidence:nonempty(textSchema),pointers:nonempty(pointer)},analysisTarget),
  optional({operation:choice('fields'),evidence:nonempty(textSchema)},{...analysisTarget,pointer}),
  optional({operation:choice('fields'),evidence:nonempty(textSchema),pointers:nonempty(pointer)},analysisTarget),
].map(branch=>({...branch,properties:{...branch.properties,evidence:analysisEvidence},description:analysisDescriptions[String(branch.properties!.operation!.enum![0])],dependentRequired:{criterion:['question'],question:['criterion']}}))};
const analysisAction={...optional({verdict:choice('analyze'),summary:textSchema,analysis:analysisRequest},{}),description:'读取已保存的真实运行数据，不重新运行，不看图也不生成美术或因果判断。每次调用只有一个 analysis 对象；不同分析用不同原生工具，可同次并列。evidence 用已返回的实际 id；路径按 access，渲染范围按 access.renderScopes。返回 result.results（status、数据和来源 pointer），以及不适用/缺测原因；不把 unavailable 当成功测量。需要图片时调用截图或图片读取工具。criterion/question 仅在需要关联修订目标时成对填写。'};
const packageName={...textSchema,description:'dependencies.packages 中的精确 name；查询的是本仓库实际安装版本，不访问网络。'};
const packagePath:Schema={type:'string',description:'包内相对路径，用 / 分隔。files/search 可省略或用空字符串查询全包；read 必须是返回目录中的具体文件。'};
const packageQuery:Schema={type:'object',anyOf:[
  objectSchema({package:packageName,action:choice('symbols'),symbols:{...nonempty(textSchema),description:'一次列齐所需类、函数或类型的确切名称。宿主自动定位当前安装包的声明/实现并返回完整原文及哈希；不用猜文件路径或逐轮 search/read。'}}),
  optional({package:packageName,action:choice('files')},{path:packagePath,query:{type:'string',description:'可选文件名片段过滤，忽略大小写；返回 files，不读取正文。'}}),
  optional({package:packageName,action:choice('search'),query:{...textSchema,description:'区分大小写的字面文本，不是正则表达式。返回 matches 的 path、从 1 开始的 line 和原文 text。'}},{path:packagePath}),
  optional({package:packageName,action:choice('read'),path:{...packagePath,pattern:'\\S'}},{query:{type:'string',enum:[''],description:'无需填写；read 不搜索。'},startLine:{type:'integer',minimum:1,description:'包含此行，从 1 开始；省略从首行读。'},endLine:{type:'integer',minimum:1,description:'包含此行，不能小于 startLine；省略读到末尾。返回正文、实际范围、总行数和文件哈希。'}}),
]};
const sourceRead:Schema={type:'boolean',description:'true 请求当前已接受源码全文及哈希；不修改源码。'};
const engineeringRead={...array(textSchema),description:'engineering.catalog 中的结果 id；原样读取历史实验/技能的完整数值和对应诊断图。不会重跑，不是当前版本验收。'};
const engineeringDetails={...array(objectSchema({id:textSchema,pointer})),description:'按 access 提供的 JSON Pointer 读取解码报告原件；空字符串读取根，支持 *。返回 engineering.details 的 id/pointer/value，不重跑也不自动附图。要图使用 engineering 读取该结果。'};
const referenceAction={...optional({verdict:choice('read'),summary:textSchema},{references:array(textSchema),packages:array(packageQuery),source:sourceRead,engineering:engineeringRead,engineeringDetails}),description:'查询阻塞当前实现的接口定义、安装依赖源码、专业章节、当前草稿或工程明细。未知 API 先查事实，已有正文直接使用；不必先推演完整程序。'};
const read={...optional({}, {references:{...array(textSchema),description:'references.catalog/provided 中的章节 id，返回原文及哈希。'},packages:array(packageQuery),
  evidence:{...array(optional({batch:textSchema},{frame:{...index,description:'frames 数组从 0 开始的下标；图片文件 frame-1.png 对应 frame:0。'},system:{...index,description:'系统的稳定 system.index，不是 systems 数组位置。'}})),description:'读取已有运行数据。仅 batch 返回概况；加 frame 返回整帧；加 system 返回该系统；仅 system 返回各时刻摘要。结果不附图。'},
  images:{...array(textSchema),description:'images 目录里的批次 id 或精确帧 id。读取已存 PNG，并作为真实图片附件交给模型；不重拍，不以图片路径文字代替像素。'},
  revisions:{...array({type:'integer',minimum:1}),description:'已有候选版本号；返回源码/补丁及原因。不是程序格式版本。'},engineering:engineeringRead,engineeringDetails}),description:'至少选择一个非空查询列表。结果分别进入 details、dependencies、engineering，所选 PNG 作为真实图片附件；不存在的 id 返回明确错误，不能把错误当成数据。'};
const patches=nonempty(objectSchema({oldText:{...textSchema,description:'当前源码中唯一精确原文，包含原有空格和换行；先读源码，不猜。'},newText:{type:'string',description:'替换文本；空字符串表示删除。'}}));
const change=objectSchema({criterion:textSchema,cause:textSchema,expected:textSchema,preserve:array(textSchema)});
const outcomes={...array(objectSchema({
  version:{type:'integer',minimum:1,description:'原样使用 revisionLedger.pending 中该项的 version（源码修订号，不是程序格式版本）。'},
  change:{...index,description:'原样使用该 pending 项的 change（从 0 开始的修改项编号）。'},
  status:{...choice('improved','unchanged','regressed','unresolved'),description:'该项预期已实现、未改善、退化或尚无法判断；不是整个成品的通过结论。'},
  evidence:{...nonempty(textSchema),description:'只填 revisionLedger.currentEvidence 的 id：必须属于当前 code.hash。历史图可在 reason 中比较，不能把历史 id 放入此列表。'},
  reason:{...textSchema,description:'结合实际证据解释 expected 是否实现、原 preserve 项是否保持；保护项的核对写在这段文字中，不另加 preserve 字段。'},
})),description:'逐项核对 revisionLedger.pending。每项仅有 version、change、status、evidence、reason 五个字段；这是结果回报，不是 changes 修改计划，不复制 cause/expected/preserve。没有 pending 时省略。上次未改善且继续同目标改码时必须先 analyze 或诊断，不重复猜参数。'};
const common={summary:textSchema,baseHash:textSchema};
const decision=objectSchema({id:textSchema,owner:{type:'string',description:'共享定义用 shared；效果组件用 code；独立模型填写与 implementation.models[].id 完全相同的模型 id。'},choice:{type:'string',description:'制作可直接落实的艺术关系与确定初值。shared 定义行为及物理反馈、空间参照、共同关键状态与驱动；组件引用它们，确定形态构成、尺度与适用数量/分布、状态间的形变/覆盖/光色/作用变化及结束。用控制点、截面、端点状态与过渡说明；覆盖注明边界哪一侧保留。不要另写着色遮罩、采样或法线算法，不列备选或 API。'},basis:{type:'string',description:'选择的用户需求或已读专业依据，说明选择怎样服务当前目标；数值初值标明为设计取值，不重述 choice，不把设计初值变为用户硬要求。'},adjustable:{type:'string',description:'允许按实际结果调节的参数，以及必须保持的用户要求和设计关系。'}});
const modelTask=objectSchema({id:{type:'string',pattern:'^(?!(?:constructor|prototype|__proto__)$)[a-z][a-zA-Z0-9_]*$',description:'唯一模型 id：以小写英文字母开头，后续仅英文字母、数字或下划线，不允许连字符；不能使用 constructor、prototype、__proto__；对应 decisions[].owner 必须与此 id 一致。'},prompt:textSchema,contract:objectSchema({parts:{...nonempty(textSchema),uniqueItems:true,description:'create().parts 必须逐一提供的唯一部件名，至少一项。'},size:{...vector,items:{type:'number',exclusiveMinimum:0},description:'模型整体 XYZ 包围盒的正数尺寸（米），不是半径、半尺寸或缩放比例；实际模型必须符合声明。'},origin:textSchema})});
export const schemas:Record<string,Schema>={
  design:{type:'object',anyOf:[
    {...objectSchema({name:textSchema,description:textSchema,lifecycle:choice('finite','continuous'),acceptance:nonempty(objectSchema({id:textSchema,target:textSchema,failure:textSchema,verification:textSchema})),implementation:objectSchema({reason:textSchema,models:array(modelTask),decisions:nonempty(decision)})}),description:'交付完整设计。验收 id 唯一且不能用 requirements/quality/contracts/lifecycle；decisions.owner 为 shared、code 或模型 id，必须覆盖 code 和每个模型。返回验证后的设计，交给制作；单独提交。'},
    {description:'按 references.catalog 的章节 id 查询设计知识；返回正文和哈希。仅有新确定选择时附 decisions，同 id 更新。不查代码依赖，不交付源码。',...optional({verdict:choice('read'),summary:textSchema,references:{...array(textSchema),description:'本任务目录中的专业知识章节。设计不查询宿主接口、依赖源码或实现章节。'}},{decisions:{...array(decision),description:'仅在已有新的确定选择时提交，同 id 替换；未确定或无变化直接省略。不得为了查询提前猜造方案。最终设计交付仍须包含完整 decisions。'}})},
  ]},
  model:{type:'object',anyOf:[{...optional({source:sourceBody},{summary:{...textSchema,description:'可选的本次交付说明，仅记入日志，不改变模型工厂或运行行为。'}}),description:'交付独立模型工厂源码，入口及部件约定见 task/runtime；执行静态检查，随后组装模型预览，不交付完整招式。'},{...optional({verdict:choice('read'),summary:textSchema},{references:array(textSchema),packages:array(packageQuery)}),description:'读取 references.catalog 中的章节或 dependencies.packages 中的已安装文件；至少一个非空查询。返回章节原文及哈希、依赖查询结果；不读取完整招式实验。'}]},
  code:{type:'object',anyOf:[
    analysisAction,
    ...engineeringActions,
    {...optional({verdict:choice('draft'),summary:textSchema,source:sourceBody,pending:array(textSchema)},{observation:makerObservation}),description:'保存首次实质源码，pending 仅列尚未实现职责。pending=[] 时仍可省略 observation，先 experiment 当前草稿；附 observation 则直接交付完整运行评审。'},
    {...optional({verdict:choice('revise'),summary:textSchema,baseHash:textSchema,patches,pending:array(textSchema)},{observation:makerObservation}),description:'按 code.hash 精确修改已保存草稿；返回更新后的 code/source/hash、静态检查和 pending。单独提交；pending 非空时不提交 observation。'},
    referenceAction,
    {...objectSchema({verdict:choice('finish'),summary:textSchema,baseHash:textSchema,observation:sampling}),description:'交付当前已完成草稿与首次采样计划。baseHash 原样使用 code.hash；静态检查通过才进入真实运行，返回交付状态。单独提交，不另传 source。'},
  ]},
  review:{type:'object',anyOf:[
    analysisAction,
    ...engineeringActions,
    {...optional({verdict:choice('pass'),baseHash:textSchema},{outcomes,summary:textSchema}),description:'交付当前 code.hash 的已验证候选；单独提交。必须核对 revisionLedger.pending，当前玩家图和适用运行事实必须已支持原始需求。源码修改后宿主重新运行并提供新图，新增证据由当前评审直接检查；不能用 pass 请求代替取证。'},
    {description:'如实结束当前候选，说明具体未解决障碍。保留源码及已知失败，返回证据不足状态；单独提交，不宣称成功。',...objectSchema({verdict:choice('insufficient'),baseHash:textSchema,summary:{type:'string',description:'仅当现有查询、补拍、实验或可靠源码修复无法解决证据缺口时结束，说明具体障碍。若已有可执行下一步应先执行；采样不足本身不是停止理由。保留候选与已知失败，不宣称通过。'}})},
    {...optional({...common,verdict:choice('revise'),patches,changes:nonempty(change)},{observation:revisionObservation,outcomes}),description:'修改当前 code.hash 的源码；单独提交。changes 写原因、预期和保护项；outcomes 覆盖 revisionLedger.pending，诊断前提见 diagnosticRequirements。返回新源码版本与重跑后的截图/事实，修改意图不是改善证据。'},
    {...objectSchema({verdict:choice('read'),summary:textSchema,read}),description:'读取已有章节、安装依赖源码、运行数据、截图、修改记录或工程实验。原生参数直接填写 summary 和 references/packages/evidence/images/revisions/engineering/engineeringDetails 等查询列表，和制作阶段同层，不加 read 包装；至少一个非空查询列表。不会运行程序或修改源码。'},
  ]},
};
export function stageSchema(stage:string,input?:unknown):Schema|undefined{
  if(stage.startsWith('lookup-'))return {...objectSchema({verdict:choice('read'),summary:textSchema,references:array(textSchema),...(stage==='lookup-design'?{}:{packages:array(packageQuery)})}),description:'阶段开始前的一次批量资料查询。只有 read 权限，不交付设计或源码；依据目录和已提供正文一次取齐缺失事实。确无缺失时列表可为空。'};
  const schema=stage==='design'?schemas.design:stage==='build-code'?schemas.code:stage.startsWith('build-model-')?schemas.model:stage==='review'||stage.startsWith('review-model-')?schemas.review:undefined;
  if(!schema||!(stage==='review'||stage.startsWith('review-model-')))return schema;
  if(!input&&!stage.startsWith('review-model-'))return schema;
  const data=(input as {input?:{design?:{acceptance:{id:string}[]}}}|undefined)?.input;
  const criteria=stage.startsWith('review-model-')?['requirements','quality','contracts']:['requirements','quality','contracts','lifecycle',...(data?.design?.acceptance??[]).map(a=>a.id)];
  const result=structuredClone(schema);
  // Current IDs live once in revisionLedger.currentEvidence. RevisionLedger
  // validates their source hashes before applying an outcome. Embedding these
  // changing values in tools destroys the provider cache even for read-only turns.
  const revise=result.anyOf!.find(s=>s.properties?.verdict?.enum?.[0]==='revise')!;
  revise.properties!.changes!.items!.properties!.criterion={type:'string',enum:criteria,description:'选择本次验收项 ID，不填写目标描述。'};
  if(stage.startsWith('review-model-')){
    result.anyOf=result.anyOf!.filter(variant=>variant.properties?.verdict?.enum?.[0]!=='skill');
    for(const variant of result.anyOf){
      if(variant.properties?.observation)variant.properties.observation=sampling;
      if(variant.properties?.read?.properties){delete variant.properties.read.properties.engineering;delete variant.properties.read.properties.engineeringDetails;}
      const action=variant.properties?.verdict?.enum?.[0];
      if(action==='pass')variant.description='提交独立模型当前 code.hash 的通过请求。根据真实模型预览检查部件、尺寸和外观，单独提交；不替代完整招式验收。';
      if(action==='experiment'){
        variant.properties!.experiment=objectSchema({purpose:textSchema,observation:sampling});
        variant.description='运行当前独立模型并拍摄指定时刻和相机的预览 PNG，返回运行事实和真实图片附件；experiment 只填写 purpose/observation，不接受替代程序、场景操作或系统隔离。';
      }
      if(action==='revise')variant.description='精确修改当前独立模型 code.hash 的源码，changes 关联 requirements/quality/contracts。返回修订后的模型源码，随后重跑模型预览；单独提交。';
    }
  }
  return result;
}
/** Send the same contract we enforce. Flattening nested unions advertises
 * impossible combinations and erases branch-specific required fields. */
export function toolSchema(schema:Schema):Schema{
  return structuredClone(schema);
}
export interface SchemaDiagnostic {path:string;pointer:string;code:'required'|'unexpected'|'type'|'enum'|'constraint'|'ambiguous';message:string;expected?:unknown}
export class SchemaError extends Error {
  constructor(readonly diagnostics:SchemaDiagnostic[]){super(diagnostics.map(d=>`${d.path}: ${d.message}`).join('\n'));}
}
/** Report independent field failures together; do not descend into a wrong type. */
export function schemaDiagnostics(value:unknown,schema:Schema,path='$',pointer=''):SchemaDiagnostic[]{
  const fail=(code:SchemaDiagnostic['code'],message:string,expected?:unknown):SchemaDiagnostic[]=>[{path,pointer,code,message,...(expected!==undefined?{expected}:{})}];
  if(schema.anyOf){
    const data=value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:{};
    const variants=schema.anyOf.map(candidate=>({schema:candidate,diagnostics:schemaDiagnostics(value,candidate,path,pointer)}));
    if(variants.some(v=>!v.diagnostics.length))return [];
    // Nested repetitions can yield arbitrarily many errors. They do not change
    // which operation the supplied discriminants and field names describe.
    // A constant in only one variant (such as read.query='') is not an action
    // discriminator and must never override a supplied action/op/certainty.
    const discriminants=Object.keys(data).filter(key=>{
      const choices=variants.map(v=>v.schema.properties?.[key]?.enum);
      return choices.every(choice=>choice!==undefined)&&new Set(choices.map(choice=>JSON.stringify(choice!.map(item=>JSON.stringify(item)).sort()))).size>1;
    });
    const invalidDiscriminants=discriminants.flatMap(key=>{
      const choices=variants.flatMap(v=>v.schema.properties![key]!.enum!);
      return choices.includes(data[key])?[]:schemaDiagnostics(data[key],{enum:[...new Set(choices)]},`${path}.${key}`,pointer+'/'+key.replaceAll('~','~0').replaceAll('/','~1'));
    });
    if(invalidDiscriminants.length)return invalidDiscriminants;
    const candidates=variants.filter(v=>discriminants.every(key=>v.schema.properties![key]!.enum!.includes(data[key])));
    if(!candidates.length)return fail('ambiguous','已给枚举判别互相冲突，无法选择同一个契约分支；按原意重新提交，不改写成其他操作');
    const fields=[...new Set(candidates.flatMap(v=>Object.keys(v.schema.properties??{})))].filter(key=>Object.hasOwn(data,key));
    const shaped=candidates.filter(v=>fields.every(key=>Object.hasOwn(v.schema.properties??{},key)));
    if(shaped.length===1)return shaped[0]!.diagnostics;
    const complete=shaped.filter(v=>(v.schema.required??[]).every(key=>Object.hasOwn(data,key)));
    if(fields.length&&complete.length===1)return complete[0]!.diagnostics;
    const ambiguous=complete.length?complete:shaped.length?shaped:candidates;
    // Invalid shared enum values and common field errors remain precise without
    // choosing an operation the caller never submitted.
    const enums=Object.keys(data).flatMap(key=>{
      const choices=ambiguous.map(v=>v.schema.properties?.[key]?.enum);
      return choices.every(choice=>choice!==undefined)&&choices.every(choice=>!choice!.includes(data[key]))
        ?schemaDiagnostics(data[key],{enum:[...new Set(choices.flat())]},`${path}.${key}`,pointer+'/'+key.replaceAll('~','~0').replaceAll('/','~1')):[];
    });
    if(enums.length)return enums;
    const common=ambiguous[0]!.diagnostics.filter(diagnostic=>ambiguous.every(v=>v.diagnostics.some(other=>JSON.stringify(other)===JSON.stringify(diagnostic))));
    if(common.length)return common;
    return fail('ambiguous','已给字段无法唯一确定契约分支；按原意选择一种完整形状，不猜测其他操作或删除其必要条件',
      ambiguous.map(v=>({required:v.schema.required??[],fields:Object.keys(v.schema.properties??{})})));
  }
  if(schema.enum&&!schema.enum.includes(value))return fail('enum',`需要 ${schema.enum.join(' / ')}`,schema.enum);
  if(!schema.type)return [];
  if(schema.type==='object'){
    if(!value||typeof value!=='object'||Array.isArray(value))return fail('type','需要对象','object');
    const data=value as Record<string,unknown>,properties=schema.properties??{};
    const fieldPointer=(key:string)=>pointer+'/'+key.replaceAll('~','~0').replaceAll('/','~1');
    return [...(schema.required??[]).filter(key=>!(key in data)).map(key=>({path:`${path}.${key}`,pointer:fieldPointer(key),code:'required' as const,message:'缺少必填字段'})),
      ...Object.entries(schema.dependentRequired??{}).flatMap(([key,required])=>!(key in data)?[]:required.filter(field=>!(field in data)).map(field=>({path:`${path}.${field}`,pointer:fieldPointer(field),code:'required' as const,message:`与 ${key} 一起必填`}))),
      ...Object.entries(data).flatMap(([key,item])=>!properties[key]?(schema.additionalProperties===false?[{path:`${path}.${key}`,pointer:fieldPointer(key),code:'unexpected' as const,message:'未定义字段'}]:[]):schemaDiagnostics(item,properties[key],`${path}.${key}`,fieldPointer(key)))];
  }else if(schema.type==='array'){
    if(!Array.isArray(value))return fail('type','需要数组','array');
    if(schema.minItems!==undefined&&value.length<schema.minItems)return fail('constraint',`至少需要 ${schema.minItems} 项`,schema.minItems);
    if(schema.maxItems!==undefined&&value.length>schema.maxItems)return fail('constraint',`需要至多 ${schema.maxItems} 项`,schema.maxItems);
    if(schema.uniqueItems&&new Set(value.map(item=>JSON.stringify(item))).size!==value.length)return fail('constraint','数组项不得重复');
    return value.flatMap((v,i)=>schemaDiagnostics(v,schema.items!,`${path}[${i}]`,pointer+'/'+i));
  }else if(schema.type==='number'||schema.type==='integer'){
    if(typeof value!=='number'||!Number.isFinite(value)||schema.type==='integer'&&!Number.isInteger(value))return fail('type',`需要有限${schema.type==='integer'?'整数':'数值'}`,schema.type);
    if(schema.minimum!==undefined&&value<schema.minimum)return fail('constraint',`需要 >= ${schema.minimum}`,schema.minimum);
    if(schema.exclusiveMinimum!==undefined&&value<=schema.exclusiveMinimum)return fail('constraint',`需要 > ${schema.exclusiveMinimum}`,schema.exclusiveMinimum);
  }else if(typeof value!==schema.type)return fail('type',`需要 ${schema.type}`,schema.type);
  if(typeof value==='string'&&schema.pattern&&!new RegExp(schema.pattern).test(value))return fail('constraint',schema.pattern==='\\S'?'需要非空字符串':`需要匹配 ${schema.pattern}`,schema.pattern);
  return [];
}
export function validateSchema(value:unknown,schema:Schema,path='$'):void{
  const diagnostics=schemaDiagnostics(value,schema,path);
  if(diagnostics.length)throw new SchemaError(diagnostics);
}
