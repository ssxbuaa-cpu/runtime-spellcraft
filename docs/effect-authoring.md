<!-- lang:zh-CN -->
# 特效制作知识库

[English](#effect-authoring-knowledge) · 中文

这份文档提供跨题目的专业方法。设计先取得共同基础，按尚未解决的选择读取专题；已采用的决策与实际读取的正文传给后续任务。制作落实设计，评审依据真实画面与行为取证，不各自重做整体艺术设计。原生实现章节只由制作和评审按需读取。它不是效果模板或特定依赖版本的 API 摘要。入口、宿主能力和原生库签名分别以运行契约及安装源码为准。

<!-- agent-reference:start -->

## 表现建模：形体、材质与载体

适用于尚未确定用什么主形、截面、表面或内部密度表达用户所需物性的问题。

表现模型（representation）描述可见物的空间支撑域、内部结构和时间演化；几何、纹理、路径和粒子是它的采样载体。先明确所需的是表面、具有厚度的介质、轨迹还是独立物体，再选择能直接表达其性质的载体。系统数、粒子数和几何复杂度不是品质指标。

可辨识区域不必是独立零件。流动介质内的高密度区、转向区和遮蔽区可以随同一材料连续演化；若把它们改为固定硬壳、表面纹样或各自发亮的装饰，可能改变了用户所需物性。先保持材料身份，再组织局部结构：厚度来自空间占据与前后覆盖，运动来自局部相对关系，不能仅由部件名称或数量替代。

重量感与物态是不同的设计维度。体积介质可以通过连续占据、局部密度与缓慢变形体现重量，不需要换成固态壳层；薄面可以通过约束与滞后体现重量，不需要增加实体内核。先确认用户材料的连续/离散、流动/刚性及透明/遮蔽性质，再在该物态内组织明暗与运动。不同层以不同角速度自转只产生相对刚性运动，不能替代同一材料内部截面、间距和覆盖的演化。

轮廓（silhouette）负责辨识，大尺度形变传递动作，中尺度的厚薄、褶皱或密度结构传递物性，微观细节服务材质。这些尺度应有关联，而不是分别添加独立装饰。连续部分可以用统一坐标上的形状函数、密度场或参数曲面构造；不同载体采样同一关系，避免各自形成不一致的边界。

连续性同时涉及几何、材质和运动。分片拼接须保持边界位置及外观一致；周期参数域须闭合位置、方向与外观相位。遮罩决定真实覆盖与边缘，不应直接暴露承载面片的矩形或三角形边界，除非这是设计意图。厚度通过截面、前后遮挡、透射与内部变化共同可见，增加一层均匀发光轮廓不等于增加体积。

可计算的表现模型有两类常用形式：参数曲面 `p = S(u,v,t)` 用参数域统一求几何位置与表面外观；空间场 `f = F(x,t)` 在共同坐标中给出密度、距离或其他材料量，再由采样载体取值。隐式边界可用内负外正的有符号距离 d 表示，正数过渡宽度 w 对应覆盖 `m = 1−smoothstep(−w,w,d)`；w 由物性与屏幕采样决定。以上是构造方法，不是宿主 API；需要何种维度与边界由本次形态决定。

材料传递函数（transfer function）将场值映射为颜色、透明度及发光贡献。几何轮廓之外，还需让可见的内部密度或厚度变化通过该映射形成中间调与局部结构；整体缩放一个均匀明亮轮廓只传递尺度变化。体积需要沿观察方向的覆盖与合成，单张面片或单层表面本身不等于体积；可采用适合视距的近似，但必须核对侧向及遮挡关系。时间不变的场和纹理可预计算，随动作变化的坐标与状态统一更新。[GPU Gems：体积渲染与传递函数](https://developer.nvidia.com/gpugems/gpugems/part-vi-beyond-triangles/chapter-39-volume-rendering-techniques)

## 空间构造：坐标系、变换与状态所有权

适用于多个形态需要对齐，或跟随、脱离、锁存的参照与位置尚未确定的问题。

建立明确的局部坐标、世界参照和状态所有权。形体的几何原点、法线与主轴属于模型空间；对象姿态、粒子姿态和父级变换属于不同变换层。一次空间关系应只在一个层级实现，组合后用同一参照判断位置和朝向。非均匀缩放与旋转的顺序会改变结果。

跟随参照和锁存快照是不同的运动约束，分别对应实时查询与在事件发生时保存状态。同一结构的轮廓、外观和作用区域应读取一致的状态；每次施放拥有独立的可变状态，资源共享不等于状态共享。

多个部件共同变形时，使用共同的变换或形变场。独立造型资产有在效果时序之外仍可评审的实体轮廓与表面目标；表现载体则是空间场或运动规律的采样。预建几何不等于独立资产，静态网格也可以承载时变表现。需要和材质、密度、运动一起决定的形体保留同一制作所有权，按职责内聚性分工，而非对象名称。

## 运动设计：时间、间距与输运

适用于力度、柔软、翻卷、松弛或收束尚未形成连续动作的问题。

时间设计（timing）决定事件何时发生，间距变化（spacing）决定速度、加速度和力度。位置轨迹、速度与加速度应相容；材质、形变、密度和次级运动应响应同一动作原因。先确定需求中的事件和状态转换，再设计对应的时间包络，不为所有效果套用同一阶段表。

跟踪同一可辨识结构的变化。外轮廓变大只说明扩张；内部特征间距变化支持拉伸；局部截面持续转向、前后部分发生相对运动，才支持翻卷。柔软体的张力释放应体现约束端与自由部分的不同响应，宽面转折、下垂、滞后与褶皱重新分布要属于同一次松弛，不能用统一变窄或高频摆动代替。刚性与图形化对象按其结构或显隐秩序变化，不强加柔性动作。

用材料坐标 a 标识同一局部，形变映射 `x = Φ(a,t)` 给出它在时间 t 的位置；整体运动再施加共同变换。a 可以标识曲面位置、相连控制点或介质中的可跟踪区域，和当前世界位置 x 不同。在开始、变化最明显、接续时确定其位置、方向与覆盖，并用相邻 a 的时差组织先动、滞后或保持的关系。空间邻域与随时间的变化共同决定弯曲、拉伸和内部流动；所有局部施加同一刚性变换只得到整体运动。

同一形变映射同时驱动轮廓和材质身份。曲面可由稳定参数域求位置，切线及法线随形后的表面更新；附着颜色或纹理从原材料坐标取值，随结构移动。体积或流动场则区分固定空间中的密度取样与被输运的材料特征，明确新材料如何进入和离开。位置、表面朝向、厚薄与前后覆盖应共同改变，让局部动作具有可见依据；仅沿静止几何滑动纹样传达的是外观输运。

局部动作与整招阶段使用不同时间尺度。在单个效果阶段内部定义一次进入、转向、覆盖交换和接续的过程，循环用周期与相位连接这些状态；发射、接触等事件再改变这个过程。代表性状态的差异须在正常视距可读，主形缩放时局部运动域与连接共同缩放。整招出现、移动、消散的几帧不能代替阶段内部的连续材料运动。

用关键状态确定过渡方向，再选时间函数。开始与结束分别有哪些区域可见、哪些部分仍连接；擦除或破开应逐步减少已有覆盖。暂停应使相应驱动停止，解除应停止实际作用；不能只让一个透明度变化而让其他相关运动继续。共同进度可以同时驱动关联变化，不必为每层另写一套独立曲线。

共享关键值是组件关系的唯一来源。阶段边界的主尺度、速度和消失时刻先统一，组件引用比例与事件相对时间，避免再次写出不同端点。事件可以令某个量瞬变，但须说明原因；未声明的连续量在边界前后应相等。接触、贴附与停留改变运动状态，不自动重新获得寿命；截止时间与原剩余寿命共同约束后续过程，不能靠最后强制清除来掩盖时间矛盾。

输运（advection）表示内部结构随流动移动。仅缩放带静态纹理的整体轮廓不会自动产生内部流动；可以沿一致的速度场推进样本，或在随时间变化的坐标中求值外观。相邻区域的变化需要空间相关性，随机差异应有稳定的空间身份和时间连续性，避免逐帧重新抽样造成闪烁。

次级运动体现主动作的延迟、惯性和耗散，不能抢走主要动作的方向与节奏。形体消散应有可读的能量或密度衰减，而不只是同时消失；具体结束方式由语义决定。运动学驱动和物理积分分别拥有清楚的状态，不能对同一运动量重复积分。

## 光色合成：线性光、透射与曝光层次

适用于主体色相丢失、各层争亮、材质身份或遮挡关系不清的问题。

区分场景线性光与显示颜色。在线性空间中计算光的贡献，再通过宿主的色调映射和显示转换得到画面；颜色纹理与非颜色数据的编码应与真实着色路径一致。HDR 可以保留大于显示白的能量，但色调映射后的大面积高亮仍可能失去色相和内部层次。[Three.js 色彩管理](https://threejs.org/manual/pages/color-management.html)

普通非预乘透明合成近似为 `Cout = αCs + (1−α)Cd`；加色合成累加各层发光贡献，不能同时表达遮挡。预乘与非预乘约定需要匹配实际 shader 和混合因子。先确定主体的明暗关系，再按预计重叠分配各层贡献，避免每层独立达到最终亮度。双面几何、前后表面和重复片块都可能增加叠加量。

透射率（transmittance）表示穿过介质后剩余的光，光学厚度为 τ 时 `T = exp(−τ)`；相邻介质段的透射率相乘。用于外观近似时可由厚度或密度变化构造透明度，但发光、吸收和散射不是同一个量，不应只用同一亮度值代替。[PBRT：透射率](https://www.pbr-book.org/4ed/Volume_Scattering/Transmittance)

需要立体层次时，亮部承担视觉焦点，中间调承载颜色与材质，暗部提供厚度和分离；用户需要均匀色面时保持均匀，不为了“高级”强加渐变或高光。光泽应随所选表面转向或透射关系变化，自发光则说明哪些位置或事件发亮，两者不混为同一种亮边。辉光是亮部的后续合成，不会补出不存在的形状、纹理或运动。检验整体画面中的相对关系，而不是仅凭某个 RGB 或 alpha 数值判断亮度。

设计中的明暗应定位到形态内部：哪些面朝向改变、哪些截面变厚、哪些前景结构遮蔽后方，必须与同一次动作对应。外缘压暗可以分离剪影，却不能独自交代内部厚度。透明介质的颜色与可见性取决于沿视线的累积路径；局部遮挡需保留后方贡献的衰减，不把每个采样片都当作独立发亮的图案。材质关系要兼顾正面和侧向；为保持焦点而限定的是最终合成中的相对面积和明暗，不是每一层分别达到最终亮度。

## 采样与细节：屏幕尺度、频率与连续性

适用于需要确定细节尺度、自然变化或连续结构如何保持可读的问题。

细节必须在目标视距和图像分辨率下可辨。比像素更细的几何或纹理容易断续、闪烁；放大检查时成立的细节不一定在正常视距成立。纹理频率应与投影后的采样密度匹配，过滤和合理的频率分布比单纯增加分辨率更有效。[PBRT：纹理采样与抗锯齿](https://www.pbr-book.org/4ed/Textures_and_Materials/Texture_Sampling_and_Antialiasing)

噪声是具有相关尺度的场，不等同于独立随机点。大尺度变化控制形体，中尺度变化交代物性，细尺度变化提供表面质感；各尺度的振幅和方向应由主动作组织。细节在形变过程中需保持连续的坐标映射，避免拉伸成条码、显露重复周期或在接缝处跳变。

需要自然变化时，多频带场可写为 `f(x,t) = Σ aₖ n(λₖ x + vₖ t)`：a 控制变化幅度，λ 控制空间频率，v 控制该尺度的平移，n 为连续且有稳定空间身份的噪声。根据屏幕可分辨尺度选择频带，细尺度不能吞掉主轮廓。坐标扭曲（domain warping）用 `x′ = x + u(x,t)` 让结构发生相关形变；几何、密度与外观在一致的坐标中取值，使内部结构随形体演化。刚性或刻意规则的对象按自身性质处理，不需要无条件添加噪声。[PBRT：噪声与频带构造](https://www.pbr-book.org/3ed-2018/Texture/Noise)

离散样本能否表达连续结构，取决于样本支撑域在空间和时间中的覆盖。发射间距、寿命、速度、几何尺寸和透明边缘要共同考虑。连续表面也需要足够的几何与纹理采样；载体类型本身不能保证连续性。

## 场景作用：连续覆盖、接触与响应

适用于行为需要真实作用，但作用对象、支撑域、响应、持续或解除规则尚未确定的问题。

按语义区分装饰运动、运动学约束和真实动力学作用。需要真实作用时，视觉和接触检测应使用同一空间支撑域与时间状态。宽相位只筛选可能相交的对象，窄相位提供实际接触；对象中心、包围盒或预定时刻不能直接冒充接触点。

高速或扩张运动需要检测一个模拟步内经过的空间，而非只检测末帧位置。查询的分段、尺寸与采样密度取决于轨迹曲率、几何范围和本步位移，保证所需覆盖。共享运动的主体统一承担交互，独立运动的成分按自身语义处理。

接触判定、视觉响应和力学结算是不同职责。力改变加速度，冲量改变速度：`Δv = J / m`，`Δa = F / m`；同一冲量对不同质量有不同响应。按语义确定希望改变的运动量，再结合实际质量、状态和单位求施力；质量来自运行时，不能由外观尺寸猜测。作用点相对质心的偏移还会产生角响应，具体结果受转动惯量和运动约束影响。直接改位置属于另一种运动学机制。[Rapier：力与冲量](https://rapier.rs/docs/user_guides/javascript/rigid_body_forces_and_impulses/)

去重或持续作用策略来自行为语义。验收同时核对接触时刻、对象状态变化和未接触情形，事件计数不能代替真实响应。

## 原生实现核对：从接口到实际渲染通路

<!-- agent-scope:implementation -->

专业模型决定要表达什么，实际安装库决定如何实现。类型声明说明调用形状，运行实现说明更新顺序、默认值、数据所有权和最终消费者；导出入口与注册代码说明能力是否实际可达。查阅应围绕待决定的问题展开，而不是从文件数量推断事实充分性。

着色器合成（shader composition）可能跨越材质构造、预处理宏、注册表和 include 片段。包含 include 的入口不是完整 GPU 程序；必须沿实际注册关系找到参与所需颜色、纹理、透明度或深度计算的片段。注释中的旧代码不代表当前通路，顶层没有采样语句也不能证明纹理未被使用。

实例化渲染需要确认哪些数据逐实例变化、哪些属性或资源被共享、批次是引用还是复制它们。制作形变或动态材质前，核对修改是否能到达实际渲染消费者。几何轴向、粒子朝向、颜色通道和资源释放都属于同一数据通路；宿主接口与库接口分别查证。

解析形变每步从不变的材料坐标与当前时间求值，更新共享位置和形后法线；不要把绝对时间位移反复累加到上一帧顶点。真正的物理积分保留独立的速度与位置状态，并按时间步推进。两类更新不能同时拥有同一位置量；否则漂移、收缩或持续扭曲可能来自重复积分，而非所设计的动作。

## 视觉开发与取证：建立可证伪的制作判断

适用于需要判断画面或行为是否成立，以及选择能验证该关系的观察方式的问题。

视觉开发（look development）将形体、材质与运动的专业判断落实为可观察关系。正常视距的整体画面用于判断轮廓、尺度、明暗和节奏；细节视角解释局部机制，不能替代整体判断。比较应保留稳定的主视角及空间参照，另外补充确实需要的视角与时刻。

截图回答外观问题，时间序列回答运动问题，对象状态与接触记录回答因果问题，源码与安装库原文解释机制。不同证据不能相互冒充。有限效果应观察到自然结束，清理资源只证明回收能力。原版证据解释修改原因，修改后仍须重新核验当前版本。

运动采样跟随动作自身的时间尺度。在同一次运行和同一视角中取得局部动作的开始、中间转向或覆盖交换、接续时刻；循环使用不同相位，避免等间隔恰好重复同一姿态。整招时长的均分采样适合概览，却可能漏掉短动作或让周期运动看似静止。已有状态仍无法区分解释时，在该间隔内补拍能够区别它们的时刻；跨次随机重放不能补成同一材料轨迹。reason 只说明要观察的关系，不把设计状态当成实测事实。

把缺陷归因到表现模型、坐标变换、输运、光色合成、采样或生命周期，围绕已知缺陷修改同一根因的关联表现。自选的重复载体或装饰如果遮蔽主形、运动和作用关系，可以合并或移除，使主结构直接承担所需表现；保留用户指定的数量、风格和其他已成立性质。验收范围来自原始需求和主导视觉关系，不把新的审美偏好升级为追加任务。

## 共同设计基础：需求、形态身份与关键状态

<!-- agent-preload -->

用户要求先确定什么要发生、对什么产生作用，以及作品应是什么风格；专业方法在这些要求内帮助作出选择。先从用户的招式名称与动作确定行为，再选视觉材料。名称或动作通常包含的对外后果默认实际生效，不能因外观描述多、未列对象或力学参数，或设计自己选了光性材料，就取消真实作用；对象范围和初值由设计补齐。用户明确的纯展示例外优先，其他排除不扩大解释。名称与动作均只涉及自身形态时，只设计自身物性，不能因材质像实体、有重量感或扫过空间就新增外力。影视级品质不规定唯一外观：平面、均匀、安静和规整同样可以依靠比例、边缘、留白与节奏成立。

先确定承载主动作的形体或材料，使形变、光色与真实作用共享空间和时间关系。持续变形的形体、沿路径通过的一段形体、由流动材料补充的形体，有不同的身份与存续过程；生长前端向前不意味着后端也应追上并抹去主体，内部运动也不意味着整个形态换位置。物理求解参照与可见连接位置分别确定：中心可用于施力与寻向，附着位置、露出范围和遮挡则依据运行时对象边界与主形姿态，避免将逻辑中心直接当成可见表面。

依据用户给定的事件建立共同的关键状态，写入 shared 的一个状态条目：每个状态注明主形是否完整存在、位置参照、主要动作、焦点与物理响应；状态数量和顺序由本次需求决定，不套固定阶段表。需求区分的参照或结构应分别定义，即使相近也不能未经依据合并。再为相邻状态选择确定的过渡，其他组件引用这份状态关系，不另造第二条时间线。消散逐步失去已有覆盖；松弛、翻卷或解除发生时，承载该动作的主体必须还存在。

先用主形的比例、截面、转折、前后遮挡和动作对比表达感受。颜色分区、厚薄、亮暗和密度可以是同一形体的性质，不需各添一个部件；独立轮廓、动作或作用确有需要时再选独立成分，保留用户明确的结构和数量。轮廓放大只表示扩张，纹理平移只表示表面滑动；局部形变要有可辨结构发生相对变化，光泽随表面转向，发光依附形态与事件。次要成分服从主动作，焦点在动作交接时转移。

艺术关系先落实，再选择能直接表达它的量。明确的控制点、截面、端点状态及过渡规则可以成为完整制作说明；覆盖需要写清边界两侧谁保留、谁消失。设计确定这些可观察关系，制作再映射为着色与采样算法，避免另写一套与关键状态矛盾的实现规则。专题中的数学表达帮助理解构造与合成，不要求设计逐项展开。用所选关系确认主体存续、过渡方向和共同参照；若互相抵消，重选相关关系，而不是在矛盾后追加一句“保证可读”。细节、组件、公式和报告篇幅都不是品质指标。

完整设计应能重建关键姿态和主次关系：主要结构的尺度与连接、局部变化的起点/中间态/终点、随形变变化的材质都需确定。艺术结构与实现载体分开：承载同一结构的片、点或网格不是独立艺术部件，同一形体的多种性质引用共同关系，不按每个修饰词拆组件或另设阶段。制作可合并设计自选的重复载体，保留用户指定的数量、独立结构、风格及关键运动和覆盖；系统划分与采样算法属于制作，不能把它们变成额外验收条件。

影视级方向落实为有选择的视觉组织：按用户意图、受作用对象和动作空间确定包络与宽厚，正常视距直接读出主动作与焦点，中尺度结构交代物性。充分展开动作并保留足够可见表面，不以总包络代替核心结构的可读性，也不让宽厚吞没方向与连接；重要变化要有可辨的持续时间和空间差异。均匀、平面或刚性风格按自身秩序成立。线性尺度、面积或体积比例分别定义，主尺度、位移速度及事件时间取确定初值，其余从共同关系推导，避免不必要的组件与时序。

<!-- agent-reference:end -->

<!-- lang:en -->
# Effect-authoring knowledge

English · [中文](#特效制作知识库)

This document supplies methods that apply across effects. Design receives the common foundation, then reads topics for unresolved choices. Accepted decisions and actually read bodies pass to later tasks. Construction implements that design; review uses observed images and behaviour rather than independently redesigning the artwork. Only construction/review read the native-implementation topic. This is neither a template library nor a version-specific API summary. Runtime contracts and installed source establish host capabilities and native signatures.

## Representation: form, material and sampling carriers

Use this topic when choosing the main form, cross-section, surface or internal density needed to express the requested material.

A representation describes spatial support, internal structure and evolution over time; geometry, textures, paths and particles sample it. Decide whether the subject is a surface, a medium with thickness, a trail or an independent object, then choose a carrier suited to it. System count, particle count and geometric complexity do not measure quality.

Recognizable regions need not be separate parts. Dense, turning and occluded regions of a fluid medium can evolve continuously within one material. Turning them into rigid shells, surface patterns or glowing decorations can change the requested substance. Preserve material identity: thickness comes from occupied space and front/back coverage, while motion comes from changing local relationships, not labels or part counts.

Weight and physical state are separate design dimensions. A volume can feel heavy through persistent occupancy, density and slow deformation without becoming a solid shell. A thin surface can feel heavy through constraints and lag without a solid core. Establish continuous/discrete, flowing/rigid and transparent/occluding properties first. Layers rotating at different angular velocities give relative rigid motion; they do not replace evolving internal cross-sections, spacing and coverage.

Silhouette communicates identity, large deformation communicates action, medium-scale thickness/folds/density communicate substance, and fine detail supports material. These scales should relate rather than become independent decorations. Continuous forms can share a shape function, density field or parameterized surface. Different carriers sample the same boundaries. Continuity concerns geometry, material and motion: adjoining patches need matching positions/appearance, and periodic domains need matching position, direction and appearance phase. Masks determine coverage and edges; unintended carrier rectangles/triangles should not become visible. A uniformly glowing outline does not establish volume.

Two useful constructions are a parameterized surface `p=S(u,v,t)`, sharing a domain for position and appearance, and a spatial field `f=F(x,t)` for density, distance or material quantities. For a signed distance d (negative inside) and positive transition width w, coverage may be `m=1−smoothstep(−w,w,d)`. Choose w for the material and screen sampling. These are methods, not host APIs.

A transfer function maps field values to colour, opacity and emission. Internal density/thickness must contribute visible midtones and structure; scaling a uniform bright outline communicates scale alone. Volume needs coverage and composition along the viewing direction. A single plane/surface is not itself a volume. Approximations can fit the viewing distance but must work from the side and under occlusion. Precompute time-independent fields/textures and update changing coordinates/state together. See [GPU Gems: volume rendering](https://developer.nvidia.com/gpugems/gpugems/part-vi-beyond-triangles/chapter-39-volume-rendering-techniques).

## Space: coordinates, transforms and state ownership

Use this topic when aligning forms or defining references for following, detaching and latching.

Make local coordinates, world references and state ownership explicit. Geometry origin, normals and main axes belong to model space; object pose, particle pose and parent transforms are separate layers. Implement each spatial relation at one layer and assess composed position/orientation against one reference. Nonuniform scaling and rotation order matter.

Following a reference requires live queries; latching a snapshot stores state at an event. One structure's silhouette, appearance and interaction region must read consistent state. Every cast owns mutable state independently; shared resources do not imply shared state.

Parts deforming together need a common transform or deformation field. An independent asset has a form/surface target that can be reviewed outside effect timing. A carrier samples a spatial field or motion law. Prebuilt geometry is not necessarily an independent asset, and static meshes may carry changing effects. Forms coupled to material, density and motion should retain one construction owner. Divide work by cohesive responsibility, not object names.

## Motion: timing, spacing and transport

Use this topic when force, softness, rolling, relaxation or convergence is not yet a continuous readable action.

Timing sets event times; spacing communicates speed, acceleration and force. Position, velocity and acceleration must agree. Material, deformation, density and secondary motion should respond to the same cause. Derive events and state changes from the request before choosing temporal envelopes; there is no universal phase table.

Track identifiable structure. An expanding silhouette establishes expansion; changing internal spacing supports stretching; turning local sections and relative front/back motion support rolling. Relaxation needs different responses at constrained/free parts, with bends, sag, lag and redistributed folds belonging to the same release. Uniform narrowing or high-frequency shaking cannot replace this. Rigid and graphic subjects follow their own structural/visibility order without imposed flexibility.

Material coordinates a identify a local feature; `x=Φ(a,t)` gives its position over time before the overall shared transform. a can identify surface coordinates, connected control points or trackable regions within a medium; it differs from current world position x. Define position, orientation and coverage at onset, major change and transition. Relative timing between neighbouring a values creates lead/lag/hold relationships. Spatial and temporal variation together establish bending, stretching and internal flow. Applying one rigid transform to every part gives only global motion.

The same deformation drives contour and material identity. Derive surfaces from a stable domain, update tangents/normals after deformation and evaluate attached colours/textures from original material coordinates. For volumes and flow, distinguish density samples in fixed space from transported material features and define entry/exit of material. Position, orientation, thickness and front/back coverage should change together. Sliding a pattern on stationary geometry conveys appearance transport only.

Local action and whole-spell phases use different time scales. Within a phase, define entry, turning, coverage exchange and continuation; cycles connect them with period/phase and events modify that process. Representative states must be readable at normal distance. Scale local motion domains and connections with the main form. A few whole-spell appearance/movement/fade frames do not prove continuous internal motion.

Choose transitions from key states before choosing time functions. Establish visible regions and connections at both ends; erasure or breakup progressively removes existing coverage. Pausing stops the relevant drivers; release stops actual forces. Changing one opacity while associated motion continues is insufficient. Shared progress can drive linked changes without independent curves for every layer.

Shared key values are the sole authority for component relationships. Unify scale, speed and disappearance times at boundaries; components derive ratios and event-relative time. Events may intentionally jump a quantity, but undeclared continuous quantities must match across the boundary. Contact, attachment and dwell change motion without granting a new lifetime. Preserve the original deadline/remaining life instead of hiding contradictions with forced final cleanup.

Advection moves internal structure with flow. Scaling a static-textured silhouette does not create it. Advance samples through a coherent velocity field or evaluate appearance in time-varying coordinates. Random variation needs stable spatial identity and temporal continuity, not fresh per-frame noise that flickers. Secondary motion reflects lag, inertia and dissipation without taking over the main rhythm. The ending follows semantics and should show readable loss of energy/density when required. Kinematic drivers and physical integration need separate state and must not integrate the same quantity twice.

## Light and colour: linear light, transmission and exposure

Use this topic when hue is lost, layers compete for brightness, or material/occlusion is unclear.

Separate scene-linear light from display colour. Compute light contributions in linear space and let host tone mapping/display conversion produce the image. Colour textures and noncolour data must use encodings appropriate to the actual shader path. HDR retains energy above display white, but broad highlights can still lose hue and internal structure after mapping. See [Three.js colour management](https://threejs.org/manual/pages/color-management.html).

Ordinary straight-alpha composition approximates `Cout=αCs+(1−α)Cd`. Additive blending accumulates emitted light but does not express occlusion. Premultiplied conventions must match shader outputs and blend factors. Establish final light/dark hierarchy, then distribute contributions according to overlap; each layer should not independently reach final brightness. Double-sided geometry, front/back surfaces and repeated pieces increase accumulation.

For optical depth τ, transmittance is `T=exp(−τ)` and adjacent segments multiply transmission. Thickness/density can approximate opacity, but emission, absorption and scattering are distinct quantities. See [PBRT: transmittance](https://www.pbr-book.org/4ed/Volume_Scattering/Transmittance).

Where depth is required, highlights carry focus, midtones carry hue/material and dark regions carry thickness/separation. Preserve an explicitly uniform style instead of adding unwanted gradients. Specular response follows surface orientation or transmission; emission is tied to places/events. Bloom cannot invent absent shape, texture or motion. Judge relative contributions in the complete image rather than from RGB/alpha constants alone.

Locate light/dark relationships within the form: changing face orientation, thicker sections and foreground occlusion should belong to the same action. Darkening the outer edge separates silhouette but does not establish interior thickness. Transparent colour depends on accumulated view-path contributions; local occlusion should attenuate background contributions instead of making every sample a separately glowing pattern. Check front and side views. Focus constrains relative area/brightness in the final composite, not the brightness of every layer individually.

## Sampling and detail: screen scale, frequency and continuity

Use this topic for detail scale, natural variation and readable continuous structure.

Detail must resolve at the target distance and resolution. Subpixel geometry/textures can break up or flicker; close-up detail may disappear in normal play. Match texture frequencies to projected sampling density. Filtering and frequency distribution can matter more than resolution alone. See [PBRT: texture sampling](https://www.pbr-book.org/4ed/Textures_and_Materials/Texture_Sampling_and_Antialiasing).

Noise is a correlated field, not independent random points. Large scales shape form, medium scales establish substance and fine scales establish surface. The main action organizes amplitude and direction. Preserve continuous mappings during deformation to avoid barcodes, obvious periods or seams.

For natural variation, a multiband field can be `f(x,t)=Σ aₖ n(λₖx+vₖt)`, with amplitude a, frequency λ, translation v and continuous noise n with stable identity. Choose bands resolvable on screen; fine detail must not consume the silhouette. Domain warping `x′=x+u(x,t)` adds correlated change. Evaluate geometry, density and appearance in consistent coordinates so internal structure evolves with form. Rigid or deliberately regular subjects do not automatically need noise. See [PBRT: noise](https://www.pbr-book.org/3ed-2018/Texture/Noise).

Discrete samples express continuity only when their support covers space and time adequately. Consider emission spacing, lifetime, velocity, size and transparent edges together. Continuous surfaces also need sufficient geometry/texture sampling; carrier type alone guarantees nothing.

## Scene effects: swept coverage, contact and response

Use this topic when real interaction is required but targets, support, response, duration or release remain undefined.

Distinguish decorative motion, kinematic constraints and real dynamics. Visuals and detection must share support and time state. Broad phase only selects candidates; narrow phase establishes actual contact. Centres, AABBs and scheduled times are not contact points.

Fast or expanding motion needs coverage of space traversed within a simulation step, not only the endpoint. Segment count, shape and sampling density follow curvature, geometric extent and step displacement. A shared moving body can own interaction centrally; independently moving components follow their own semantics.

Detection, visible response and mechanics are separate responsibilities. Force changes acceleration, impulse changes velocity: `Δv=J/m`, `Δa=F/m`. Equal impulses affect different masses differently. Choose the desired change, then use actual runtime mass, state and units, not mass guessed from appearance. Off-centre application also changes angular motion according to inertia and constraints. Direct position changes are a different kinematic mechanism. See [Rapier: forces and impulses](https://rapier.rs/docs/user_guides/javascript/rigid_body_forces_and_impulses/).

Deduplication and sustained-force policy come from semantics. Verify contact time, actual state changes and noncontact cases together. Event counts do not replace physical outcomes.

## Native implementation: interfaces and the actual rendering path

The professional representation determines what to express; installed libraries determine implementation. Types describe call shapes; runtime source establishes order, defaults, ownership and consumers; exports/registration establish reachability. Query to resolve a decision, not to accumulate files.

Shader composition may span constructors, macros, registries and includes. An entry with includes is not the complete GPU program; follow actual registration to relevant colour, texture, alpha and depth fragments. Commented-out code is not the current path; absence of a top-level sample statement does not prove a texture is unused.

Instancing requires identifying per-instance data, shared resources and whether batches reference or copy them. Before dynamic deformation/material changes, verify modifications reach the render consumer. Axes, particle orientation, colour channels and disposal belong to that data path. Check host and native-library interfaces separately.

Analytic deformation evaluates immutable material coordinates at current time, updating positions and deformed normals. Do not repeatedly add absolute-time displacement to prior-frame vertices. Physical integration instead retains independent velocity/position and advances by dt. Two update paths must not own the same position; drift, collapse or twisting can be double integration rather than intended motion.

## Look development and evidence

Use this topic to decide whether an appearance/behaviour holds and which observations distinguish it.

Look development makes form, material and motion judgments observable. Normal-distance images establish silhouette, scale, light hierarchy and rhythm; close-ups explain mechanisms but do not replace the whole. Keep a stable primary view and spatial reference, supplementing only needed views/times.

Screenshots answer appearance questions, sequences answer motion questions, object/contact data answer causal questions, and source explains mechanisms. Evidence types are not interchangeable. Finite effects need observed natural completion; forced cleanup proves only resource reclamation. Original evidence explains a revision; current source still needs new verification.

Sample at the action's time scale. In one run/view, observe local onset, intermediate turning or coverage exchange, and continuation. For cycles choose distinct phases to avoid aliasing identical poses. Uniformly dividing the whole duration provides an overview but can miss brief actions or make cycles look stationary. Add discriminating times within uncertain intervals. Random replays cannot reconstruct one material trajectory. A sample reason states the relation to observe, never an unmeasured design state as fact.

Attribute defects to representation, transforms, transport, composition, sampling or lifecycle, then revise related components of the same cause. Optional repeated carriers/decorations that obscure required form, motion or interactions may be merged or removed. Preserve user-specified quantity, style and established properties. Acceptance comes from the original request and governing visual relationships; new aesthetic preferences are not additional tasks.

## Shared design foundation: requirements, identity and key states

User requirements establish what happens, what is affected and the style. Methods help choose within those requirements. Infer behaviour from the spell name and action before choosing visual material. Their ordinary external consequences apply unless explicitly excluded; plentiful appearance text, missing force parameters or a designer's luminous material choice do not cancel actual effects. Supply target scope and initial values as needed. Explicit purely visual exceptions take priority without widening other exclusions. If both name and action concern only self-form, do not invent external forces merely because the material looks solid, heavy or sweeps space. Cinematic quality can also be flat, uniform, quiet and regular through proportion, edges, negative space and rhythm.

Choose the form/material carrying the main action so deformation, colour and interaction share space/time. A continuously deforming body, a body segment moving along a path and a shape replenished by flowing material have different identities. An advancing front does not imply the back should catch up and erase the body; internal motion does not require moving the whole. Distinguish solver references from visible attachment: centres can guide forces, but attachment, exposure and occlusion depend on actual bounds and pose.

Create shared key states from the user's events in one shared state entry. Each records whether the main form exists intact, position reference, main action, focus and physical response. State count/order follows the request. Keep references/structures distinct when the request distinguishes them. Choose transitions between states; components reference them instead of inventing parallel timelines. Dissipation progressively removes existing coverage; the subject must still exist when relaxation, rolling or release happens.

Express intent first through proportion, section, turns, depth overlap and contrasting action. Colour, thickness, lighting and density can be properties of one form without separate parts. Add independent components for actual independent contours/actions/effects and retain explicit structures/counts. Scaling communicates expansion; texture translation communicates surface sliding. Local deformation requires readable relative changes; specular follows orientation and emission follows form/events. Secondary parts support the main action and focus transfers at handoffs.

Resolve artistic relationships before selecting quantities. Control points, sections, endpoint states and transition rules can form a complete construction brief. Coverage must specify which side remains/disappears. Construction maps these relations into shading/sampling without another conflicting state system. Mathematical examples explain methods and need not all appear in design. Check existence, transition direction and common references; if they cancel each other, change the relationship rather than appending a promise of readability. Detail, parts, formulas and report length do not measure quality.

The design should reconstruct key poses and hierarchy: scale/connections, local start/middle/end and deforming material relationships. Artistic structure is distinct from carriers: patches, points and meshes sampling one structure are not independent artistic parts. Construction may merge designer-chosen repetition while preserving user counts, independent structures, style, motion and coverage. System partition and sampling algorithms are implementation choices, not extra acceptance constraints.

Choose envelope, width and thickness from intent, affected objects and action space. Make the main action/focus readable at normal distance, with medium-scale substance. Expand actions and retain enough visible surface; overall bounds cannot stand in for a readable core, and thickness must not swallow direction/connections. Important changes need visible duration and spatial differences. Uniform, flat and rigid styles retain their own order. Define linear, area and volume ratios distinctly; assign main scale, displacement speed and event times once, deriving other values from shared relationships without unnecessary components or timelines.
