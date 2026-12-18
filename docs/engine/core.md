# Core

## 初始化

![初始化](/blocks/vapor3D_gl_Init.svg)

`Core.init`：接管 Scratch 舞台的 WebGL2 上下文，不额外创建画布。Vapor3D 的绘制在 Scratch 重绘舞台时先于精灵合成到同一画布。在 Gandi 启用着色器 / 后处理时，Vapor3D 会绘制进其舞台离屏缓冲，与后处理、精灵合成保持同一顺序。

::: warning 需要 WebGL2
Vapor3D 依赖 VAO、实例化绘制、浮点纹理等 WebGL2 特性，只有 WebGL1 上下文时会直接报错。
:::

同时安装渲染钩子（FrameHook），只需在开始时调用一次。

## 渲染帧

![渲染帧](/blocks/vapor3D_gl_Frame.svg)

`Core.frame` 是带分支的积木，用来**圈定一个完整的渲染帧**：

- **进入**：开始录制新的帧段；
- **离开**：结束并提交该帧段；
- **内部**：绘制与状态操作被整体录制为**一个可重放的指令单元**。

### 为什么需要它

不使用 `Core.frame` 时，Vapor3D 每个 VM 步结束时自动提交一帧。以下情况会出问题：

- **延迟渲染 / 多 Pass**：几何 Pass 与合成 Pass 落在不同 VM 步时会被拆成两帧重放，出现半帧或闪烁；
- **一帧多相机 / 多输出**：自动分帧无法在单步内产出多帧。

`Core.frame` 是**独占帧作用域**：进入后宿主渲染循环不再自动提交，帧边界由它自己决定。多 Pass 场景请把整条 Pass 链放进同一个 `Core.frame`。

::: tip 默认行为不变
不使用 `Core.frame` 时行为不变：每个脚本步出一帧，FPS 循环会持续渲染。
:::

::: tip 独占帧只在单个 VM 步内有效
内部有让出积木（如「等待 1 秒」）时，该步结束会自动解除独占并提交一帧。
:::

### 帧内绘制规则

- 同一帧内循环执行多次，GPU 只执行最后提交的那一帧；
- 深度 / 模板缓冲不会自动清除，需在绘制前用 `gl.clear` 清理（颜色缓冲由 Scratch 按舞台背景清除）。

::: tip 无需「等待 0 秒」
绘制指令由 Vapor3D 录制，在宿主渲染循环中重放。
:::

## 画布尺寸

![画布尺寸](/blocks/vapor3D_gl_GetCanvasSize.svg)

`Core.canvas`：读取画布宽 / 高（像素），常用于计算宽高比。

| 参数 | 说明 |
|---|---|
| SIZE | `width` 或 `height` |

## 重置资源

![重置资源](/blocks/vapor3D_gl_ResetResources.svg)

`Core.resetAll`：销毁 Registry 中所有资源、清空所有 Scene、丢弃已录制的帧。

## GL States

WebGL2 基础状态积木，对应同名 API，随帧一同重放。

### 清除缓冲区

![清除缓冲区](/blocks/vapor3D_gl_Clear.svg)

`gl.clear`：清除指定缓冲区。

| 参数 | 说明 |
|---|---|
| BIT | 需要清除的缓冲区：`COLOR_BUFFER_BIT`、`DEPTH_BUFFER_BIT`、`STENCIL_BUFFER_BIT` |

### 设置清除颜色

![设置清除颜色](/blocks/vapor3D_gl_SetClearColor.svg)

`gl.clearColor`：设置颜色缓冲区的清除颜色。

| 参数 | 说明 |
|---|---|
| R / G / B / A | RGBA 颜色分量，范围为 0.0～1.0 |

### 设置清除深度 / 模板值

`gl.clearDepth` 和 `gl.clearStencil` 分别设置清除深度缓冲和模板缓冲时使用的值。

| 积木 | 参数 |
|---|---|
| `gl.clearDepth [DEPTH]` | DEPTH：清除深度值，范围为 0.0～1.0 |
| `gl.clearStencil [STENCIL]` | STENCIL：清除模板值 |

### 设置视口

`gl.viewport`：设置视口。绑定 FBO 不会修改视口，需在绑定后单独设置。

| 参数 | 说明 |
|---|---|
| X / Y | 视口左下角坐标 |
| WIDTH / HEIGHT | 视口宽高 |

### 设置裁剪框

`gl.scissor`：设置裁剪框，需启用 `SCISSOR_TEST`。

| 参数 | 说明 |
|---|---|
| X / Y | 裁剪框左下角坐标 |
| WIDTH / HEIGHT | 裁剪框宽高 |

### 启用 / 禁用状态

![启用状态](/blocks/vapor3D_ST_Enable.svg)
![禁用状态](/blocks/vapor3D_ST_Disable.svg)

`gl.enable` / `gl.disable`：启用或禁用指定的 WebGL 状态。

| 参数 | 说明 |
|---|---|
| CAP | `DEPTH_TEST`、`STENCIL_TEST`、`BLEND`、`CULL_FACE` 等 |

### 面剔除

![面剔除](/blocks/vapor3D_ST_CullFace.svg)

`gl.cullFace`：设置面剔除模式。

| 参数 | 说明 |
|---|---|
| MODE | `FRONT`、`BACK` 或 `FRONT_AND_BACK` |

### 绕序

`gl.frontFace`：设置正面绕序。

| 参数 | 说明 |
|---|---|
| MODE | `CCW` 或 `CW` |

### 颜色写入掩码

`gl.colorMask`：分别控制 RGBA 各通道是否允许写入。

| 参数 | 说明 |
|---|---|
| R / G / B / A | 是否允许对应通道写入（`true` / `false`） |

### 混合函数

![混合函数](/blocks/vapor3D_ST_BlendFuncSeparate.svg)

`gl.blendFuncSeparate`：分别设置 RGB 和 Alpha 通道的源因子与目标因子。

| 参数 | 说明 |
|---|---|
| SRGB | RGB 源因子 |
| DRGB | RGB 目标因子 |
| SA | Alpha 源因子 |
| DA | Alpha 目标因子 |

### 混合方程与常量色

`gl.blendEquation` 为 RGB 和 Alpha 设置相同的混合方程；`gl.blendEquationSeparate` 可分别设置两者。方程支持 `FUNC_ADD`、`FUNC_SUBTRACT`、`FUNC_REVERSE_SUBTRACT`、`MIN` 和 `MAX`。

`gl.blendColor` 设置混合因子中的常量颜色 RGBA，范围为 0.0～1.0。混合因子菜单还提供 `CONSTANT_ALPHA`、`ONE_MINUS_CONSTANT_ALPHA` 和 `SRC_ALPHA_SATURATE`。

### 深度写入掩码

![深度写入掩码](/blocks/vapor3D_ST_DepthMask.svg)

`gl.depthMask`：控制深度缓冲是否可写。

| 参数 | 说明 |
|---|---|
| STATE | 是否允许深度写入 |

### 深度测试函数

![深度测试函数](/blocks/vapor3D_ST_DepthFunc.svg)

`gl.depthFunc`：设置深度测试的比较函数。

| 参数 | 说明 |
|---|---|
| FUNC | `LESS`、`LEQUAL`、`GREATER`、`ALWAYS` 等 |

### 深度范围

`gl.depthRange`：设置深度映射的 near/far 范围。

| 参数 | 说明 |
|---|---|
| NEAR / FAR | 映射到的近端 / 远端深度值 |

### 多边形深度偏移

`gl.polygonOffset`：设置多边形的深度偏移，需启用 `POLYGON_OFFSET_FILL`。

| 参数 | 说明 |
|---|---|
| FACTOR | 深度斜率缩放系数 |
| UNITS | 深度单位倍数 |

### 模板写入掩码

![模板写入掩码](/blocks/vapor3D_ST_StencilMask.svg)

`gl.stencilMask`：设置模板缓冲区的写入掩码。

| 参数 | 说明 |
|---|---|
| MASK | 模板写入掩码 |

### 模板测试操作

![模板测试操作](/blocks/vapor3D_ST_StencilOp.svg)

`gl.stencilOp`：设置模板测试失败、深度测试失败和深度测试通过时执行的操作。

| 参数 | 说明 |
|---|---|
| FACE | 指定应用操作的面 |
| SF | 模板测试失败时的操作 |
| DF | 模板测试通过、深度测试失败时的操作 |
| DP | 模板测试和深度测试均通过时的操作 |

### 模板测试函数

![模板测试函数](/blocks/vapor3D_ST_StencilFunc.svg)

`gl.stencilFunc`：设置模板测试的比较条件。

| 参数 | 说明 |
|---|---|
| FACE | 指定应用测试的面 |
| FUNC | 模板比较函数 |
| REF | 比较参考值 |
| MASK | 比较掩码 |