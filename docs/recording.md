<!-- lang:zh-CN -->
# 记录与证据

[English](#recording-and-evidence) · 中文

程序 v4、浏览器录制 v3、Agent 取证报告是不同格式。记录用于审查与重新执行，不是完整模拟快照。

## 一份实验的原件

命令行实验保存在 `.local/experiments/agent-<时间戳>/`；网页生成的请求、结果和 `experiment-…-agent/` 日志也位于 `.local/experiments/`。原始提示、输入、响应、工具提交、失败和用量采用排他创建，不覆盖原件。

源码由首版全文及后续行补丁、前后哈希和修改理由重建。候选是宿主对模型函数体的确定性拼装，不冒充单次原始模型回答。每次实际修改后使用新源码重新运行并取证。

## 证据能证明什么

| 记录 | 含义与限制 |
| --- | --- |
| 玩家 PNG | 当前 `player-view-v3` 下的真实渲染；包含源码、场景、请求/实际时间与相机身份 |
| 诊断 PNG | 特写、系统隔离或隐藏物体后的辅助观察，不能替代普通玩家图 |
| `stepFacts` | 固定步上的位置、生命和有限性；不表示步内完整轨迹或连续路程 |
| `sceneMotion` | 采样初末及中间状态变化；采样之间发生的事件可能遗漏 |
| `renderResources` | 实际材质、纹理元数据、批次与环境；请求材质不一定等于最终批次材质 |
| 物理查询与命中 | 源程序实际调用所产生的事实；没有事件不单独证明没有视觉接触 |

运动判断使用同一次运行的时序；不能把不同随机重放拼成一段动作。布局初态不包含完整刚体速度、姿态或 JS 闭包。场景有限性按已采集初态、采样与结束状态核验，不声称覆盖一切未观察过程。

模型可按 ID 和 JSON Pointer 查询 `decoded-evidence-v1` 视图。系统基线与 JSON Patch 压缩只改变表示，不截断原件。图片按像素内容复用，仍保留每次观察的身份；服务端图片 ID 复用减少上传字节，不代表免除视觉输入 token。

## 取消、重放与删除

成功、失败或取消后的候选库共用一个读取器。取消/失败只恢复完整 v4 程序，明确标为未通过验收，不自动运行；补丁尾部不完整时保留上一个完整版本。指定版本的验证严格核对哈希。

“再次释放”执行保存的程序，不调用模型。实验台使用当前布局和指向重建；小游戏保留连续世界的物体状态和时钟。招式列表删除只写移除标记，保留实验原件。含旧 `trial` 请求字段的档案不进入当前候选库。

浏览器逐帧摘要交给 Worker 分块写入 IndexedDB；确认写入后释放主线程缓冲，失败时保留内存副本。服务端逐帧检查上传顺序，完整上传后原子替换记录，失败/取消不破坏旧文件。

## 耗时、费用与性能

墙钟耗时包含模型和本地验证等待，并行调用不能相加当作实际等待。输入、输出与总 token 使用服务端回报；缓存输入和推理输出是子集，不重复加总。失败、纠错和上游截断也计入已回报用量，缺失回报保持未知。恢复实验需要同时查看原段和续段账目。

物理、粒子模拟和渲染主要在浏览器主线程；Worker 只处理记录。共享代码与渲染批次不免除粒子、几何和透明覆盖的成本。无头 Chromium 的 SwiftShader 结果只证明该验证环境下的表现，不作为真实 GPU 帧率承诺。

验证命令与本地环境要求见 [README](../README.md)。

<!-- lang:en -->
# Recording and evidence

English · [中文](#记录与证据)

Program v4, browser recording v3 and Agent evidence reports are different formats. Records support inspection and re-execution; they are not complete simulation snapshots.

## Original experiment artifacts

CLI experiments are stored in `.local/experiments/agent-<timestamp>/`. Web requests, results and `experiment-…-agent/` journals also live under `.local/experiments/`. Original prompts, inputs, responses, tool submissions, failures and usage use exclusive creation and never overwrite originals.

Source can be reconstructed from the initial full text, subsequent line patches, before/after hashes and change reasons. A candidate is the host's deterministic assembly of model-authored function bodies, not a claimed single raw model response. Every actual change is executed again to obtain new evidence.

## What evidence establishes

| Record | Meaning and limits |
| --- | --- |
| Player PNG | Actual rendering under `player-view-v3`, identifying source, scene, requested/actual time and camera |
| Diagnostic PNG | Close-up, system isolation or hidden-object observation; never a substitute for a normal player image |
| `stepFacts` | Fixed-step position, health and finiteness, not complete trajectories or distance travelled within a step |
| `sceneMotion` | Changes between initial, intermediate and final samples; events between samples can be missed |
| `renderResources` | Actual materials, texture metadata, batches and environment; requested material may differ from effective batch material |
| Queries and hits | Facts produced by actual source calls; missing events alone do not prove absence of visible contact |

Motion is assessed within one run. Different random replays cannot be stitched into a continuous action. Layout initial conditions do not include all rigid-body velocities, orientations or JavaScript closures. Scene finiteness is checked against collected initial, sampled and final states, without claiming coverage of unobserved intervals.

Models can query the `decoded-evidence-v1` view by ID and JSON Pointer. System baselines and JSON Patch compression change representation without truncating originals. Pixel content can be reused while each observation retains its identity. Reusing server image IDs reduces upload bytes, not necessarily vision input tokens.

## Cancellation, replay and removal

Successful, failed and cancelled runs use one candidate reader. Recovery after cancellation or failure restores only complete v4 programs, labels them as unaccepted and does not run them automatically. An incomplete patch tail leaves the previous complete version intact. Verification of a specified version checks its hash strictly.

Cast again executes saved code without calling the model. The workbench reconstructs the spell with the current layout and target; the game retains object state and time in its continuous world. Removing a library entry writes a removal marker while preserving original experiments. Archives with the obsolete `trial` request field are excluded from the current library.

Browser frame summaries are chunked into IndexedDB by a Worker. Confirmed writes release main-thread buffers; failures retain data in memory. The server validates chunk order and replaces the recording atomically after a complete upload. Failed or cancelled uploads do not damage the previous file.

## Time, cost and performance

Wall-clock time includes model and local verification waits. Parallel durations must not be added as actual waiting time. Input, output and total tokens use provider reports; cached input and reasoning output are subsets, not additional totals. Reported usage includes failures, submission repairs and upstream truncations. Missing reports remain unknown. Resumed experiments require both original and continuation accounts.

Physics, particle simulation and rendering primarily run on the browser main thread; the Worker handles recording only. Shared code and render batches do not remove particle, geometry or transparent-overdraw costs. Headless Chromium with SwiftShader establishes behaviour in that environment, not real-GPU frame-rate guarantees.

Interface language changes never rewrite stored prompts, source, model responses or evidence. See [README](../README.md) for verification commands and environment requirements.
