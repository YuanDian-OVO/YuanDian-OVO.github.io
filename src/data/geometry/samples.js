/**
 * 内置样题
 * ------------------------------------------------------------
 * 这四道题的 DSL 是项目的原始测试用例，直接内联进来，让页面
 * 在没有任何后端、没有填 Key 的情况下打开就能动起来。
 *
 * 想加新样题：照着结构写一条，dsl 的写法见 README 或者
 * 原项目 geometry-assistant 的识别 prompt。
 */

export const SAMPLES = [
  {
    id: "p2",
    title: "正方形中PE+PC最小值",
    problemType: "extremum",
    given: ["正方形ABCD边长为2", "E是BC的中点", "P是对角线BD上的动点"],
    goal: "求PE+PC的最小值，并说明P的位置",
    note: "正方形ABCD边长2，E为BC中点，P在BD上运动，求PE+PC最小值及P位置（作C关于BD的对称点A，最小值即AE=√5，P为AE与BD交点）。",
    dsl: {"points":[{"id":"A","kind":"fixed","x":0,"y":2},{"id":"B","kind":"fixed","x":0,"y":0},{"id":"C","kind":"fixed","x":2,"y":0},{"id":"D","kind":"fixed","x":2,"y":2},{"id":"E","kind":"follower","def":"midpoint(B,C)"},{"id":"P","kind":"driver","on":"BD","from":"B","speed":1,"param":0}],"segments":[{"a":"A","b":"B","style":"base"},{"a":"B","c":"C","style":"base"},{"a":"C","b":"D","style":"base"},{"a":"D","b":"A","style":"base"},{"a":"B","b":"D","style":"base"},{"a":"P","b":"E","style":"highlight"},{"a":"P","b":"C","style":"highlight"},{"a":"B","b":"E","style":"aux"}],"circles":[],"polygons":[],"rightAngles":[["A","B","C"]],"perpendiculars":[],"parallels":[],"equalMarks":[{"a":"B","b":"E"},{"a":"E","b":"C"}],"measures":[],"objective":{"type":"min","expr":"len(P,E)+len(P,C)"},"domain":{"t":[0,2.828]}},
  },
  {
    id: "p3",
    title: "圆中弦AB所对圆周角",
    problemType: "value",
    given: ["⊙O 的半径为 2", "弦 AB = 2√3", "P 是圆上异于 A、B 的动点"],
    goal: "求 ∠APB 的度数",
    note: "已知⊙O半径2、弦AB=2√3，P为圆上动点，求∠APB的度数（弦AB所对圆周角为60°或120°）。",
    dsl: {"points":[{"id":"O","kind":"fixed","x":0,"y":0},{"id":"A","kind":"fixed","x":-1.732,"y":1},{"id":"B","kind":"fixed","x":1.732,"y":1},{"id":"P","kind":"driver","onCircle":{"o":"O","through":"A"},"param":0,"deg0":90}],"segments":[{"a":"A","b":"B","style":"base"},{"a":"P","b":"A","style":"highlight"},{"a":"P","b":"B","style":"highlight"},{"a":"O","b":"A","style":"aux"},{"a":"O","b":"B","style":"aux"}],"circles":[{"o":"O","through":"A"}],"polygons":[],"rightAngles":[],"perpendiculars":[],"parallels":[],"equalMarks":[],"measures":[],"objective":{"type":"value","expr":"angle(A,P,B)"},"domain":{"t":[0,360]}},
  },
  {
    id: "p5",
    title: "矩形CEDF中EF的最小值",
    problemType: "extremum",
    given: ["Rt△ABC中，∠C=90°", "AC=3，BC=4", "矩形CEDF的顶点E在CA上，F在CB上，D在斜边AB上"],
    goal: "求EF的最小值",
    note: "D在斜边AB上运动，E、F分别为D到CA、CB的垂足，求矩形CEDF对角线EF的最小值。",
    dsl: {"points":[{"id":"C","kind":"fixed","x":0,"y":0},{"id":"A","kind":"fixed","x":0,"y":3},{"id":"B","kind":"fixed","x":4,"y":0},{"id":"D","kind":"driver","on":"AB","from":"A","speed":1,"param":0},{"id":"E","kind":"follower","def":"foot(D,C,A)"},{"id":"F","kind":"follower","def":"foot(D,C,B)"}],"segments":[{"a":"A","b":"B","style":"base"},{"a":"B","c":"C","style":"base"},{"a":"C","b":"A","style":"base"},{"a":"C","b":"E","style":"base"},{"a":"C","b":"F","style":"base"},{"a":"E","b":"D","style":"base"},{"a":"F","b":"D","style":"base"},{"a":"E","b":"F","style":"highlight"}],"circles":[],"polygons":[{"points":["C","E","D","F"],"fill":"rgba(14,165,233,.16)","stroke":"#0ea5e9"}],"rightAngles":[["C","A","B"],["C","E","D"],["C","F","D"]],"perpendiculars":[],"parallels":[],"equalMarks":[],"measures":[],"objective":{"type":"min","expr":"len(E,F)"},"domain":{"t":[0,5]}},
  },
  {
    id: "p6",
    title: "矩形中动点三角形面积最大值",
    problemType: "extremum",
    given: ["矩形 ABCD 中 AB=6，BC=4", "点 P 从 A 出发沿 AB 向 B 以每秒 1 个单位运动", "点 Q 从 B 出发沿 BC 向 C 以每秒 1 个单位运动", "P、Q 同时出发，运动时间为 t 秒"],
    goal: "求 △PBQ 面积的最大值",
    note: "矩形 ABCD 中 AB=6、BC=4，P 从 A 沿 AB、Q 从 B 沿 BC 同时以每秒 1 单位运动，求 △PBQ 面积的最大值。",
    dsl: {"points":[{"id":"A","kind":"fixed","x":0,"y":0},{"id":"B","kind":"fixed","x":6,"y":0},{"id":"C","kind":"fixed","x":6,"y":4},{"id":"D","kind":"fixed","x":0,"y":4},{"id":"P","kind":"driver","on":"AB","from":"A","speed":1,"param":0,"varName":"t"},{"id":"Q","kind":"driver","on":"BC","from":"B","speed":1,"param":0,"varName":"t"}],"segments":[{"a":"A","b":"B","style":"base"},{"a":"B","b":"C","style":"base"},{"a":"C","b":"D","style":"base"},{"a":"D","b":"A","style":"base"},{"a":"P","b":"B","style":"highlight"},{"a":"B","b":"Q","style":"highlight"},{"a":"P","b":"Q","style":"aux"}],"polygons":[{"points":["P","B","Q"],"fill":"rgba(14,165,233,.16)","stroke":"#0ea5e9"}],"rightAngles":[["A","B","C"],["B","C","D"],["C","D","A"],["D","A","B"]],"objective":{"type":"max","expr":"area(P,B,Q)"},"domain":{"t":[0,4]},"_linked":true},
  },
];

export const SAMPLES_BY_ID = Object.fromEntries(SAMPLES.map((s) => [s.id, s]));
