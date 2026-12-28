// verify_isomer_stereo_filter.js — 异构体筛选「考虑立体异构」+ 顺反/手性/未指定类型筛选（2026-12-11）
// A 分析器与面板结构 / B 合并↔拆分与三类筛选（合成候选，快速确定性）/ C 无「未指定」时代表行徽标 /
// D 检索前筛选（真实 C4H8，合并去重 + 条件带入）/ E 手机布局 / F 33 例几何回归 + 零 console
const { chromium } = require('playwright');

const URL = 'http://127.0.0.1:8000/%E7%90%83%E6%A3%8D%E6%A8%A1%E5%9E%8B4.html?noauto=1';

(async () => {
    const results = [];
    const ok = (name, cond, extra) => {
        results.push((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? '  ' + JSON.stringify(extra) : ''));
    };
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errs = [];
    page.on('pageerror', e => errs.push('pageerror: ' + e.message));
    const netErrs = [];
    page.on('console', m => { if (m.type() !== 'error') return; const t = m.text(); if (/Failed to load resource|net::ERR_|ERR_CONNECTION|ERR_TIMED_OUT|ERR_FAILED/i.test(t)) netErrs.push(t); else errs.push('console: ' + t); });
    await page.goto(URL);
    await page.waitForFunction(() => window.__fetchFormulaIsomers && window.__showIsomerPanel
        && window.__isomerFilter && window.__skeletalLightbox && window.__dragMode, null, { timeout: 30000 });
    await page.evaluate(() => window.__setInputPanelOpen(false));

    // 合成候选：同骨架立体变体（2-丁烯 E/Z/未指定、2-丁醇 R/S）+ 两个单条骨架
    const mk = (name, smiles, isoSmiles) => ({ name, formula: 'C4H8', smiles, isoSmiles, cond: '', cid: 0 });
    const ITEMS = [
        mk('(E)-but-2-ene', 'CC=CC', 'C/C=C/C'),
        mk('(Z)-but-2-ene', 'CC=CC', 'C/C=C\\C'),
        mk('but-2-ene', 'CC=CC', 'CC=CC'),
        mk('(2R)-butan-2-ol', 'CCC(C)O', 'CC[C@H](C)O'),
        mk('(2S)-butan-2-ol', 'CCC(C)O', 'CC[C@@H](C)O'),
        mk('cyclobutane', 'C1CCC1', 'C1CCC1'),
        mk('but-1-ene', 'C=CCC', 'C=CCC'),
    ];
    const openSynthetic = async (items) => {
        await page.evaluate((data) => window.__showIsomerPanel('C4H8', data), items);
        await page.waitForFunction(() => {
            const p = document.getElementById('isomer-panel');
            return p && getComputedStyle(p).display !== 'none' && document.querySelectorAll('#isomer-list label').length > 0;
        }, null, { timeout: 15000 });
        await page.waitForFunction(() => window.__ddAnim.idle(), null, { timeout: 5000 }).catch(() => {});
    };
    const rowSnap = () => page.evaluate(() => Array.from(document.querySelectorAll('#isomer-list label')).map(r => ({
        name: (r.querySelector('.iso-name') || {}).textContent || '',
        vis: r.style.display !== 'none',
        groupSize: r._isoGroupSize,
        isRep: r._isoIsRep,
        stereo: !!(r.querySelector('.iso-stereo')),
        badge: r._isoMergedBadge ? { txt: r._isoMergedBadge.textContent, disp: r._isoMergedBadge.style.display, title: r._isoMergedBadge.title } : null,
        checked: r.querySelector('input[type="checkbox"]').checked,
    })));
    const stateSnap = () => page.evaluate(() => ({
        st: window.__isomerFilter.state(),
        status: (document.getElementById('isomer-filter-status') || {}).textContent || '',
        tray: Array.from(document.querySelectorAll('#isomer-tray-chips .isof-sel')).map(c => ({ kind: c.dataset.kind, key: c.dataset.key, txt: c.textContent })),
        disabled: document.querySelectorAll('#isomer-stereo-types .isof-chip.isof-disabled').length,
    }));

    // ============ A 分析器与面板结构 ============
    const ana = await page.evaluate(() => ({
        geo: window.__isomerFilter.analyze('C/C=C/C').stereo,
        chiral: window.__isomerFilter.analyze('CC[C@H](C)O').stereo,
        unspec: window.__isomerFilter.analyze('CC=CC').stereo,
        def: window.__isomerFilter.state(),
    }));
    ok('A1 分析器捕获立体标记：/→顺反、@→手性、无标记→未指定；默认考虑立体开启',
        ana.geo.geo === true && ana.geo.chiral === false && ana.geo.specified === true
        && ana.chiral.chiral === true && ana.chiral.geo === false && ana.chiral.specified === true
        && ana.unspec.geo === false && ana.unspec.chiral === false && ana.unspec.specified === false
        && ana.def.stereoConsider === true && ana.def.stereoTypes.length === 0, ana);

    await openSynthetic(ITEMS);
    const a2 = await page.evaluate(() => ({
        chips: Array.from(document.querySelectorAll('#isomer-stereo-types .isof-chip')).map(c => ({ key: c.dataset.key, scope: c.dataset.scope, txt: c.textContent })),
        consider: document.getElementById('isomer-stereo-consider').checked,
        empty: getComputedStyle(document.getElementById('isomer-stereo-empty')).display,
    }));
    ok('A2 结果面板立体条件组：开关开启 + 顺反/手性/未指定 3 个类型 chip',
        a2.consider === true && a2.chips.length === 3
        && a2.chips.map(c => c.key).join(',') === 'geo,chiral,unspec'
        && a2.chips.every(c => c.scope === 's' && c.txt.length > 0), a2);

    // ============ B 拆分/合并 + 类型筛选 ============
    const b1 = await rowSnap();
    const buteneE = b1.find(r => /\(E\)-but-2-ene/.test(r.name));
    const buteneZ = b1.find(r => /\(Z\)-but-2-ene/.test(r.name));
    const buteneU = b1.find(r => /^but-2-ene/.test(r.name));
    ok('B1 默认拆分：7 行全可见；2-丁烯组 size=3 代表行为「未指定」；无合并徽标显示',
        b1.length === 7 && b1.every(r => r.vis)
        && buteneE && buteneE.groupSize === 3 && buteneE.isRep === false
        && buteneZ && buteneZ.groupSize === 3 && buteneZ.isRep === false
        && buteneU && buteneU.groupSize === 3 && buteneU.isRep === true
        && b1.filter(r => r.badge && r.badge.disp !== 'none').length === 0
        && b1.filter(r => r.badge).length === 2,
        { n: b1.length, rep: buteneU && buteneU.isRep, badges: b1.filter(r => r.badge).map(r => r.badge) });

    await page.click('#isomer-stereo-consider');
    await page.waitForTimeout(120);
    const b2rows = await rowSnap();
    const b2st = await stateSnap();
    const mergedBadges = b2rows.filter(r => r.badge && r.badge.disp !== 'none');
    ok('B2 关闭「考虑立体异构」：7 行合并为 4 行；徽标标注 3/2 个立体异构体；类型 chip 全部置灰',
        b2rows.filter(r => r.vis).length === 4
        && b2st.status === '显示 4 / 4 条'
        && mergedBadges.length === 2
        && mergedBadges.some(b => b.badge.txt === '3 个立体异构体' && /C\/C=C\/C/.test(b.badge.title) && /CC=CC/.test(b.badge.title))
        && mergedBadges.some(b => b.badge.txt === '2 个立体异构体' && /@/.test(b.badge.title))
        && b2st.disabled === 3 && b2rows.find(r => /^but-2-ene/.test(r.name)).vis === true,
        { vis: b2rows.filter(r => r.vis).map(r => r.name), status: b2st.status, badges: mergedBadges.map(b => b.badge), disabled: b2st.disabled });

    await page.evaluate(() => document.querySelector('#isomer-stereo-types .isof-chip[data-key="geo"]').click());
    await page.waitForTimeout(80);
    const b3 = await stateSnap();
    ok('B3 关闭状态下点击类型 chip 无效（不进入条件/托盘）',
        b3.st.stereoConsider === false && b3.st.stereoTypes.length === 0 && b3.tray.length === 0, { st: b3.st, tray: b3.tray });

    await page.click('#isomer-stereo-consider');
    await page.waitForTimeout(120);
    const b4rows = await rowSnap();
    const b4st = await stateSnap();
    ok('B4 重新开启：恢复 7 行拆分；徽标隐藏；类型 chip 恢复可用',
        b4rows.filter(r => r.vis).length === 7
        && b4rows.filter(r => r.badge && r.badge.disp !== 'none').length === 0
        && b4st.disabled === 0 && b4st.status === '显示 7 / 7', { status: b4st.status, disabled: b4st.disabled });

    await page.click('#isomer-stereo-types .isof-chip[data-key="geo"]');
    await page.waitForTimeout(100);
    const b5 = await stateSnap();
    ok('B5 「顺反」筛选：仅 E/Z 两条可见，托盘出现立体条件 chip',
        b5.st.stereoTypes.join(',') === 'geo' && b5.status === '显示 2 / 7'
        && b5.tray.some(t => t.kind === 's' && t.key === 'geo' && t.txt.indexOf('顺反') >= 0),
        { st: b5.st.stereoTypes, status: b5.status, tray: b5.tray });

    await page.click('#isomer-stereo-types .isof-chip[data-key="chiral"]');
    await page.waitForTimeout(100);
    const b6a = await stateSnap();
    await page.selectOption('#isomer-filter-mode', 'any');
    await page.waitForTimeout(100);
    const b6b = await stateSnap();
    ok('B6 顺反+手性：满足全部=0 行，满足任一=4 行（参与既有模式语义）',
        b6a.status === '显示 0 / 7' && b6b.status === '显示 4 / 7', { all: b6a.status, any: b6b.status });

    await page.click('#isomer-stereo-consider');
    await page.waitForTimeout(120);
    const b7off = await stateSnap();
    await page.click('#isomer-stereo-consider');
    await page.waitForTimeout(120);
    const b7on = await stateSnap();
    ok('B7 条件生效中切合并：立体 chip 从托盘隐藏（不参与）；切回后恢复筛选',
        b7off.st.stereoConsider === false && !b7off.tray.some(t => t.kind === 's') && b7off.disabled === 3
        && b7off.status === '显示 4 / 4 条'
        && b7on.st.stereoConsider === true && b7on.tray.filter(t => t.kind === 's').length === 2
        && b7on.status === '显示 4 / 7',
        { off: { tray: b7off.tray.map(t => t.kind + ':' + t.key), status: b7off.status }, on: { tray: b7on.tray.map(t => t.kind + ':' + t.key), status: b7on.status } });

    await page.evaluate(() => {
        Array.from(document.querySelectorAll('#isomer-tray-chips .isof-sel[data-kind="s"] .isof-sel-x')).forEach(x => x.click());
    });
    await page.waitForTimeout(100);
    const b8a = await stateSnap();
    await page.click('#isomer-filter-reset');
    await page.waitForTimeout(100);
    const b8b = await stateSnap();
    ok('B8 托盘 × 移除立体条件恢复正常；重置筛选回到默认（拆分/无类型条件）',
        b8a.st.stereoTypes.length === 0 && b8a.status === '显示 7 / 7'
        && b8b.st.stereoConsider === true && b8b.st.stereoTypes.length === 0 && b8b.st.mode === 'all', { after: b8b.st });

    await page.click('#isomer-stereo-types .isof-chip[data-key="unspec"]');
    await page.waitForTimeout(100);
    const b9 = await page.evaluate(() => ({
        status: document.getElementById('isomer-filter-status').textContent,
        rows: Array.from(document.querySelectorAll('#isomer-list label')).filter(r => r.style.display !== 'none').map(r => ({
            name: (r.querySelector('.iso-name') || {}).textContent || '',
            hasStereo: !!r.querySelector('.iso-stereo'),
        })),
    }));
    ok('B9 「未指定」筛选：仅无立体标记的 3 条可见（含合并代表用到的未指定 2-丁烯）',
        b9.status === '显示 3 / 7' && b9.rows.length === 3 && b9.rows.every(r => !r.hasStereo)
        && b9.rows.some(r => /^but-2-ene/.test(r.name)) && b9.rows.some(r => /cyclobutane/.test(r.name)),
        { status: b9.status, rows: b9.rows });
    await page.click('#isomer-filter-reset');
    await page.waitForTimeout(100);

    await page.click('#isomer-stereo-consider');
    await page.waitForTimeout(120);
    await page.click('#isomer-select-all');
    await page.waitForTimeout(100);
    const b10a = await page.evaluate(() => ({
        cnt: document.getElementById('isomer-count').textContent,
        checked: Array.from(document.querySelectorAll('#isomer-list input[type="checkbox"]')).filter(c => c.checked).length,
        checkedRepOnly: Array.from(document.querySelectorAll('#isomer-list label')).filter(r => r.querySelector('input[type="checkbox"]').checked)
            .every(r => r._isoIsRep === true),
    }));
    await page.click('#isomer-select-all');
    await page.waitForTimeout(80);
    const b10b = await page.evaluate(() => document.getElementById('isomer-count').textContent);
    ok('B10 合并模式全选只作用于 4 条代表行（不选被合并的 E/Z），再次点击清空',
        b10a.cnt === '已选 4 个' && b10a.checked === 4 && b10a.checkedRepOnly && b10b === '已选 0 个', { a: b10a, b: b10b });

    await page.waitForFunction(() => {
        const cvs = Array.from(document.querySelectorAll('#isomer-list canvas'));
        return cvs.filter(c => c.dataset.rendered === '1').length >= 1;
    }, null, { timeout: 15000 }).catch(() => {});
    const lbClick = await page.evaluate(() => {
        const row = Array.from(document.querySelectorAll('#isomer-list label')).find(r => r.style.display !== 'none');
        const th = row && row.querySelector('[data-role="skeletal-thumb"]');
        if (!th) return false;
        th.click();
        return true;
    });
    await page.waitForTimeout(500);
    const b11 = await page.evaluate(() => {
        const s0 = window.__skeletalLightbox.state();
        window.__skeletalLightbox.next();
        const s1 = window.__skeletalLightbox.state();
        for (let i = 0; i < 4; i++) window.__skeletalLightbox.next();
        const s2 = window.__skeletalLightbox.state();
        window.__hideSkeletalLightbox();
        return { s0, s1, s2 };
    });
    ok('B11 合并模式大图查看器只在本组 4 条可见代表间切换（循环）',
        lbClick && b11.s0.open && b11.s0.total === 4 && b11.s1.total === 4
        && b11.s2.total === 4 && b11.s2.index >= 0 && b11.s2.index < 4,
        { click: lbClick, s0: { total: b11.s0.total, index: b11.s0.index }, s1: b11.s1.index, s2: b11.s2.index });
    await page.waitForFunction(() => window.__ddAnim.idle(), null, { timeout: 5000 }).catch(() => {});

    // ============ C 组内无「未指定」条目：代表行取首条，徽标仍显示组大小 ============
    const ITEMS2 = [
        mk('(2R)-butan-2-ol', 'CCC(C)O', 'CC[C@H](C)O'),
        mk('(2S)-butan-2-ol', 'CCC(C)O', 'CC[C@@H](C)O'),
        mk('cyclobutane', 'C1CCC1', 'C1CCC1'),
    ];
    await openSynthetic(ITEMS2);
    await page.click('#isomer-stereo-consider');
    await page.waitForTimeout(120);
    const c1 = await rowSnap();
    const cRep = c1.find(r => /\(2R\)-butan-2-ol/.test(r.name));
    const cS = c1.find(r => /\(2S\)-butan-2-ol/.test(r.name));
    ok('C1 组内无「未指定」条目时取首条作代表：R 可见、S 被合并，徽标 2 个立体异构体',
        c1.filter(r => r.vis).length === 2 && cRep && cRep.vis && cRep.isRep && cS && !cS.vis
        && cRep.badge && cRep.badge.txt === '2 个立体异构体' && cRep.badge.disp !== 'none',
        { vis: c1.filter(r => r.vis).map(r => r.name), repBadge: cRep && cRep.badge });

    // ============ D 检索前筛选：立体控件 + 真实合并去重 + 条件带入 ============
    await page.evaluate(() => window.__isomerPresearch.open('C4H8'));
    await page.waitForFunction(() => {
        const p = document.getElementById('isomer-pre-panel');
        return p && getComputedStyle(p).display !== 'none' && document.querySelectorAll('#isomer-pre-stereo-types .isof-chip').length === 3;
    }, null, { timeout: 15000 });
    await page.evaluate(() => window.__isomerPresearch.reset());
    const d1a = await page.evaluate(() => ({
        consider: document.getElementById('isomer-pre-stereo-consider').checked,
        chips: Array.from(document.querySelectorAll('#isomer-pre-stereo-types .isof-chip')).map(c => c.dataset.key),
    }));
    await page.click('#isomer-pre-stereo-consider');
    await page.waitForTimeout(120);
    const d1b = await page.evaluate(() => ({
        st: window.__isomerPresearch.state(),
        disabled: document.querySelectorAll('#isomer-pre-stereo-types .isof-chip.isof-disabled').length,
    }));
    ok('D1 检索前面板：3 个立体 chip；关闭开关后条件关闭且 chip 置灰',
        d1a.consider === true && d1a.chips.join(',') === 'geo,chiral,unspec'
        && d1b.st.filter.stereoConsider === false && d1b.disabled === 3, { a: d1a, b: d1b });

    // 先取真实候选总数（拆分口径），用于对照合并检索结果
    const live = await page.evaluate(async () => {
        const r = await window.__fetchFormulaIsomers('C4H8');
        const topo = new Set((r.items || []).map(i => i.smiles));
        return { n: (r.items || []).length, topo: topo.size };
    });

    await page.evaluate(() => window.__isomerPresearch.start());
    await page.waitForFunction(() => {
        const p = document.getElementById('isomer-panel');
        const t = document.getElementById('isomer-panel-title');
        return p && getComputedStyle(p).display !== 'none' && t && t.textContent.indexOf('C₄H₈') >= 0
            && document.querySelectorAll('#isomer-list label').length > 0;
    }, null, { timeout: 120000 });
    await page.waitForTimeout(400);
    const d2 = await page.evaluate(() => ({
        pre: window.__isomerPresearch.state(),
        rows: document.querySelectorAll('#isomer-list label').length,
        st: window.__isomerFilter.state(),
        disabled: document.querySelectorAll('#isomer-stereo-types .isof-chip.isof-disabled').length,
        status: document.getElementById('isomer-filter-status').textContent,
        names: Array.from(document.querySelectorAll('#isomer-list .iso-name')).map(n => n.textContent),
    }));
    ok('D2 合并检索：真实 C4H8 按骨架去重（结果数 = 拓扑骨架数 < 拆分数），条件带入结果面板',
        live.n >= 7 && d2.rows === live.topo && d2.pre.matches === live.topo
        && d2.st.stereoConsider === false && d2.disabled === 3
        && d2.names.filter(n => /but-2-ene/.test(n) && !/\(E\)|\(Z\)/.test(n)).length === 1,
        { live, rows: d2.rows, matches: d2.pre.matches, status: d2.status, stereoConsider: d2.st.stereoConsider });

    // ============ E 手机布局：折叠条展开后立体条件可操作 ============
    await page.setViewportSize({ width: 375, height: 667 });
    await openSynthetic(ITEMS);
    await page.waitForTimeout(300);
    const e1a = await page.evaluate(() => {
        const p = document.getElementById('isomer-panel');
        const r = p.getBoundingClientRect();
        return {
            collapsed: document.getElementById('isomer-filter').classList.contains('isof-collapsed'),
            toggleVisible: getComputedStyle(document.getElementById('isomer-filter-toggle')).display !== 'none',
            rect: { l: r.left, t: r.top, r: r.right, b: r.bottom },
            overflowX: document.documentElement.scrollWidth - window.innerWidth,
        };
    });
    await page.click('#isomer-filter-toggle');
    await page.waitForTimeout(250);
    await page.click('#isomer-stereo-consider');
    await page.waitForTimeout(150);
    const e1b = await page.evaluate(() => ({
        visible: Array.from(document.querySelectorAll('#isomer-list label')).filter(r => r.style.display !== 'none').length,
        status: document.getElementById('isomer-filter-status').textContent,
        overflowX: document.documentElement.scrollWidth - window.innerWidth,
        panelInside: (() => {
            const r = document.getElementById('isomer-panel').getBoundingClientRect();
            return r.left >= 0 && r.right <= window.innerWidth + 1 && r.top >= 0 && r.bottom <= window.innerHeight + 1;
        })(),
    }));
    ok('E1 375×667：面板不超屏/无横向溢出；展开条件栏后可关闭合并并正确显示',
        e1a.collapsed && e1a.toggleVisible && e1a.rect.r <= 376 && e1a.rect.b <= 668 && e1a.overflowX <= 0
        && e1b.visible === 4 && e1b.status === '显示 4 / 4 条' && e1b.overflowX <= 0 && e1b.panelInside,
        { a: e1a, b: e1b });

    // ============ F 33 例几何回归 + 零 console ============
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.evaluate(() => { window.lastRunResults = null; setTimeout(() => { try { runAllExamplesAndTests(); } catch (e) {} }, 0); });
    await page.waitForFunction(() => !!window.lastRunResults && Array.isArray(window.lastRunResults.results)
        && window.lastRunResults.results.length >= 33, null, { timeout: 240000 }).catch(() => {});
    const auto = await page.evaluate(() => {
        const lrr = window.lastRunResults;
        if (!lrr || !Array.isArray(lrr.results)) return null;
        return { n: lrr.results.length, fails: lrr.results.filter(r => !r.pass).map(r => r.example) };
    });
    ok('F1 页面 33 例几何自测全过' + (auto ? '（' + (auto.n - auto.fails.length) + '/' + auto.n + '）' : ''),
        !!auto && auto.n >= 33 && auto.fails.length === 0, auto ? (auto.fails.length ? auto.fails : undefined) : { lastRunResults: 'missing' });
    ok('F2 零 console 错误', errs.length === 0, { errs: errs.slice(0, 3), extNet: netErrs.length });

    console.log(results.join('\n'));
    const failed = results.filter(r => r.startsWith('FAIL'));
    console.log(failed.length ? ('RESULT: ' + failed.length + ' FAILED') : 'RESULT: ALL PASS');
    await browser.close();
    process.exit(failed.length ? 1 : 0);
})();
