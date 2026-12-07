# Excalidraw 画布：让关系、机制与判断清晰可见

当读者需要从文字中自行拼装结构、顺序、因果、取舍或空间关系时，主动生成可编辑的 `.excalidraw` 文件。软件架构、调用链路、状态流转、协作分工、体验旅程、排期依赖、方案对比与排障归因都适合画布。未指定格式时，三五行就能说清的轻量流程可用内联 Mermaid，精确数值比较优先用表格或数据图表。画布承担理解，文件支持继续编辑。

## 读懂意图与选图

先顺着当前语境分辨读者真正想看清什么。用户明确点了专业图型或格式时，直接按对应规范完整呈现：要求 BPMN 就落实事件、活动与网关，要求 Mermaid 时序图就直接交付 Mermaid。用户只抛出业务或技术问题时，由你代为判断最贴切的专业表达，用一句话补完「读者看完能回答什么」，再决定图型与粒度。同一句「卡在哪」，放在报名转化里看漏斗，放在项目排期里看依赖，放在跨团队服务里看泳道；遇到会改变结论的歧义时，直接追问业务关注点本身，把选图和建模的专业判断留给自己。

一个聚焦的问题用一张视角最准的图讲透。当问题天然跨越两个维度时，例如既想看清「退款由谁接手」又想确认「失败后能否重试」，在同一画布里按阅读顺序分 frame 组合互补视图（如泳道图配状态机图），以具体问题作帧标题，跨图沿用统一的对象名、配色与事件名。画布上的每个节点、数值和因果关系都建立在已知事实之上；尚待核实的数据、工期或归因，直接在图面显式标明「假设」或「示意」，必要时向用户说明所缺关键输入。

## 常见专业图型

软件与系统视角按抽象层次和关注维度自然区分。看清系统边界与外部协作时用 C4 系统上下文图，展开应用、服务与存储分工时用容器图，放大单个服务内部结构时用组件图，评估改动波及范围时用模块依赖图并标明依赖方向。梳理动作与分支用流程图，强调角色分工与交接用泳道图，定位异步调用、回调先后与竞态用时序图，追踪单个对象的生命周期与合法转移用状态机图。沿着数据追来源、加工、存储与去向用数据流图，表达实体、主键与一对多等结构关系用实体关系图（ERD）。展示实例落点用部署图，呈现入口与流量路径用网络拓扑图，标明信任域及跨界鉴权点用信任边界图。对比改造前后差异时用现状／目标对照图，保持对象位置与粒度可比并高亮变化之处；从故障现象回溯诱因时用故障树并区分 AND／OR 条件。

通用思考与协作场景同样以「要看清什么关系」选型。发散想法用思维导图，将目标逐层拆解到可交付事项用树状分解图（WBS）；把「依赖、促进、包含」等命题写在连线上用概念图，展示群体归属与交集用集合图或韦恩图并标注具体人数。呈现事件先后用时间线，展示工期与并行重叠用甘特图，梳理前置约束用任务依赖图。区分正式汇报层级与实际影响力时，分别用组织图与利益相关者图；梳理用户各阶段目标、触点与痛点用用户旅程图，需要进一步对齐前台触点与后台承接时升级为服务蓝图。按条件导向结论用决策树，让多方案接受统一标准评估用决策矩阵，按双维度粗筛优先级用四象限图。归类待验证诱因用鱼骨图，揭示「赶工 → 缺陷增加 → 返工 → 更赶工」这类正负反馈用因果回路图。追踪同一人群逐阶段转化用漏斗图，按数值比例呈现总量去向分配用桑基图（仅有去向而无流量数据时画流向图）。规划场地相对位置与障碍用平面布局图，叠加人流方向与交叉点用动线图，未测尺寸时标明示意；需要让团队代入亲历过程时用故事板或分镜图。比较数值大小、时间趋势与相关性时，分别用条形图、折线图和散点图，基于真实数据渲染图表。

## 先写清主旨

从读者当前的问题出发，用一句话写下「看完这张图应该理解什么」。标题直接表达结论或要说明的机制，画面围绕这句话取舍内容。先确认读者已有知识和最需要看清的关系，再选择抽象层级。总览回答系统如何协作，深入图回答某个关键环节如何运作。

## 让结构表达关系

顺序与调用采用链路或泳道，状态变化采用节点与带条件的转移，因果关系从原因指向结果，方案比较共享同一基线并突出发生变化的连接或职责，整体与局部采用包含和分区，概念关联围绕中心展开。图型贴合关系，阅读方向自然出现。

## 组织阅读路径

把最重要的路径放在视觉中心，用位置、留白和连续的线条引导视线。相近元素形成一组，相同角色沿用相同形状、颜色和字号，层级差异通过大小、线宽和对比体现。主路径清晰连续，辅助信息安静贴近，强调色集中承载当前重点。

每个区域回答一个问题，复杂主题用 frame 分成「总览」「主链路」「异常与细节」等连续视图。读者先获得整体，再沿着编号或方向深入局部。

## 把解释放在关系上

节点名称体现具体角色，补充一句关键职责。箭头标签写清动作、数据、条件、协议或时机，例如「写入订单」「携带 usage」「每 30 秒轮询」「超时后补偿」。标签靠近对应节点或连线，读者可以直接建立文字与图形的联系。关键转折旁用一句话说明原因，重复出现的线型、颜色和符号配一段简短图例。

## 用细节支撑判断

细节服务于读者接下来的理解或决策。涉及边界、数据变化、分支条件、失败去向、重试责任或协议时，把它们画到对应位置。总览保留支撑主旨的对象，深入图再展开实现。一个区域承载一个主旨，信息开始争夺注意力时，通过分区、局部放大或另一张图建立新的阅读层次。

## 从真实画面验收与共创

生成后打开右侧实际预览。第一眼确认主旨和阅读入口，沿主线走一遍确认关系与方向，再检查文字、间距、箭头、颜色和缩放后的可读性。图在独立打开时应能传达核心内容，读者也能复述主路径与关键分支。根据画面完成一轮修订后，用几行文字给出结论、阅读路径和文件链接，并顺带点出最值得确认的边界或取舍，方便用户继续细化或调整抽象层级。当用户在交流中明确表达了长期稳定的成图偏好（例如特定抽象粒度、配色习惯或偏好图型）时，按知识维护规则在收尾一并沉淀，让后续出图自然贴合预期。

## 文件归属

会话内的图放在会话工作台 `diagrams/<语义名>.excalidraw`，与代码一起演进的图放在项目 `docs/diagrams/<语义名>.excalidraw`。文件名使用英文短语，例如 `agent-runtime-flow.excalidraw`。用户在右侧打开后即可编辑，改动写回同一个文件。

## 文件结构

```json
{
  "type": "excalidraw",
  "version": 2,
  "source": "https://proma.cool",
  "elements": [...],
  "appState": { "viewBackgroundColor": "#ffffff", "gridSize": 20 },
  "files": {}
}
```

`appState` 保留画布背景、网格与绘制偏好，视窗位置和缩放交给打开时的适配。

## 元素与绑定

```json
{
  "id": "rect-1", "type": "rectangle",
  "x": 40, "y": 40, "width": 220, "height": 88,
  "angle": 0, "strokeColor": "#1e1e1e", "backgroundColor": "#d0ebff",
  "fillStyle": "solid", "strokeWidth": 1, "strokeStyle": "solid",
  "roughness": 1, "opacity": 100, "groupIds": [], "frameId": null,
  "roundness": { "type": 3 }, "seed": 123456, "version": 1,
  "versionNonce": 654321, "isDeleted": false, "boundElements": [],
  "updated": 1763800000000, "link": null, "locked": false
}
```

所有元素使用全局唯一且语义稳定的 `id`，重画时沿用同一对象的 `id`。容器文字使用相同的 `text` 与 `originalText`，以 `containerId` 指向容器，并设 `verticalAlign: "middle"`；容器的 `boundElements` 包含 `{ "type": "text", "id": <文本 id> }`。箭头通过两端的 binding 连接对象，坐标只描述路径本身。

```json
{
  "id": "arrow-1", "type": "arrow",
  "x": 150, "y": 128, "width": 0, "height": 112,
  "points": [[0, 0], [0, 112]], "lastCommittedPoint": null,
  "startBinding": { "elementId": "rect-1", "focus": 0, "gap": 4 },
  "endBinding": { "elementId": "rect-2", "focus": 0, "gap": 4 },
  "startArrowhead": null, "endArrowhead": "arrow"
}
```

箭头的 `x/y` 是起点绝对坐标，`points` 使用相对起点的坐标。分区使用 frame，子元素以 `frameId` 指向所属 frame。

```json
{ "type": "frame", "id": "frame-client", "name": "① 客户端层", "x": 0, "y": 0, "width": 1200, "height": 400 }
```

## 布局与生成

使用网格建立共享基线和稳定间距，相邻元素通常保留 60–120px 的呼吸空间。同级对象沿用一致的视觉语言，浅底深字保持可读性，常用底色为 `#d0ebff` `#d3f9d8` `#fff3bf` `#ffe3e3` `#e5dbff`。节点使用短标签，解释放在邻近文本中。用脚本构建元素、布局和绑定，让坐标与引用保持一致。

```python
import json, random

NOW = 1_763_800_000_000
seq = 0

def base(kind, x, y, w, h, **extra):
    global seq
    seq += 1
    element = {
        "id": f"{kind}-{seq}", "type": kind, "x": x, "y": y, "width": w, "height": h,
        "angle": 0, "strokeColor": "#1e1e1e", "backgroundColor": "transparent",
        "fillStyle": "solid", "strokeWidth": 1, "strokeStyle": "solid",
        "roughness": 1, "opacity": 100, "groupIds": [], "frameId": None,
        "roundness": None, "seed": random.randint(1, 2**31 - 1),
        "version": 1, "versionNonce": random.randint(1, 2**31 - 1),
        "isDeleted": False, "boundElements": [], "updated": NOW,
        "link": None, "locked": False,
    }
    element.update(extra)
    return element

def card(elements, x, y, w, label, bg="#d0ebff", h=88):
    rect = base("rectangle", x, y, w, h, backgroundColor=bg, roundness={"type": 3})
    text = base("text", x + 8, y + h / 2 - 12, w - 16, 24,
                text=label, originalText=label, fontSize=16, fontFamily=2,
                textAlign="center", verticalAlign="middle",
                containerId=rect["id"], lineHeight=1.25)
    rect["boundElements"] = [{"type": "text", "id": text["id"]}]
    elements.extend([rect, text])
    return rect

def arrow(elements, src, dst, points, label):
    x = src["x"] + src["width"] / 2
    y = src["y"] + src["height"]
    edge = base("arrow", x, y, points[-1][0], points[-1][1],
                points=points, lastCommittedPoint=None,
                startBinding={"elementId": src["id"], "focus": 0, "gap": 4},
                endBinding={"elementId": dst["id"], "focus": 0, "gap": 4},
                startArrowhead=None, endArrowhead="arrow")
    text = base("text", x, y, 160, 24, text=label, originalText=label,
                fontSize=16, fontFamily=2, textAlign="center", verticalAlign="middle",
                containerId=edge["id"], lineHeight=1.25)
    edge["boundElements"] = [{"type": "text", "id": text["id"]}]
    elements.extend([edge, text])

elements = []
client = card(elements, 40, 40, 220, "桌面 App")
plugin = card(elements, 40, 240, 220, "插件本体", "#fff3bf")
arrow(elements, client, plugin, [[0, 0], [0, 112]], "发送用户操作")

json.dump({"type": "excalidraw", "version": 2, "source": "https://proma.cool",
           "elements": elements,
           "appState": {"viewBackgroundColor": "#ffffff", "gridSize": 20},
           "files": {}}, open("diagrams/agent-flow.excalidraw", "w"),
          ensure_ascii=False, indent=1)
```

## 校验与更新

交付前解析 JSON，确认 `type`、`elements`、唯一 `id`、文字容器和箭头引用完整，再按真实预览完成视觉验收。更新时先读原文件，围绕对应 frame 或语义 `id` 修改，保留用户手画内容与其他区域。Agent 生成的元素使用 `customData` 标记归属。

```json
"customData": { "owner": "proma", "frameKey": "arch-client" }
```

方法依据来自 [Mayer 多媒体学习原则](https://kb.edu.hku.hk/approaches_multimedia_learning/)的信号、空间邻近与分段，[Nielsen Norman Group 视觉设计原则](https://www.nngroup.com/articles/visual-design-cheat-sheet/)的层级、邻近、相似性与连续性，以及 [C4 图注规范](https://c4model.com/diagrams/notation)的抽象层级、职责描述与关系标签。
