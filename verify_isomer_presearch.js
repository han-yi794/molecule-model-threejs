// 异构体「检索前筛选」（大分子式候选收窄）验证（2026-10-24）
// P 探测/抓取 API / Q 大分子式真实 UI 全流程 / R 小分子式与边界回归 / D1 33 例几何 / E1 零 console
const { chromium } = require('playwright');
(async () => {
    const results = [];
    const ok = (name, cond, extra) => results.push((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? '  ' + JSON.stringify(extra) : ''));
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1289, height: 896 } });
    const errs = [];
    page.on('pageerror', e => errs.push('pageerror: ' + e.message));
    const netErrs = [];
    page.on('console', m => { if (m.type() !== 'error') return; const t = m.text(); if (/Failed to load resource|net::ERR_|ERR_CONNECTION|ERR_TIMED_OUT|ERR_FAILED/i.test(t)) netErrs.push(t); else errs.push('console: ' + t); });
    const visible = (sel) => page.evaluate((s) => {
        const el = document.querySelector(s);
        return !!el && getComputedStyle(el).display !== 'none';
    }, sel);

    await page.goto('http://127.0.0.1:8000/%E7%90%83%E6%A3%8D%E6%A8%A1%E5%9E%8B4.html?noauto=1&v=verify_presearch', { waitUntil: 'networkidle', timeout: 60000 });
    await page.waitForFunction(() => !!(window.__diag && window.__isomerPresearch && window.__probeFormulaCandidates && window.__fetchFormulaIsomers), null, { timeout: 30000 });

    // ============ P 探测 / 抓取 API ============
    const pBig = await page.evaluate(() => window.__probeFormulaCandidates('C12H13N3O2'));
    ok('P1 大分子式探测：超阈值 capped', !!pBig && pBig.ok === true && pBig.capped === true
        && Array.isArray(pBig.cids) && pBig.cids.length === 401 && pBig.threshold === 400,
        { ok: pBig && pBig.ok, n: pBig && pBig.cids && pBig.cids.length, capped: pBig && pBig.capped, threshold: pBig && pBig.threshold, err: pBig && pBig.error });

    const pSmall = await page.evaluate(() => window.__probeFormulaCandidates('C2H6O'));
    ok('P2 小分子式探测：未超阈值且带 CID 列表', !!pSmall && pSmall.ok === true && pSmall.capped === false
        && Array.isArray(pSmall.cids) && pSmall.cids.length > 0 && pSmall.cids.length <= 400,
        { ok: pSmall && pSmall.ok, n: pSmall && pSmall.cids && pSmall.cids.length, capped: pSmall && pSmall.capped });

    const si = await page.evaluate(async (cids) => {
        const r = await window.__fetchFormulaIsomers('C2H6O', { cids: cids });
        return { ok: r.ok, n: r.items ? r.items.length : 0, chunkFail: r.chunkFail, err: r.error,
            sample: r.items && r.items.slice(0, 3).map(i => ({ name: i.name, smiles: i.smiles, cond: i.cond })),
            hasEthanol: !!(r.items && r.items.some(i => /ethanol/i.test(i.name))) };
    }, pSmall.cids);
    ok('P3 属性抓取：C2H6O 成功且含乙醇、结构简式已生成', si.ok === true && si.n >= 2 && si.chunkFail === 0
        && si.hasEthanol && si.sample.every(s => typeof s.cond === 'string' && s.cond.length > 0),
        { n: si.n, chunkFail: si.chunkFail, err: si.err, sample: si.sample });

    // ============ Q 大分子式真实 UI 全流程 ============
    await page.evaluate(() => window.__setInputPanelOpen(true));
    await page.fill('#formula-input', 'C12H13N3O2');
    await page.press('#formula-input', 'Enter');
    await page.waitForFunction(() => window.__isomerPresearch.visible(), null, { timeout: 30000 });
    await page.waitForFunction(() => document.querySelectorAll('#isomer-pre-group-chips .isof-chip').length >= 19, null, { timeout: 10000 });
    const q1 = await page.evaluate(() => ({
        visible: window.__isomerPresearch.visible(),
        title: document.getElementById('isomer-pre-title').textContent,
        chips: document.querySelectorAll('#isomer-pre-group-chips .isof-chip').length,
        types: document.querySelectorAll('#isomer-pre-nmr-types .isof-chip').length,
        hint: document.getElementById('isomer-pre-hint').textContent,
        formula: window.__isomerPresearch.state().formula,
        isomerPanel: getComputedStyle(document.getElementById('isomer-panel')).display
    }));
    ok('Q1 大分子式打开预筛选面板（官能团 19 + 氢类型 8）', q1.visible === true
        && q1.title.indexOf('检索前筛选') >= 0 && q1.title.indexOf('C') >= 0
        && q1.chips === 19 && q1.types === 8 && q1.formula === 'C12H13N3O2'
        && q1.isomerPanel === 'none', q1);
    ok('Q2 提示语说明候选超过 400 且自动分批扫描',
        q1.hint.indexOf('400') >= 0 && q1.hint.indexOf('自动分批') >= 0
        && q1.hint.indexOf('命中达到上限') >= 0 && q1.hint.indexOf('停止检索') >= 0,
        q1.hint.slice(0, 120));

    // 等待候选总数（后台预载）
    await page.waitForFunction(() => {
        const st = window.__isomerPresearch.state();
        return st.totalKnown === true || st.total > 0;
    }, null, { timeout: 40000 }).catch(() => {});
    const q3 = await page.evaluate(() => window.__isomerPresearch.state());
    ok('Q3 候选总数已统计（> 阈值 400）', q3.totalKnown === true && q3.total > 400, { total: q3.total, totalKnown: q3.totalKnown });

    // 非法峰面积比：标红 + toast + 不启动
    await page.fill('#isomer-pre-nmr-count', '3-x');
    const q4a = await page.evaluate(() => document.getElementById('isomer-pre-nmr-count').classList.contains('isof-invalid'));
    await page.click('#isomer-pre-start');
    await page.waitForTimeout(600);
    const q4 = await page.evaluate(() => ({
        running: window.__isomerPresearch.state().running,
        matches: window.__isomerPresearch.state().matches,
        toast: document.getElementById('toast-message').textContent,
        stillOpen: window.__isomerPresearch.visible()
    }));
    ok('Q4 非法峰面积比：输入框标红、toast 提示、不启动检索',
        q4a === true && q4.running === false && q4.matches === 0 && q4.stillOpen === true
        && q4.toast.indexOf('峰面积比格式不正确') >= 0, q4);

    // ============ Q4b-Q4e 官能团数量（检索前面板，真实输入） ============
    // 先清掉 Q4 的非法峰面积比，避免「条件 2 项」干扰数量行的状态断言
    await page.fill('#isomer-pre-nmr-count', '');
    const preCountVal = () => page.evaluate(() => {
        const chip = document.querySelector('#isomer-pre-tray-chips .isof-sel[data-kind="g"][data-key="aromatic"]');
        const inp = chip ? chip.querySelector('.isof-sel-qty') : null;
        return {
            state: window.__isomerPresearch.state(),
            tray: !!chip,
            name: chip ? chip.querySelector('.isof-sel-name').textContent : '',
            val: inp ? inp.value : null,
            invalid: inp ? inp.classList.contains('isof-invalid') : null,
            paletteHidden: document.querySelector('#isomer-pre-group-chips .isof-chip[data-key="aromatic"]').classList.contains('isof-gone'),
            trayCount: document.getElementById('isomer-pre-tray-count').textContent,
            status: document.getElementById('isomer-pre-status').textContent
        };
    });
    await page.click('#isomer-pre-group-chips .isof-chip[data-key="aromatic"]');
    const pb0 = await preCountVal();
    ok('Q4b 检索前选中芳香环 → 托盘 chip 带内联数量框、候选栏隐藏该项',
        pb0.tray && pb0.name === '芳香环' && pb0.val === '' && pb0.paletteHidden && pb0.trayCount === '1'
        && pb0.state.filter.groups.indexOf('aromatic') >= 0
        && Object.keys(pb0.state.filter.groupCounts).length === 0
        && pb0.status.indexOf('条件 1 项') >= 0, pb0);
    await page.fill('#isomer-pre-tray-chips .isof-sel[data-kind="g"][data-key="aromatic"] .isof-sel-qty', '>=2');
    const pb1 = await preCountVal();
    ok('Q4c 检索前数量 >=2 → 状态写入',
        pb1.state.filter.groupCounts.aromatic === '>=2'
        && pb1.invalid === false && pb1.status.indexOf('条件 1 项') >= 0, pb1);
    await page.fill('#isomer-pre-tray-chips .isof-sel[data-kind="g"][data-key="aromatic"] .isof-sel-qty', 'x');
    const pb2 = await preCountVal();
    ok('Q4d 检索前非法数量：输入框标红',
        pb2.state.filter.groupCounts.aromatic === 'x'
        && pb2.invalid === true, pb2);
    await page.click('#isomer-pre-filter-reset');
    const pb3 = await preCountVal();
    ok('Q4e 重置：数量表清空、托盘清空、状态回「未选条件」',
        Object.keys(pb3.state.filter.groupCounts).length === 0
        && pb3.state.filter.groups.length === 0
        && !pb3.tray && pb3.trayCount === '0'
        && pb3.status.indexOf('未选条件') >= 0, pb3);

    // 选「芳香环」+ 数量 ≥2 + 每次上限 30 → 开始检索
    await page.evaluate(() => window.__isomerPresearch.set({ groups: ['aromatic'], groupCounts: { aromatic: '>=2' }, types: [], countRaw: '', noExch: false, mode: 'all', limit: 30 }));
    await page.click('#isomer-pre-start');
    await page.waitForFunction(() => {
        const st = window.__isomerPresearch.state();
        return st.running === false && st.matches > 0 && getComputedStyle(document.getElementById('isomer-panel')).display !== 'none';
    }, null, { timeout: 240000 });
    await page.waitForTimeout(800);
    const q5 = await page.evaluate(() => {
        const rows = Array.from(document.querySelectorAll('#isomer-list label'));
        const shown = rows.filter(r => r.style.display !== 'none');
        const tags = shown.map(r => { const t = r.querySelector('.isof-tags'); return t ? t.textContent : ''; });
        const st = window.__isomerPresearch.state();
        const chip = document.querySelector('#isomer-tray-chips .isof-sel[data-kind="g"][data-key="aromatic"]');
        return {
            st,
            rows: rows.length,
            shown: shown.length,
            allAromatic: tags.every(t => t.indexOf('芳香环') >= 0),
            tagSample: tags.slice(0, 2),
            title: document.getElementById('isomer-panel-title').textContent,
            note: document.getElementById('isomer-presearch-note-text').textContent,
            noteVisible: getComputedStyle(document.getElementById('isomer-presearch-note')).display !== 'none',
            moreShown: getComputedStyle(document.getElementById('isomer-presearch-more')).display !== 'none',
            preVisible: window.__isomerPresearch.visible(),
            filter: window.__isomerFilter.state(),
            chipOn: !!chip,
            status: document.getElementById('isomer-filter-status').textContent
        };
    });
    ok('Q5 芳香环筛选：恰取上限 30 个、全部命中芳香环',
        q5.rows === 30 && q5.shown === 30 && q5.allAromatic === true
        && q5.st.matches === 30 && q5.st.limit === 30, { rows: q5.rows, shown: q5.shown, allAromatic: q5.allAromatic, tagSample: q5.tagSample, st: q5.st });
    const q5b = await page.evaluate(() => {
        const shown = window.__isomerFilter.rows().filter(r => r.vis);
        const chip = document.querySelector('#isomer-tray-chips .isof-sel[data-kind="g"][data-key="aromatic"]');
        const inp = chip ? chip.querySelector('.isof-sel-qty') : null;
        return {
            n: shown.length,
            minArom: Math.min.apply(null, shown.map(r => (r.an && r.an.groupCounts && r.an.groupCounts.aromatic) || 0)),
            tray: !!chip,
            val: inp ? inp.value : null,
            counts: window.__isomerFilter.state().groupCounts
        };
    });
    ok('Q5b 数量条件 ≥2 生效且带入结果面板：全部命中行芳香环 ≥2、托盘数量框回填',
        q5b.n === 30 && q5b.minArom >= 2 && q5b.tray && q5b.val === '>=2'
        && q5b.counts.aromatic === '>=2', q5b);
    ok('Q6 检索后：预筛选面板关闭、结果面板标题标注「预筛选」、说明条与继续入口可见',
        q6check(q5), { title: q5.title, note: q5.note, moreShown: q5.moreShown, preVisible: q5.preVisible });
    ok('Q7 预筛选条件带入结果面板（芳香环 chip 选中 + 数量 ≥2、状态 30/30）',
        q5.chipOn === true && Array.isArray(q5.filter.groups) && q5.filter.groups.indexOf('aromatic') >= 0
        && q5.filter.groupCounts && q5.filter.groupCounts.aromatic === '>=2'
        && q5.filter.countRaw === '' && q5.filter.mode === 'all' && q5.status.indexOf('30 / 30') >= 0,
        { chipOn: q5.chipOn, filter: q5.filter, status: q5.status });

    // 继续检索更多：追加下一批（每次上限 30）
    const before = await page.evaluate(() => window.__isomerPresearch.state().matches);
    await page.evaluate(() => window.__isomerPresearch.continue());
    await page.waitForFunction((b) => {
        const st = window.__isomerPresearch.state();
        return st.running === false && st.matches > b;
    }, before, { timeout: 240000 });
    await page.waitForTimeout(600);
    const q8 = await page.evaluate(() => {
        const shown = window.__isomerFilter.rows().filter(r => r.vis);
        return {
            st: window.__isomerPresearch.state(),
            rows: document.querySelectorAll('#isomer-list label').length,
            note: document.getElementById('isomer-presearch-note-text').textContent,
            title: document.getElementById('isomer-panel-title').textContent,
            minArom: Math.min.apply(null, shown.map(r => (r.an && r.an.groupCounts && r.an.groupCounts.aromatic) || 0))
        };
    });
    ok('Q8 继续检索更多：命中 30 → 60、行数同步、说明条与标题刷新（新增行仍满足数量 ≥2）',
        before === 30 && q8.st.matches === 60 && q8.rows === 60 && q8.minArom >= 2
        && q8.note.indexOf('命中 60') >= 0 && q8.title.indexOf('60') >= 0, { before, after: q8.st.matches, rows: q8.rows, minArom: q8.minArom, note: q8.note, title: q8.title });

    // 换分子式重置预筛选条件（同一弹窗重开）
    await page.evaluate(() => { document.getElementById('isomer-panel-close').click(); window.__isomerPresearch.open('C4H8'); });
    await page.waitForFunction(() => window.__isomerPresearch.visible(), null, { timeout: 10000 });
    const q9 = await page.evaluate(() => ({
        st: window.__isomerPresearch.state(),
        tray: document.querySelectorAll('#isomer-pre-tray-chips .isof-sel').length,
        trayCount: document.getElementById('isomer-pre-tray-count').textContent,
        paletteGone: document.querySelectorAll('#isomer-pre-group-chips .isof-chip.isof-gone').length
    }));
    ok('Q9 换分子式重开：预筛选条件（含数量表与托盘）已重置', q9.st.formula === 'C4H8'
        && q9.st.filter.groups.length === 0 && q9.st.filter.types.length === 0 && q9.st.filter.countRaw === ''
        && Object.keys(q9.st.filter.groupCounts).length === 0
        && q9.tray === 0 && q9.trayCount === '0' && q9.paletteGone === 0,
        { filter: q9.st.filter, tray: q9.tray, trayCount: q9.trayCount, paletteGone: q9.paletteGone });

    // Esc 关闭 + 点空白关闭
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => window.__ddAnim && window.__ddAnim.idle(), null, { timeout: 5000 });
    const q10a = await page.evaluate(() => !window.__isomerPresearch.visible());
    await page.evaluate(() => window.__isomerPresearch.open('C12H13N3O2'));
    await page.waitForFunction(() => window.__isomerPresearch.visible(), null, { timeout: 10000 });
    await page.evaluate(() => document.getElementById('isomer-pre-panel').click());
    await page.waitForFunction(() => window.__ddAnim && window.__ddAnim.idle(), null, { timeout: 5000 });
    const q10b = await page.evaluate(() => !window.__isomerPresearch.visible());
    ok('Q10 Esc 与点空白均可关闭预筛选面板', q10a === true && q10b === true, { esc: q10a, backdrop: q10b });

    // 停止检索：窄条件（硝基+氰基）扫描较久，800ms 后停止
    await page.evaluate(() => window.__isomerPresearch.open('C12H13N3O2'));
    await page.waitForFunction(() => window.__isomerPresearch.visible(), null, { timeout: 10000 });
    await page.evaluate(() => window.__isomerPresearch.set({ groups: ['nitro', 'nitrile'], types: [], countRaw: '', limit: 120 }));
    await page.click('#isomer-pre-start');
    await page.waitForTimeout(800);
    const q11a = await page.evaluate(() => window.__isomerPresearch.state().running);
    await page.click('#isomer-pre-cancel');
    await page.waitForTimeout(400);
    const q11 = await page.evaluate(() => ({
        running: window.__isomerPresearch.state().running,
        cancelText: document.getElementById('isomer-pre-cancel').textContent,
        startText: document.getElementById('isomer-pre-start').textContent,
        startDisabled: document.getElementById('isomer-pre-start').disabled,
        visible: window.__isomerPresearch.visible()
    }));
    ok('Q11 停止检索：running 归零、按钮文案恢复、面板保留',
        q11a === true && q11.running === false && q11.cancelText === '取消'
        && q11.startText === '开始检索' && q11.startDisabled === false && q11.visible === true, q11);
    await page.click('#isomer-pre-cancel');
    // 毛玻璃 backdrop-filter 在 headless 软件光栅下会延迟收起动画（可达 1.5s），
    // 断言「已收起」前必须等动画收尾（见 AGENTS「浮层开合动画」测试规矩）。
    await page.waitForFunction(() => window.__ddAnim && window.__ddAnim.idle(), null, { timeout: 8000 });
    const q12 = await page.evaluate(() => !window.__isomerPresearch.visible());
    ok('Q12 非检索状态下「取消」关闭面板', q12 === true, { closed: q12 });

    // 无筛选 + 上限 30：按 PubChem 顺序取前 30（只扫第一页）
    await page.evaluate(() => window.__isomerPresearch.open('C12H13N3O2'));
    await page.waitForFunction(() => window.__isomerPresearch.visible(), null, { timeout: 10000 });
    await page.evaluate(() => window.__isomerPresearch.set({ groups: [], types: [], countRaw: '', noExch: false, mode: 'all', limit: 30 }));
    await page.click('#isomer-pre-start');
    await page.waitForFunction(() => {
        const st = window.__isomerPresearch.state();
        return st.running === false && st.matches > 0;
    }, null, { timeout: 180000 });
    await page.waitForTimeout(500);
    const q13 = await page.evaluate(() => ({ st: window.__isomerPresearch.state(), rows: document.querySelectorAll('#isomer-list label').length }));
    ok('Q13 不选条件：按序取前 30、只扫描紧贴上限的一小段',
        q13.st.matches === 30 && q13.rows === 30 && q13.st.scanned >= 30 && q13.st.scanned <= 150
        && q13.st.offset >= 50 && q13.st.offset <= 150,
        { matches: q13.st.matches, rows: q13.rows, scanned: q13.st.scanned, offset: q13.st.offset });
    await page.evaluate(() => document.getElementById('isomer-panel-close').click());

    // ============ Q16-Q18 自动分批扫描 / 断点续扫 / 候选上限降级（本地 mock fetch，确定性） ============
    const mock = await page.evaluate(async () => {
        const realFetch = window.fetch;
        const realFetchBound = realFetch.bind(window);
        const sleep = (ms) => new Promise(r => setTimeout(r, ms));
        // MOCKAUTO: 1380 个候选 = 1270 个 CCO（不命中芳香环）+ 30 个芳香（1..30）
        //           + 50 个 CCO + 30 个芳香（31..60）
        const smiOf = (cid) => {
            if (cid <= 1270) return 'CCO';
            if (cid <= 1300) return 'c1ccccc1' + 'C'.repeat(cid - 1270);
            if (cid <= 1350) return 'CCO';
            return 'c1ccccc1' + 'C'.repeat(cid - 1320);
        };
        const total = 1380;
        let propReqs = 0, listReqs = 0, hasStart = false;
        window.fetch = async (url, opts) => {
            const u = String(url);
            if (/[?&](Start|start|StartRecord|Offset)=/.test(u)) hasStart = true;
            if (u.indexOf('/compound/fastformula/MOCKAUTO/cids/JSON') >= 0) {
                listReqs++;
                const cids = Array.from({ length: total }, (_, i) => i + 1);
                return { ok: true, status: 200, json: async () => ({ IdentifierList: { CID: cids } }) };
            }
            if (u.indexOf('/compound/fastformula/MOCKCAP/cids/JSON') >= 0) {
                listReqs++;
                const cap = window.__isomerPresearch.listCap;
                const cids = Array.from({ length: cap + 1 }, (_, i) => i + 1);
                return { ok: true, status: 200, json: async () => ({ IdentifierList: { CID: cids } }) };
            }
            const m = u.match(/\/compound\/cid\/([0-9,]+)\/property\//);
            if (m) {
                propReqs++;
                const ids = m[1].split(',').map(n => parseInt(n, 10));
                const props = ids.map(id => {
                    const smi = smiOf(id);
                    return { CID: id, MolecularFormula: 'C2H6O', ConnectivitySMILES: smi, SMILES: smi, IUPACName: 'mock-' + id };
                });
                return { ok: true, status: 200, json: async () => ({ PropertyTable: { Properties: props } }) };
            }
            // 多数据源（2026-12-21）：ChEMBL / EPA CompTox 同样用本地空结果 mock，避免真实网络拖慢/干扰计数
            if (/\/chembl\/api\/data\/molecule\.json\?.*full_molformula=(MOCKAUTO|MOCKCAP)/.test(u)) {
                return { ok: true, status: 200, json: async () => ({ page_meta: { total_count: 0 }, molecules: [] }) };
            }
            if (/\/search\/formula\/exact\/(MOCKAUTO|MOCKCAP)(\?|$)/.test(u)) {
                return { ok: true, status: 200, json: async () => ([]) };
            }
            return realFetchBound(url, opts);
        };
        const waitIdle = async () => {
            for (let i = 0; i < 400; i++) {
                if (!window.__isomerPresearch.state().running) return;
                await sleep(50);
            }
        };
        const waitFor = async (fn, n) => { for (let i = 0; i < (n || 200); i++) { if (fn()) return; await sleep(20); } };
        // Q16：一次点击自动扫过旧 1200 预算（需扫 1300 条才凑满 30 个命中）
        window.__isomerPresearch.open('MOCKAUTO');
        await waitFor(() => window.__isomerPresearch.state().total === total);
        const tOpen = window.__isomerPresearch.state();
        window.__isomerPresearch.set({ groups: ['aromatic'], types: [], custom: [], groupCounts: {}, customCounts: {}, countRaw: '', noExch: false, mode: 'all', limit: 30, stereoConsider: true, stereoTypes: [] });
        window.__isomerPresearch.start();
        await waitIdle();
        const t1 = window.__isomerPresearch.state();
        const t1Reqs = { propReqs: propReqs, listReqs: listReqs };
        // Q17：继续检索从断点续扫（列表不重取、已扫属性不重取）
        window.__isomerPresearch.continue();
        await sleep(30);
        await waitIdle();
        const t2 = window.__isomerPresearch.state();
        const t2Reqs = { propReqs: propReqs, listReqs: listReqs };
        // Q18：候选超过上限 → 保留前 CAP 条并明确提示降级
        window.__isomerPresearch.open('MOCKCAP');
        await waitFor(() => window.__isomerPresearch.state().listCapped);
        const tCap = window.__isomerPresearch.state();
        const capText = document.getElementById('isomer-pre-progress').textContent;
        window.__isomerPresearch.close();
        window.fetch = realFetch;
        return {
            tOpen: { total: tOpen.total, totalKnown: tOpen.totalKnown, listLen: tOpen.listLen },
            t1: { matches: t1.matches, scanned: t1.scanned, offset: t1.offset, exhausted: t1.exhausted, pending: t1.pending },
            t2: { matches: t2.matches, scanned: t2.scanned, offset: t2.offset, exhausted: t2.exhausted, pending: t2.pending },
            t1Reqs, t2Reqs, hasStart,
            tCap: { listCapped: tCap.listCapped, total: tCap.total, totalKnown: tCap.totalKnown, listLen: tCap.listLen },
            capText
        };
    });
    await page.waitForFunction(() => window.__ddAnim && window.__ddAnim.idle(), null, { timeout: 8000 });
    ok('Q16 自动分批扫描：一次点击扫 1300 条（超过旧 1200 预算）取满 30 个命中、列表只取一次、无 Start 分页',
        mock.tOpen.total === 1380 && mock.tOpen.totalKnown === true && mock.tOpen.listLen === 1380
        && mock.t1.matches === 30 && mock.t1.scanned === 1300 && mock.t1.offset === 1300
        && mock.t1.exhausted === false && mock.t1.pending === 0
        && mock.t1Reqs.listReqs === 1 && mock.t1Reqs.propReqs === 26 && mock.hasStart === false, mock);
    ok('Q17 继续检索从断点续扫：不重取列表也不重扫已扫段，1380 全扫完命中 60',
        mock.t2.matches === 60 && mock.t2.scanned === 1380 && mock.t2.offset === 1380
        && mock.t2.exhausted === true && mock.t2.pending === 0
        && mock.t2Reqs.listReqs === 1 && mock.t2Reqs.propReqs === 28, mock);
    ok('Q18 候选超过上限：保留前 CAP 条并提示仅可检索前 100,000 个',
        mock.tCap.listCapped === true && mock.tCap.total === 100000 && mock.tCap.totalKnown === false
        && mock.tCap.listLen === 100000 && mock.capText.indexOf('超过上限') >= 0
        && mock.capText.indexOf('100,000') >= 0, { tCap: mock.tCap, capText: mock.capText });

    // ============ Q14/Q15 手机尺寸：不超出屏幕、矮屏可滚动 ============
    await page.setViewportSize({ width: 375, height: 667 });
    await page.evaluate(() => window.__isomerPresearch.open('C12H13N3O2'));
    await page.waitForFunction(() => window.__isomerPresearch.visible(), null, { timeout: 10000 });
    const m1 = await page.evaluate(() => {
        const p = document.getElementById('isomer-pre-panel');
        const r = p.getBoundingClientRect();
        return { l: Math.round(r.left), t: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height),
            vw: innerWidth, vh: innerHeight };
    });
    ok('Q14 手机 375×667：预筛选面板不超出屏幕',
        m1.l >= 0 && m1.t >= 0 && m1.l + m1.w <= m1.vw && m1.t + m1.h <= m1.vh && m1.w <= m1.vw, m1);
    await page.setViewportSize({ width: 375, height: 400 });
    await page.waitForTimeout(300);
    const m2 = await page.evaluate(() => {
        const p = document.getElementById('isomer-pre-panel');
        const rail = document.getElementById('isomer-pre-rail-scroll');
        const act = document.getElementById('isomer-pre-actions');
        const r = p.getBoundingClientRect(), ar = act.getBoundingClientRect();
        return { t: Math.round(r.top), b: Math.round(r.bottom), vh: innerHeight,
            w: Math.round(r.width), vw: innerWidth,
            railScroll: rail.scrollHeight > rail.clientHeight, railOverflow: getComputedStyle(rail).overflowY,
            actionsIn: ar.bottom <= r.bottom + 0.5, actionsVisible: getComputedStyle(act).display };
    });
    ok('Q15 手机矮屏 375×400：限高生效、条件区可滚动、操作栏不被裁剪', m2.t >= 0 && m2.b <= m2.vh && m2.w <= m2.vw
        && m2.railScroll === true && m2.railOverflow === 'auto' && m2.actionsIn && m2.actionsVisible !== 'none', m2);
    await page.evaluate(() => window.__isomerPresearch.close());
    await page.setViewportSize({ width: 1289, height: 896 });
    await page.waitForTimeout(300);

    // ============ R 小分子式 / 旧路径回归 ============
    await page.evaluate(() => window.__setInputPanelOpen(true));
    await page.fill('#formula-input', 'C2H6O');
    await page.press('#formula-input', 'Enter');
    await page.waitForFunction(() => getComputedStyle(document.getElementById('isomer-panel')).display !== 'none', null, { timeout: 90000 });
    const r1 = await page.evaluate(() => ({
        pre: window.__isomerPresearch.visible(),
        rows: document.querySelectorAll('#isomer-list label').length,
        title: document.getElementById('isomer-panel-title').textContent,
        note: getComputedStyle(document.getElementById('isomer-presearch-note')).display,
        hasEthanol: document.getElementById('isomer-list').textContent.toLowerCase().indexOf('ethanol') >= 0
    }));
    ok('R1 小分子式 C2H6O：直接出结果面板、不弹预筛选、无说明条',
        r1.pre === false && r1.rows === 2 && r1.note === 'none'
        && r1.title.indexOf('2 个') >= 0 && r1.hasEthanol === true, r1);
    await page.evaluate(() => document.getElementById('isomer-panel-close').click());
    // 毛玻璃下淡出可能被延迟，等动画收尾再做下一步（否则面板仍是 display:flex，
    // 下面等「面板可见」会立刻命中上一个分子式的旧内容）
    await page.waitForFunction(() => window.__ddAnim && window.__ddAnim.idle(), null, { timeout: 8000 });
    await page.waitForFunction(() => getComputedStyle(document.getElementById('isomer-panel')).display === 'none', null, { timeout: 8000 });

    await page.evaluate(() => window.__setInputPanelOpen(true));
    await page.fill('#formula-input', 'C6H6');
    await page.press('#formula-input', 'Enter');
    await page.waitForFunction(() => {
        const t = document.getElementById('isomer-panel-title').textContent || '';
        const fresh = t.indexOf('C₆H₆') >= 0 || t.indexOf('C6H6') >= 0;
        return window.__isomerPresearch.visible()
            || (getComputedStyle(document.getElementById('isomer-panel')).display !== 'none' && fresh);
    }, null, { timeout: 90000 });
    const r2 = await page.evaluate(() => ({
        pre: window.__isomerPresearch.visible(),
        isomerOpen: getComputedStyle(document.getElementById('isomer-panel')).display !== 'none',
        title: document.getElementById('isomer-panel-title').textContent,
        hasBenzene: document.getElementById('isomer-list').textContent.toLowerCase().indexOf('benzene') >= 0,
        atoms: (window.__lpStats ? window.__lpStats().length : 0)
    }));
    ok('R2 分子式 C6H6 不再被当 SMILES：进入异构体枚举并含苯', (r2.pre === true || r2.isomerOpen === true)
        && r2.hasBenzene === true && r2.atoms === 0, r2);
    await page.evaluate(() => { window.__isomerPresearch.close(); document.getElementById('isomer-panel-close').click(); });

    // ============ D1 页面 33 例几何自测回归（3 参 waitForFunction） ============
    await page.evaluate(() => { window.lastRunResults = null; setTimeout(() => { try { runAllExamplesAndTests(); } catch (e) {} }, 0); });
    await page.waitForFunction(() => !!window.lastRunResults && Array.isArray(window.lastRunResults.results) && window.lastRunResults.results.length >= 33, null, { timeout: 240000 }).catch(() => {});
    const auto = await page.evaluate(() => {
        const lrr = window.lastRunResults;
        if (!lrr || !Array.isArray(lrr.results)) return null;
        return { n: lrr.results.length, fails: lrr.results.filter(r => !r.pass).map(r => r.example) };
    });
    if (auto) ok('D1 页面 33 例自测全过（' + (auto.n - auto.fails.length) + '/' + auto.n + '）', auto.n >= 33 && auto.fails.length === 0, auto.fails.length ? auto.fails : undefined);
    else ok('D1 页面自测结果可读', false, { lastRunResults: 'missing' });

    ok('E1 零 console 错误', errs.length === 0, { errs: errs.slice(0, 3), extNet: netErrs.length });
    console.log(results.join('\n'));
    const failed = results.filter(r => r.startsWith('FAIL'));
    console.log(failed.length ? ('RESULT: ' + failed.length + ' FAILED') : 'RESULT: ALL PASS');
    await browser.close();
    process.exit(failed.length ? 1 : 0);

    function q6check(q) {
        return q.preVisible === false && q.noteVisible === true && q.moreShown === true
            && q.title.indexOf('预筛选') >= 0 && q.note.indexOf('已扫描') >= 0 && q.note.indexOf('命中 30') >= 0;
    }
})();
