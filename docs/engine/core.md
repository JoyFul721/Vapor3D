# Core

## 初始化

![初始化](/blocks/vapor3D_gl_Init.svg)

接管 Scratch 舞台自身的 WebGL2 上下文，不创建额外的画布。之后所有 Vapor3D 的绘制都会在 Scratch 每次重绘舞台时、先于精灵被合成到同一张画布上。

::: warning 需要 WebGL2
Vapor3D 依赖 VAO、实例化绘制、浮点纹理等 WebGL2 特性。如果当前环境只提供了 WebGL1 上下文，`Core.init` 会直接报错。
:::

## 重置资源

![重置资源](/blocks/vapor3D_gl_ResetResources.svg)

销毁并清理 Registry 中所有资源，同时丢弃已录制的帧。

## 开始帧

显式开始一个新的帧段。放在重复循环的开头时，每一轮循环都会成为一个独立帧段，循环结束后只有最后一轮会被 GPU 实际执行。不写也没关系，`Core.present` 和每次 VM 帧都会自动划分帧段。

## 提交帧

![提交帧](/blocks/vapor3D_gl_Present.svg)

结束当前帧段并提交。Vapor3D 会把这一帧所有操作录制到指令栈。

- 同一个 VM 帧内即使循环执行了很多遍，GPU 也只执行最后提交的那一帧；
- 如果新帧和上一帧完全一致，不会触发重绘，静态场景几乎不消耗 GPU；
- 深度缓冲和模板缓冲不会被自动清除，需要在每帧绘制前用 `gl.clear` 自行清理（颜色缓冲会被 Scratch 按舞台背景色清除）。

::: tip 不再需要「等待 0 秒」
绘制指令由 Vapor3D 统一录制并在宿主渲染循环中重放。
:::

## Gandi 图层管理

当在 Gandi 启用拓展图层管理后，可以使用相关积木。
这些积木位于 Vapor3D 工具箱的独立「Gandi Layers」分类。
用 `create 3D layer [World] in level [3D] priority [0]` 可以创建舞台图层。层级留空时使用 Gandi 当前的默认层级。用 `move 3D layer` 可以调整层级和层级内的优先级，排序规则由图层管理决定。

每帧先执行 `Core.updateLayer` 同步画布尺寸，再绘制到屏幕缓冲区，最后执行 `present screen frame to 3D layer [World]`。使用离屏 FBO 时，先将结果绘制到屏幕缓冲区。每个命名图层保留其最近提交的画面，可以分别渲染和提交。提交会把画布内容传到舞台渲染器的 WebGL 纹理。

创建第一个管理图层时会隐藏独立画布，销毁最后一个图层或重置资源时会恢复独立画布。

### 如何降低图层提交开销？

- 单个动态 3D 图层可用 `present latest screen frame when 3D layer … is drawn`。Gandi 请求图层纹理时才上传，期间多次提交会合并成一次。其读取届时屏幕缓冲区里的最新画面，适用于同一相机和同一输出图层。需要在同一舞台帧内保存不同相机画面、保留某一时刻的快照或立即共享画面时，使用 `present screen frame`。
- 当画面只在场景或状态改变时刷新，用 `present screen frame … if revision … changed` 提交。由作品在画面改变时更新版本号，版本号相同的重复调用会复用上一帧。可在 `Core.updateLayer` 之后，用 `does 3D layer … need frame for revision …?` 跳过整次 3D 绘制。分辨率改变后会请求一帧新尺寸的画面。
- 用 `present screen region` 更新静止背景上的局部变化。坐标以渲染画布的左上角为原点，使用渲染像素。提交范围须覆盖本次所有变化，包括物体移动前后的位置。第一次提交或尺寸变化时会提交完整画面。支持局部上传的宿主会保留区域外原有像素，WebGL 1 宿主使用整帧上传。
- 用 `share current 3D frame from layer` 让两个已创建图层显示同一份快照。接收层直接使用同一张舞台纹理。两个图层仍可分别排序和更新。来源层再次提交时，接收层会保留旧快照，直到再次共享或提交新画面。

## GL States

WebGL2 基础状态控制积木。

### 清除缓冲区

![清除缓冲区](/blocks/vapor3D_gl_Clear.svg)

清除指定缓冲区，支持颜色、深度和模板缓冲区。

| 参数 | 说明 |
|---|---|
| BIT | 需要清除的缓冲区 |

### 设置清除颜色

![设置清除颜色](/blocks/vapor3D_gl_SetClearColor.svg)

设置颜色缓冲区的清除颜色。

| 参数 | 说明 |
|---|---|
| R / G / B / A | RGBA 颜色分量，范围为 0.0～1.0 |

### 启用 / 禁用状态

![启用状态](/blocks/vapor3D_ST_Enable.svg)
![禁用状态](/blocks/vapor3D_ST_Disable.svg)

启用或禁用指定的 WebGL 状态，例如深度测试、混合、面剔除和模板测试。

| 参数 | 说明 |
|---|---|
| CAP | 需要启用或禁用的状态 |

### 面剔除

![面剔除](/blocks/vapor3D_ST_CullFace.svg)

设置面剔除模式，决定绘制时剔除哪些面。

| 参数 | 说明 |
|---|---|
| MODE | FRONT、BACK 或 FRONT_AND_BACK |

### 颜色写入掩码

![颜色写入掩码](/blocks/vapor3D_ST_ColorMask.svg)

控制是否允许向颜色缓冲区写入颜色。该积木统一控制 RGBA 四个通道。

| 参数 | 说明 |
|---|---|
| STATE | 是否允许颜色写入 |

### 混合函数

![混合函数](/blocks/vapor3D_ST_BlendFuncSeparate.svg)

分别设置 RGB 和 Alpha 通道的源因子与目标因子，用于控制颜色混合方式。

| 参数 | 说明 |
|---|---|
| SRGB | RGB 源因子 |
| DRGB | RGB 目标因子 |
| SA | Alpha 源因子 |
| DA | Alpha 目标因子 |

### 深度写入掩码

![深度写入掩码](/blocks/vapor3D_ST_DepthMask.svg)

控制是否允许向深度缓冲区写入深度值。

| 参数 | 说明 |
|---|---|
| STATE | 是否允许深度写入 |

### 深度测试函数

![深度测试函数](/blocks/vapor3D_ST_DepthFunc.svg)

设置深度测试的比较函数。

| 参数 | 说明 |
|---|---|
| FUNC | 深度比较方式，如 LESS、LEQUAL、GREATER、ALWAYS 等 |

### 模板写入掩码

![模板写入掩码](/blocks/vapor3D_ST_StencilMask.svg)

设置模板缓冲区的写入掩码。

| 参数 | 说明 |
|---|---|
| MASK | 模板写入掩码 |

### 模板测试操作

![模板测试操作](/blocks/vapor3D_ST_StencilOp.svg)

设置模板测试失败、深度测试失败和深度测试通过时执行的操作。

| 参数 | 说明 |
|---|---|
| FACE | 指定应用操作的面 |
| SF | 模板测试失败时的操作 |
| DF | 模板测试通过、深度测试失败时的操作 |
| DP | 模板测试和深度测试均通过时的操作 |

### 模板测试函数

![模板测试函数](/blocks/vapor3D_ST_StencilFunc.svg)

设置模板测试的比较条件。

| 参数 | 说明 |
|---|---|
| FACE | 指定应用测试的面 |
| FUNC | 模板比较函数 |
| REF | 比较参考值 |
| MASK | 比较掩码 |
