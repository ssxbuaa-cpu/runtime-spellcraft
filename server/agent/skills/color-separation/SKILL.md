<!-- lang:zh-CN -->
# 颜色与主形分离

适用于颜色在合成时发白、主要曲面被光层淹没、或请求材质与实际画面不一致。遇到这些问题应实际执行对照，避免只阅读方法或反复猜改 RGB。它诊断已有实现或制作期的小型原生 v4 探针；制作和完整评审均可使用。形态、颜色、运动、混合风格与修复取舍服从用户要求和已定设计。

## 调用

方法查询使用当前阶段的 `read`，选择 `references:["skill:color-separation"]`。实际诊断调用 `submit_build_code_skill_diagnose` 或 `submit_review_skill_diagnose`，参数为 `summary` 和 `skill`，不重复提交 `verdict`。已知方法直接 diagnose。purpose、observation、program、systems 都直接放在 skill 下，没有 experiment 包装。优先省略 program 复用当前源码；也可在 `skill.program` 填 `{"draftHash":"当前 code.hash 原值"}`。确需隔离独立机制时才提交完整 v4 program。复用已保存诊断条件统一调用 `experiment:{repeat:[结果id]}`，不另设复测工具。

完整工具参数示例（省略 program，执行当前已保存源码）：

```json
{
  "summary": "对照当前效果、背景及系统，检查颜色来源",
  "skill": {
    "id": "color-separation",
    "operation": "diagnose",
    "purpose": "检查主色在合成后是否被覆盖",
    "observation": {
      "samples": [{"time":0.5,"camera":{"position":[8,6,10],"target":[0,1,0],"relativeTo":"world"},"reason":"主形与光层同时出现"}]
    },
    "systems": []
  }
}
```


显式独立 `program` 使用实际 v4 程序结构：version:4、name、source 和可选 config。读取运行接口确认函数体返回值和注入的 Q/THREE/shared/own/config/world/RAPIER。`draftHash` 引用严格核对当前版本，完整评审沿用当前程序配置，不混入另一份 source/config。`systems` 是真实 `system.index`，未知时省略或用 `[]` 获取完整图与系统事实，再按结果选择。旧编号不代表新版系统。samples 不附 diagnostic，技能自动生成对照；需要 replay 时放在 `skill.observation.replay`。每个时刻包含完整合成、隐藏所有招式的宿主背景、所选系统逐个隔离，共用一次模拟；拍图不推进物理或行为。

## 诊断、定位、修复、复测

1. 明确用户期望的主色和需要读清的主形。选择能同时看到主形及怀疑覆盖层的时刻/相机；首次未知系统身份时先运行发现。完整图负责症状，背景图排除常驻宿主物体，隔离图负责分离贡献。
2. 对照 `diagnosis.measurements` 的图片、时间、相机和源码哈希。读实际 `materialFacts`：requestedMaterial 是请求材质 id；effectiveMaterials 是 Quarks 实际批次材质 id 数组。它们引用同一结果 `renderResources.materials` 中的唯一记录，按 id 读取 properties/textures/uniforms，不重复嵌入每帧；null/空数组表示没有实际记录。粒子 linear RGB/alpha 与材质、纹理、混合、曝光共同影响结果，源码参数不能证明它们最终生效。
3. 若隔离层自身就白，检查其粒子颜色/alpha、实际批次混合、纹理、色调映射和曝光；必要时通过普通 experiment 缩减成一个粒子或简单几何，定位哪一级改变了颜色。若隔离层清楚而合成失去主色，优先检验层覆盖、混合、深度和密度。AdditiveBlending 或 RGB > 1 本身合法，不能直接判错。
4. 写出一个由本次证据支持的原因及预测。用正常 draft/revise 修改当前正式源码，或在下一次小探针中只改变相关因素。可尝试减少遮挡层覆盖/强度、重新分配明暗、修正实际混合参数或颜色空间；选择须保留用户要求和已有物理行为。工具不自动调色、不改变全局相机/曝光替作品过关。
5. 对修订版再次执行 diagnose，保留相同采样时刻、相机、场景和有依据的系统身份。核对实际批次参数变化，并看完整图是否保住主色/轮廓，孤立层是否保留目的；读物理事实确认效果规则未变。若无改善或出现回归，回退该改动，再检验其他原因。
6. 将已运行的函数和参数直接复用到正式实现。保持索引、拓扑、粒子数/覆盖及关键阶段；若正式代码改变这些条件，就重测改变的风险，不能从一个粒子正确外推到重复叠加正确。按原流程在玩家视角验证完整效果。小探针的成功不能替代完整生命周期、运动、碰撞或玩家可读性的证据。

## 证据边界

`pixelStatistics` 描述含背景的全图，不能用它代表主体颜色。`foregroundPixels` 在同一模拟时刻隐藏当前招式系统，按真实 RGB 差异测受影响区域的显示色、色相分布和像素跨度；截图前恢复原可见性。`repeatStable=false` 表示重复渲染不一致，不能当作严格受控像素对照。该区域也包括透明混合、遮挡和稀疏粒子，不是主形分割、材质线性色或世界尺寸；零差异不能证明没有物理作用。这些统计均非美术通过阈值，仍须结合图片。源码修改后的运行相互独立，随机粒子路径不能当作逐像素受控变量。

本工具复用现有系统隔离、实际材质采样和实验台，保持原生 Three/Quarks/Rapier。方法采用元数据发现、按需读取流程和确定性执行工具的组织方式，参考 [Agent Skills](https://www.anthropic.com/research/equipping-agents-for-the-real-world-with-agent-skills)；将常用多步诊断合为有明确输入/输出的工具，参考 [Writing tools for agents](https://www.anthropic.com/engineering/writing-tools-for-agents)。材质参数语义参见 [Three Material](https://threejs.org/docs/pages/Material.html)，实际版本以安装的依赖源码为准。

<!-- lang:en -->
# Colour and main-form separation

Use when composition washes out colour, light layers obscure the main surface, or requested material differs from the actual image. Execute controlled comparisons rather than only reading the method or repeatedly guessing RGB values. This diagnoses an existing implementation or a small native v4 construction probe. Both construction and complete review can use it. Form, colour, motion, blending style and repair tradeoffs remain subject to the request and accepted design.

## Invocation

Read the method through the current stage's `read` with `references:["skill:color-separation"]`. Execute `submit_build_code_skill_diagnose` or `submit_review_skill_diagnose` with `summary` and `skill`, without another `verdict`. If the method is already known, diagnose directly. Put purpose, observation, program and systems directly inside skill, without an experiment wrapper. Prefer omitting program to use current source; `skill.program:{"draftHash":"exact current code.hash"}` is also valid. Supply a complete independent v4 program only to isolate a mechanism. Repeat saved diagnostic conditions with `experiment:{repeat:[resultId]}`, not a separate retest tool.

Complete parameters for running saved source:

```json
{
  "summary": "Compare the full effect, background and individual systems to identify colour contributions",
  "skill": {
    "id": "color-separation",
    "operation": "diagnose",
    "purpose": "Check whether composition obscures the primary colour",
    "observation": {
      "samples": [{"time":0.5,"camera":{"position":[8,6,10],"target":[0,1,0],"relativeTo":"world"},"reason":"Main form and suspected light layer coexist"}]
    },
    "systems": []
  }
}
```

An explicit program uses version:4, name, source and optional config. Read the runtime contract for function-body returns and injected Q/THREE/shared/own/config/world/RAPIER. draftHash must match current source exactly; complete review retains current configuration, without mixing another source/config pair. systems contains actual `system.index` values. If unknown, omit it or use `[]` to obtain full images and system facts first. Old indices do not identify new-version systems. Samples do not include diagnostic; the skill creates controls. Put replay in `skill.observation.replay`. Each time captures full composition, host background with every spell hidden, and each selected isolated system, all in one simulation. Capturing does not advance physics or behaviour.

## Diagnose, locate, repair and retest

1. Identify the requested main colour and readable form. Choose a time/camera showing both the form and suspected covering layers. Discover system identity first if unknown. Full images show symptoms, background images exclude permanent host objects, and isolated images separate contributions.
2. Match images, times, cameras and source hashes in `diagnosis.measurements`. Read actual materialFacts: requestedMaterial is the requested material ID; effectiveMaterials lists actual Quarks batch material IDs. Both reference unique records in `renderResources.materials`; read properties/textures/uniforms there rather than embedding them in every frame. Null/empty values mean no actual record. Particle linear RGB/alpha interacts with materials, textures, blending and exposure; source constants do not establish the effective result.
3. If an isolated layer is already white, inspect particle colour/alpha, effective blending, texture, tone mapping and exposure. An ordinary experiment with one particle/simple geometry can locate the stage changing colour. If isolated layers are clear but composition loses hue, check overlap, blend, depth and density. AdditiveBlending and RGB above 1 are valid, not automatic defects.
4. State an evidence-supported cause and prediction. Use normal draft/revise on formal source, or change only relevant factors in the next probe. Options include reducing covering area/intensity, reallocating light/dark contributions, or fixing actual blend/colour-space parameters. Preserve requested semantics and established physics. This tool does not automatically recolour or change global exposure/camera to pass the work.
5. Diagnose the revision under the same times, camera, scene and justified system identities. Check actual batch changes and inspect whether full images retain hue/contour and isolated layers retain their purpose. Read physics facts for regressions. If it does not improve or regresses, revert that change and investigate another cause.
6. Reuse tested functions/parameters in the formal implementation. Preserve indices, topology, particle count/coverage and key phases; retest any risks changed by formal integration. One correct particle does not establish correct repeated composition. Verify the complete effect in player view through the normal workflow. Probe success does not replace lifecycle, movement, collision or player-readability evidence.

## Evidence limits

pixelStatistics describes the full image including background, not the subject alone. foregroundPixels hides current spell systems at the same simulation time and measures affected display colours, hue distribution and pixel spans from actual RGB differences, restoring visibility afterward. repeatStable=false means repeated rendering differed and the comparison is not strictly controlled. Affected pixels include transparency, occlusion and sparse particles; they are not semantic segmentation, linear material colour or world dimensions. Zero difference does not prove no physical effect. Statistics are not artistic acceptance thresholds; inspect images too. Runs after source changes are independent, so random trajectories cannot serve as pixelwise controlled variables.

The tool reuses existing system isolation, actual material sampling and the native Three/Quarks/Rapier experiment environment. Its discovery/read/execute organization follows [Agent Skills](https://www.anthropic.com/research/equipping-agents-for-the-real-world-with-agent-skills); combining frequent diagnostic steps into a tool with explicit inputs/outputs follows [Writing tools for agents](https://www.anthropic.com/engineering/writing-tools-for-agents). See [Three Material](https://threejs.org/docs/pages/Material.html) for material semantics; installed source determines the actual version.
