# 开发与验证说明

本文件面向开发者与自动化 Agent，收录文件结构、运行与验证方式、内部几何优化实现、调试接口和仓库约定。面向用户的功能介绍见 [README.md](../README.md)，深坑与历史决策见 [AGENTS.md](../AGENTS.md) 与 [HANDOFF.md](HANDOFF.md)。

## 目录

- [文件说明](#文件说明)
- [环境要求](#环境要求)
- [运行](#运行)
- [验证](#验证)
- [自动测试](#自动测试)
- [复现与分析](#复现与分析)
- [核心几何优化](#核心几何优化)
- [调试接口(浏览器 Console)](#调试接口浏览器-console)
- [隐私与凭据](#隐私与凭据)
- [技术说明](#技术说明)

## 文件说明

| 文件 | 说明 |
|------|------|
| `球棍模型4.html` | 唯一主文件:几何引擎 + 输入管线(名称/SMILES/分子式异构体/蛋白质名称 PDB/蛋白质 ESMFold)+ 交互建模全功能集(见 README);2/3 号副本已移除,历史版本可在 git 历史中找回 |
| `README.md` | 面向用户的功能介绍(概述、功能特性、程序功能详解、许可证) |
| `playwright-verify.js` | 主验证脚本:加载 4 号页面、触发并采集 33 例自测结果、输出 JSON |
| `verify_regression.js` | 回归总装:33 几何 + 23 π |
| `verify_distort.js` | 大畸变专项:手摆乙醛甲基 H 聚拢(3 档)→一键优化键角恢复+连接保持 |
| `verify_groups_fix.js` | 基团放置回归:9 组 × 4 方位 = 36 场景 |
| `verify_chirality.js` | 手性保持专项(11 项):`__chirality` 接口、完美/随机非理想四取代中心、相邻双手性中心、环上手性中心(含扰动)、顶栏「优化」公共入口、2-丁醇 SMILES 生成→扰动→优化、33 几何、零 console |
| `verify_isomer_condensed.js` | 异构体面板:结构简式转换器电池、真实弹窗(C2H6O)、键线式放大查看器(含 ‹›/←→ 切换、Home/End 首尾、PgUp/PgDn 跳 10、Enter/空格勾选、Ctrl+A 全选、Ctrl+Enter 生成、勾选"生成此分子"、本地画布渲染与缩放回归保护,33 项) |
| `verify_isomer_filter.js` | 异构体候选筛选:分析器电池、峰面积比、官能团/自定义基团数量、真实 UI 筛选/全选/重置/C4H8 数据驱动/筛选内放大切换范围(35 项) |
| `verify_isomer_custom_group.js` | 酚羟基/醇羟基区分 + 自定义 SMILES 基团 + 数量与 R 连接点:查询编译、子结构匹配、小键盘、非法输入、检索前带入、375×667(33 项) |
| `verify_isomer_presearch.js` | 大分子式检索前筛选:候选探测(401/capped)、属性抓取、真实 UI(C₁₂H₁₃N₃O₂ 芳香环筛选 30 个、说明条/继续 30→60、条件带入、Esc/停止/取消、无筛选前 30)、手机 375×667/375×400 不超屏可滚动、C2H6O/C6H6 回归(27 项) |
| `verify_isomer_stereo.js` | 立体异构保留:检索字段(拓扑 SMILES / IsomericSMILES)、同位素过滤、E/Z 与手性 3D 生成、UI 徽标、缩略图/大图、并排生成(13 项) |
| `verify_isomer_stereo_filter.js` | 异构体筛选「考虑立体异构」:合并/拆分、顺反/手性/未指定三类筛选、托盘、全选、大图范围、检索前合并去重、375×667、33 几何(19 项) |
| `verify_protein_pdb.js` | 蛋白质名称 → RCSB PDB:名称库解析、`parsePDB` 过滤(proteinOnly/altLocFirst/hetKeep)、3I40 拉取与羰基双键推断、生成几何(单连通/二硫键/零碰撞/键长)、真实 UI「胰岛素」「溶菌酶」、多肽守卫、二肽由质量闸门拦截、非法 ID、33 几何(24 项) |
| `verify_big_molecule.js` | 大分子路线:质量闸门(合法张力分子放行 / 塌缩分子拒绝并回滚保留原分子 / 多片段 / keepExisting 只记录)、RCSB 化学组分(CLA/CNC/BCD/ACX + UI「叶绿素」)、蛋白 PDB(1HRC/1MBO/2HHB)、大结构视觉降噪(标签/光晕/孤对)、33 几何 + 23 π(24 项) |
| `verify_large_guard.js` | 大分子结构保护(10 项):胰岛素 403 原子基准与保护态、点优化/Shift+O 被跳过且结构不变、大分子左键拖动=旋转视角(无删除图标)、放大后「先选中再拖动」可移动原子、Ctrl+Z 恢复、小分子不触发保护(直拖/优化/删除图标)、33 几何、零 console |
| `verify_history.js` | 撤销/恢复专项(12 项):按钮/图标/布局/初始状态、空栈提示、拖拽/删除/移动/优化/清空/生成的提交点、复合操作恰记一条、键盘微移合并、redo 失效规则、快捷键、位置精确还原 |
| `verify_shell.js` | 三栏外壳:顶栏结构(分子名/撤销/恢复/锁定/视图/优化/补氢/清空/帮助/异构体/生成…)、三栏几何(152 / 中间 / 224)、旧角落控件已删除、手机底部栏与底部抽屉(9 项) |
| `verify_help.js` | 帮助浮层:顶栏 `#btn-help` 打开,四段内容 + Esc 说明,✕ / 点暗背景 / Escape 三种关闭,手机端(8 项) |
| `verify_sidebars.js` | 面板折叠 + 构建库页签:构建台/检查器收起为 44px 轨道、互不影响、键盘 Enter/Space、刷新记忆、基团/元素切换与 BUILD_LIB 记忆、手机抽屉内切换、手机不拉伸、折叠后仍可拖拽(11 项) |
| `verify_layout_move.js` | 布局迁移:抽屉贴右 360px、检查器常驻、断点(≥1100 / 700-899 / ≤699)、抽屉覆盖层行为(8 项) |
| `verify_animations.js` | 浮层开合动画:抽屉滑入滑出、面板列宽过渡、小键盘弹出(关闭瞬时)、异构体面板/大图/帮助/键菜单淡入淡出、快速连点竞态、手机底部抽屉、原生 select 不受影响(12 项) |
| `verify_dropdown_autoclose.js` | 浮层「点击别处收起」:抽屉点画布收起、内部点击保持、开关不被拦截、小键盘联动、手机生成按钮、原生 select 失焦、面板折叠不受影响(11 项) |
| `verify_keypad_ui.js` | 分子式小键盘:19+10 键结构、点键输入与焦点保持、桌面/手机定位、Escape/✕、375×667 与 375×300 防溢出、视口缩放重定位、面板联动、**标题栏拖动(真实鼠标 + CDP 触摸、位置保持/resetPosition/关闭按钮非把手)**、原子库清理回归(14 项) |
| `verify_foolproof.js` | 防呆测试:22 项边界/误操作场景(空状态、非法参数注入、状态机、极端几何、真实鼠标误操作) |
| `verify_lock_pan.js` | 去雾 / 场景平移 / 分子结构锁:无雾气、右键与 Shift+左键平移、锁定开关 UI、锁定后拖动/键菜单/删除/优化/撤销/清空/生成/侧栏拖拽全部被拒、解锁恢复、键菜单与单键旋转自动退出、刷新保持锁定、触摸端点键、零 console(27 项) |
| `verify_bond_dismiss_toggle.js` | 键菜单/旋转点别处退出 + 视图开关整行可点:6 个开关行各 5 点位单击恰好翻转一次且 API 同步、π 关闭禁用并提示、菜单在空白/顶栏/检查器/非端点原子处收起且清键选中、空白单击退出旋转(轴/HUD/键选中一并清)、空白拖动仍旋转、检查器退出旋转、零 console(18 项) |
| `verify_canvas_isomers.js` | 从画布反查同分异构体:接口/图标/上限、空画布提示、隐式氢口径(C–C/C₆H₆/C₂H₆O/显式氢)、状态条口径不变、真实点击乙醇骨架出 C₂H₆O 面板与来源说明、显式氢「画布已含全部氢」、多片段合计式、51 重原子上限且零请求、C₂₀H₄₂ 进检索前筛选、锁定态仍可检索、375×667 按钮不溢出、33 几何、零 console |
| `verify_group_replace_h.js` | 基团落点与取代氢 + 触屏点选放置:屏幕拾取(苯环 6 碳各自命中)、真实鼠标把甲基拖到苯环 6 个碳(旧版 6/6 连到相邻碳)、饱和/未饱和中心语义、方向被 H 挡住回退、无目标不建畸形键、放置后无 <0.8 Å 重叠、触屏轻点卡/点画布/点原子/取消/Esc/取消按钮/触摸拖动/原子卡、零 console(20 项) |
| `verify_inline_offline.js` | 离线验证:file:// 打开 + 拦截全部网络请求,确认零 http 请求(Three.js/SmilesDrawer 内联、键线式本地渲染) |
| 其余 `verify_*.js` | 各功能专项 Playwright 回归脚本(补氢按钮、原子标签、大分子稀疏视觉恢复、扩展数据源、名称/SMILES 输入、离线、删除图标等),文件头注释含断言清单 |
| `probe_trace.js` | 单例复现:`node probe_trace.js <seed> <example>` |
| `analyze_angle.js` / `analyze_ring.js` / `analyze_trace.js` | 收敛过程分析脚本 |
| `download_three.js` / `build_inline.js` / `download_smilesdrawer.js` / `build_inline_smilesdrawer.js` / `download_lucide.js` | 内联库(Three.js / SmilesDrawer / Lucide)下载与幂等重建脚本;下载产物 `vendor_tmp/` 不入库 |
| `build_cdn_mirror.js` | 生成 jsDelivr 可执行的 `index.xhtml` 镜像(见下方「在线访问与镜像」),把生成的单文件提交到独立 `mirror` 分支,不改主文件与工作区 |
| `docs/` | 设计与开发记录:`DEVELOPMENT.md`(本文件)、`HANDOFF.md`(交接文档)、`REDESIGN.md`(三栏工作台重设计方案)、`cistrans-verify.md`(顺反翻转验证记录)、`agents/`(Issue tracker / triage / domain 等 Agent 技能规范) |
| `AGENTS.md` | 项目深坑/几何优化关键函数速查(开发者/Agent 向) |

## 环境要求

- 浏览器:任意现代浏览器(Chrome/Edge/Firefox)
- 验证脚本:Node.js ≥ 20 + Playwright 1.62(`npx playwright install chromium`)
- 静态服务器:Python(或任意静态服务器)

## 运行

```bash
# 仓库根目录起静态服务器(浏览器直接双击 HTML 文件也可,但验证脚本依赖 HTTP)
python -m http.server 8000
```

浏览器访问:
- http://127.0.0.1:8000/球棍模型4.html (首屏不自动跑自测,测试由验证脚本/控制台触发)

### 在线访问与镜像

GitHub Pages(Fastly)在部分网络下握手/下载需几十秒;而 jsDelivr(Cloudflare) 对 `.html` 返回 `text/plain` + `nosniff`(不能当网页执行),对 `.xhtml` 返回 `application/xhtml+xml` 可正常渲染。`build_cdn_mirror.js` 因此把 `球棍模型4.html` 原文包进 XHTML 的 `CDATA` 源文本,由外层 XHTML 的同源 `iframe.srcdoc` 作为完整 HTML5 文档运行,产物为单文件 `index.xhtml`:

```bash
node build_cdn_mirror.js --update-readme --push   # 构建 mirror 分支提交、更新 README 固定链接并推送
```

- 产物提交到独立 `mirror` 分支(仅 `index.xhtml`,不污染 master / gh-pages),访问地址形如 `https://testingcf.jsdelivr.net/gh/han-yi794/molecule-model-threejs@<commit>/index.xhtml`。
- README 使用**固定 commit 链接**(jsDelivr 对 commit URL 返回 `Cache-Control: immutable`,避免浏览器把旧版缓存 7 天);重新构建后脚本会自动更新 README 里的链接,再按下方分支规矩同步 gh-pages。
- 改了 `球棍模型4.html` 后要重新跑一次该脚本,保证在线镜像与 master 同步。

## 验证

```bash
# 33 例几何自测 + 连通性断言(脚本手动触发,约 40 秒)
cmd /c "node playwright-verify.js > verifyN.json 2>&1"   # PowerShell 须重定向,否则输出损坏
# 36 基团放置场景
cmd /c "node verify_groups_fix.js > verifyG.json 2>&1"
```

- 自测报告读取:轮询 `window.lastRunResults`(33 例全跑完才写入);页面内 `window.runAllExamplesAndTests()` 可手动触发。
- **自动化低负载渲染**:检测到 `navigator.webdriver`(Playwright 等)时页面自动降级——关抗锯齿、像素比 0.5、按场景限帧(交互 30fps / 优化中 4fps / 空闲 8fps),避免测试脚本把 CPU 跑满;普通浏览器完全不受影响。调试用 `?hifx=1` 关闭降级(恢复原画质/帧率)、`?fps=N` 覆盖帧率;`window.__renderPerf` 可读当前帧数与目标帧率。
- 全部自测当前状态:**33 几何 + 23 π + 36 基团方位全绿**;结构简式/键线式查看器 33、异构体筛选 35、酚羟基/醇羟基 + 自定义 SMILES 基团 + 数量/R 连接点 33、检索前筛选 27、立体保留 13、立体筛选 19、画布反查异构体 16、基团落点/取代氢 + 触屏点选 20、去雾/平移/结构锁 27、三栏外壳 9、帮助 8、面板折叠/构建库页签 11、布局迁移 8、浮层动画 12、点别处收起 11、小键盘 14、撤销/恢复 12、防呆 22、名称/SMILES 17/17 与 24/24、蛋白 3D 8/8、蛋白名称 PDB 24/24、大分子路线 24/24(质量闸门 + RCSB 组分 + 视觉降噪)、大分子结构保护 10/10、离线零请求、其余历史/输入/删除图标等 UI 脚本全绿。

## 自动测试

- 自动测试在页面内跑 33 例(先生成→随机扰动 0.9→优化→断言键长/键角/连通性),结果写入 `window.lastRunResults`;首屏不自动执行,由验证脚本或控制台 `window.runAllExamplesAndTests()` 手动触发(「自动测试全部」按钮已移除)。扰动期键表快照恢复(幅度再大不断键、不增键),优化期收敛保证(键角超标自动加轮直至达标)。
- 键菜单/控制台调试接口见下文「调试接口」。

## 复现与分析

- `node probe_trace.js <seed> <example>` —— 固定 seed 单例逐轮键长/角度输出(argv[2]=seed、argv[3]=示例名,如 `node probe_trace.js 12345 propanol`)。
- `analyze_angle.js` / `analyze_ring.js` —— 追踪数据的收敛过程分析。

## 核心几何优化

- `optimizeAllAtoms()`:迭代优化主循环(键角阶段 → 键长阶段 → 共轭桥共面)。
- `getIdealDirections()`:sp3 用**精确四面体模板**(锚定方向 + 109.47°);sp2 平面、sp 线性模板;VSEPR 未占域写为孤对方向。
- 锚定/框架**每轮刷新不缓存**(修复链式分子两端模板冲突与 propanol 整链旋转不收敛)。
- **非芳香环径向守卫**:环-环邻居只做径向保持,切向牵引移除(环己烷不再拉飞)。
- **环感知键角**:闭合环按环内角 θn / 外角平分 / 环法线 ±60° 出平面取理想角,`computeBondAngleStd` 为相对该理想角的 RMS。
- **环排列**:芳香环(苯/吡啶/吡咯/呋喃/噻吩,π 电子 6±1)与饱和环(3≤n≤8)规则排布,外环 H 全部跟随。
- **共轭桥共面**:烯-烯/环-烯/环-环单键桥迭代旋转至二面角 0°/180°,保证共轭体系共平面。
- `inferHybridization()`:VSEPR 域数 = σ邻居 + 孤对;芳香环内强制 sp2。
- `updateBonds()`:键创建阈值 1.24×目标长、删除 2.00×;渲染循环只删不增,新增键仅在生成/优化期。
- `getTargetBondLength()`:单键 = 原子半径和;双键×0.87、三键×0.78、芳香 1.5 键 1.40,含杂芳环键长表。
- **收敛保证**:每 20 轮检查重原子键角 std,超标(>3°)且在改善则延长迭代(上限 280 轮);畸变初值(手摆甲基 H 聚拢)一轮优化即收敛到杂化理想角,已收敛分子零额外开销(`OPT_PARAMS.CONVERGENCE_STD/MAX_ITER` 可调)。
- **时间预算**:`optimizeAllAtoms({timeBudgetMs, maxIterations})` 可限时/限轮;>250 原子默认 8000ms 预算、生成路径给 3000ms/12 轮,超预算提前收尾并写 `window.__OPT_LAST_TRUNCATED`(状态条仍可用)。
- **卟啉刚性核心**:`porphyrinTemplateOf()` 生成平面模板,核心原子打 `__porphCore` + `__rigidHome`;优化器跳过其环排列/角度/键长位移,收尾按「模板坐标 + 当前质心平移」整体复位,扰动后仍保持 Fe–N 2.05 Å 与 N₄ 共面。金属—氮为 `bond.coordination` 配位键:只在键价/补氢按 1σ 计入,不进邻接缓存、不参与环枚举与键长阶段。
- **扰动连接保证**:`perturbMolecule()` 先快照键表再扰动,事后补误删、删误增;优化期 `updateBonds` 只更新几何不改键表——连接在优化开始前永远正确。
- **输出质量闸门**:`assessMoleculeQuality()` 只判三项物理不可能——连通分量 > SMILES 片段数、非键对 < 0.8 Å、键长偏差 > 35%(>1500 原子跳过 O(n²) 碰撞扫描);`generateFromSmiles()` 优化后调用,失败用 `snapshotMoleculeState()`/`restoreHistorySnapshot()` 回滚到生成前的分子并给出分项诊断文案;不使用键角 RMS(合法小环/金属配合物的理想角不是 109.5/120),生成器/示例/PDB/3D 路线不走闸门。

## 调试接口(浏览器 Console)

- `window.__diag`(环/芳香/杂化诊断 `ringsInfo()`/`isArom(id)`/`hybOf(id)`/`sigmaProbe()`/**`porphyrinCheck()`/`porphyrinTemplateOf(spec)`**/`visualStats()`/`depthGridVisible()`/`fogInfo()`/`panConfig()`/`camInfo()`)、`window.lastRunResults`、`window._INIT_ERRORS`、`window.__OPT_LAST_TRUNCATED`(限时优化是否被截断)
- `window.__panels`{set(name,collapsed)/toggle/state}(三栏面板折叠,`name` = `build` / `inspect`)、`window.__sidebars`(旧接口别名,`group-sidebar`/`sidebar` 映射到 `build`)、`window.__buildLib`{get/set/state}(构建台「基团 / 元素」页签,记忆键 `BUILD_LIB`)、`window.__setInputPanelOpen(open)`(生成抽屉开关)
- `window.__statusBar()`(分子状态条读数:分子式/原子/键/环/芳香/∠RMS)、`window.__fps`{value/text/state/reset}(状态条实时帧率,按真实渲染帧统计)、`window.__fitView()`(取景到当前分子)
- `window.__history`{undo/redo/canUndo/canRedo/depth/reset/commit/snapshot}(撤销/恢复栈,快照式)、`window.__moleculeLock`{get/set/toggle/state}(分子结构锁;`state()` 返回 locked/pressed/icon/bodyClass/statVisible/gizmoVisible/deleteIcon)、`window.__structureGuard`{state/atomCount/precise/setPrecise/resetDragHint/lastSkip/clearLastSkip/selected}(大分子结构保护;`state()` 返回 protect/atoms/reason = `large`/`precise`/空)
- `window.__ddAnim`{inMs/outMs/idle()/running()/slideShow/slideHide/fadeShow/fadeHide/setCornerBodyOpen/bondMenu{show,hide}}(浮层开合动画;验证脚本用 `idle()` 等待动画收尾)
- `window.__dragMode`{project/pickAt/bondAt/selectedBond/raycastGizmo/atoms/...}、`window.__torsion`、`window.__cisTrans`、`window.__conjBridge`{is/list/tryPivot}、`window.__attachDeleteIcon`/`__detachDeleteIcon`
- 基团放置:`window.__pickAtomAtScreen(clientX, clientY, {exclude, maxPx, touch})`(屏幕空间拾取原子)、`window.__bestFreeDirectionFor(target, preferredDir, {anchor, bondLength, exclude})`(剩余价方向回退)、`window.__createCompleteGroup(key, pos, {target, clientX, clientY, touch})`、`window.__lastGroupPlacement`{groupKey,target,mode,replacedH,explicit,freeFallback,anchor}、`window.__groupPlace`{begin/cancel/active/state/placeAt/dropPoint}(触屏点选放置)
- `window.__lpStats`(孤对统计)/`__lpDropProfile`(水滴剖面 length/maxR/tipR/widestAt)、`window.__connectHint`、`window.__piSystemsSummary`、`window.__runPiSystemTests()`、`window.__atomStyle`{get/set/list}、`window.__chirality`{of(id)/all(minAbsDet)/sign(id)}(手性保持诊断,邻居按 id 升序的单位方向有符号体积)
- 输入管线:`window.__parseFormula`/`__toSubscriptFormula`/`__fetchFormulaIsomers`/`__probeFormulaCandidates`/`__isomerPresearch`{open/close/start/stop/continue/reset/set/state/matches}/`__showIsomerPanel`/`__generateSelectedIsomers`/`__parseAaSequence`/`__fetchProteinPDB`/`__generateFromProteinSeq`/`__translateZhToEn`
- 画布反查异构体:`window.__molecularFormulaWithImplicitH()`(返回 `{formula, counts, implicitH, heavy, fragments, atoms}`,只读)、`window.__molecularFormula()`(状态条口径,仅显式原子)、`window.__findIsomersFromCanvas()`/`window.__canvasIsomers`{find/formula/maxHeavy/busy/button/clear}
- 蛋白名称 PDB:`window.__PROTEIN_NAME_LIB`/`__resolveProteinName`/`__fetchProteinPDBById`/`__inferPdbCarbonylBonds`/`__generateFromProteinPDB`/`__countPeptideBonds`、`window.__RCSB_LIGAND_LIB`/`__resolveRcsbLigand`/`__generateFromRcsbLigand`
- 质量闸门:`window.__assessMoleculeQuality()`(当前分子体检)/`__describeQualityFailure(q)`(失败文案)/`window.__LAST_MOL_QUALITY`(最近一次 SMILES 生成的质量记录);大结构降噪读数 `window.__diag.visualStats()`
- 异构体/键线式:`window.__smilesToCondensed`/`__toSubscriptCondensed`/`__analyzeIsomerStructure`/`__isomerFilter`{analyze/state/set/reset/rows}/`__isomerPresearch`(同上)、`window.__skeletalRender`/`__openSkeletalLightbox`/`__hideSkeletalLightbox`/`__skeletalLightbox`{state/next/prev/first/last/jump/jumpBy/selectAllVisible/keysText}
- 参数注入:`window.OPT_PARAMS`、`localStorage.OPT_PARAMS_OVERRIDE`(见 HTML 内 `DEFAULT_OPT_PARAMS`)

## 隐私与凭据

- **GitHub 凭据**:仓库不存储任何 token。push 认证由 `gh auth setup-git` 配置的 `gh auth git-credential` helper 提供(仓库 `~/.gitconfig` 中 `credential.https://github.com.helper`)。
- **本机路径脱敏**:`probe_trace.js` / `analyze_angle.js` / `analyze_ring.js` / `analyze_trace.js` 的 trace 输出路径均用 `process.env.TEMP` 动态解析(退出码/输出文件名不变),不硬编码任何绝对路径或用户名。历史上曾含绝对路径的 commit 已通过 filter-branch 重写清除。
- 仓库中不含任何密钥、API key 或个人信息;提交作者统一为 `dev <dev@local>`。

## 技术说明

- 无构建/无模块系统,全部逻辑内联于单 HTML(UTF-8),关键函数挂 `window`。
- 依赖:Three.js 与 SmilesDrawer(均本地内联、完全离线可用)、Playwright 1.62(仅验证脚本,Node ≥ 20)。
- 常见陷阱(深坑记录在 `AGENTS.md`):验证脚本中文文件名为 GBK 字节需百分号编码;`__AUTOTEST_DONE__` 仅当报告 DOM 存在时置位,完成状态一律读 `window.lastRunResults`;PowerShell 输出损坏 JSON 需重定向;键线式 canvas 渲染按 `canvas.offsetWidth` 计算自适应缩放,绘制期须临时改写内联尺寸/`max-height`(详见 AGENTS.md)。
