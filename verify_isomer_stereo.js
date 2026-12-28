// verify_isomer_stereo.js — 同分异构体检索/生成保留立体异构（2026-12-11）
// S 检索层（isoSmiles 字段 + 去重键） / G 顺反 3D 与 UI 生成 / C 手性 3D 与 UI 生成 /
// T 缩略图与大图（SmilesDrawer 立体渲染） / D 33 例几何自测 / E 零 console 错误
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
    await page.waitForFunction(() => window.__fetchFormulaIsomers && window.__fetchPubChem3DByIsomericSmiles
        && window.__dragMode && window.__chirality && window.__skeletalLightbox, null, { timeout: 30000 });

    // 页面内公用探针：取当前分子前 n 个原子里 C=C 两端甲基的二面角（|度|）
    await page.evaluate(() => {
        window.__probeDihedral = function (sliceStart, sliceEnd) {
            const at = window.__dragMode.atoms().slice(sliceStart, sliceEnd);
            const dist = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
            const cs = at.filter(a => a.t === 'C');
            let dbl = null;
            for (let i = 0; i < cs.length; i++) for (let j = i + 1; j < cs.length; j++) {
                const d = dist(cs[i].p, cs[j].p);
                if (d > 1.2 && d < 1.45) dbl = [cs[i], cs[j]];
            }
            if (!dbl) return null;
            const pick = (c, other) => cs.find(x => x !== c && x !== other && (() => {
                const d = dist(c.p, x.p); return d > 1.35 && d < 1.62;
            })());
            const x = pick(dbl[0], dbl[1]), y = pick(dbl[1], dbl[0]);
            if (!x || !y) return null;
            const sub = (u, v) => [u[0] - v[0], u[1] - v[1], u[2] - v[2]];
            const dot = (u, v) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
            const cross = (u, v) => [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
            const norm = u => { const l = Math.hypot(u[0], u[1], u[2]); return [u[0] / l, u[1] / l, u[2] / l]; };
            const p0 = x.p, p1 = dbl[0].p, p2 = dbl[1].p, p3 = y.p;
            const b0 = sub(p0, p1), b1 = sub(p2, p1), b2 = sub(p3, p2);
            const b1n = norm(b1);
            const v = sub(b0, b1n.map(k => k * dot(b0, b1n)));
            const w = sub(b2, b1n.map(k => k * dot(b2, b1n)));
            const ang = Math.atan2(dot(cross(b1n, v), w), dot(v, w)) * 180 / Math.PI;
            return Math.abs(ang);
        };
    });

    // ============ S 检索层：C4H8 保留 E/Z + 未指定立体 ============
    const api = await page.evaluate(async () => {
        const r = await window.__fetchFormulaIsomers('C4H8');
        return {
            ok: r.ok,
            n: (r.items || []).length,
            items: (r.items || []).map(i => ({ name: i.name, smiles: i.smiles, iso: i.isoSmiles, cond: i.cond }))
        };
    });
    const eIt = api.items.find(i => /\(E\)-but-2-ene$/i.test(i.name));
    const zIt = api.items.find(i => /\(Z\)-but-2-ene$/i.test(i.name));
    const uIt = api.items.find(i => /^but-2-ene$/i.test(i.name));
    ok('S1 C4H8 检索保留 (E)/(Z)/未指定 2-丁烯三条', api.ok && !!eIt && !!zIt && !!uIt && api.n >= 7
        && eIt.iso === 'C/C=C/C' && zIt.iso === 'C/C=C\\C' && uIt.iso === 'CC=CC',
        { n: api.n, e: eIt && eIt.iso, z: zIt && zIt.iso, u: uIt && uIt.iso });
    ok('S2 拓扑 smiles 仍为剥立体式（分析器/结构简式口径）',
        !!eIt && !!zIt && eIt.smiles === 'CC=CC' && zIt.smiles === 'CC=CC'
        && typeof eIt.cond === 'string' && eIt.cond.length > 0,
        { e: eIt && eIt.smiles, z: zIt && zIt.smiles, cond: eIt && eIt.cond });
    const isoLeft = api.items.filter(i => /\[\d+[A-Za-z]/.test(i.iso || '') || /deuterio|tritio/i.test(i.name));
    ok('S3 氘代/氚代/同位素候选仍被过滤', isoLeft.length === 0, isoLeft.slice(0, 3));

    // ============ G 顺反：3D 直取 + UI 勾选生成 ============
    const geo = await page.evaluate(async () => {
        const grab = async (iso) => {
            const st = await window.__fetchPubChem3DByIsomericSmiles(iso);
            if (!st) return { ok: false };
            window.__generateFrom3D(st);
            return { ok: true, n: window.__dragMode.atoms().length, dih: window.__probeDihedral(0, 999) };
        };
        const e = await grab('C/C=C/C');
        const z = await grab('C/C=C\\C');
        return { e, z };
    });
    ok('G1 3D 直取：E-2-丁烯二面角 ≈ 180°', geo.e.ok && geo.e.n === 12 && geo.e.dih !== null && geo.e.dih > 150, geo.e);
    ok('G2 3D 直取：Z-2-丁烯二面角 ≈ 0°', geo.z.ok && geo.z.n === 12 && geo.z.dih !== null && geo.z.dih < 30, geo.z);

    const openFormula = async (formula, minRows, titleSub) => {
        await page.evaluate(() => window.__setInputPanelOpen(true));
        await page.fill('#formula-input', formula);
        await page.press('#formula-input', 'Enter');
        await page.waitForFunction(({ minRows, titleSub }) => {
            const p = document.getElementById('isomer-panel');
            const t = document.getElementById('isomer-panel-title');
            return p && getComputedStyle(p).display !== 'none' && t && t.textContent.indexOf(titleSub) >= 0
                && document.querySelectorAll('#isomer-list label').length >= minRows;
        }, { minRows, titleSub }, { timeout: 90000 });
        await page.waitForTimeout(500);
    };
    const readRows = () => page.evaluate(() => Array.from(document.querySelectorAll('#isomer-list label')).map(r => {
        const canvas = r.querySelector('[data-role="skeletal-thumb"] canvas');
        return {
            text: r.textContent,
            badge: !!r.querySelector('.iso-stereo'),
            smi: canvas ? canvas.dataset.smiles : null,
            rendered: !!(canvas && canvas.dataset.rendered === '1')
        };
    }));

    await openFormula('C4H8', 7, 'C\u2084H\u2088');
    await page.waitForFunction(() => {
        const cvs = Array.from(document.querySelectorAll('#isomer-list canvas'));
        return cvs.filter(c => c.dataset.rendered === '1').length >= 2;
    }, null, { timeout: 15000 }).catch(() => {});
    const ui = await readRows();
    const rowE = ui.find(r => r.text.indexOf('C/C=C/C') >= 0);
    const rowZ = ui.find(r => r.text.indexOf('C/C=C\\C') >= 0);
    ok('G3 UI C4H8 列表含 E/Z 两条（isoSmiles 展示 + 「立体」徽标）',
        ui.length >= 7 && !!rowE && !!rowZ && rowE.badge && rowZ.badge
        && ui.filter(r => r.badge).length >= 2,
        { n: ui.length, badges: ui.filter(r => r.badge).length });
    ok('G4 立体候选缩略图按 isoSmiles 渲染成功（含 / \\）',
        !!rowE && !!rowZ && rowE.rendered && rowZ.rendered
        && rowE.smi === 'C/C=C/C' && rowZ.smi === 'C/C=C\\C',
        { e: rowE && { smi: rowE.smi, rendered: rowE.rendered }, z: rowZ && { smi: rowZ.smi, rendered: rowZ.rendered } });

    // T 大图查看器：isoSmiles 渲染 + 拓扑式可查
    const lbClicked = await page.evaluate(() => {
        const rows = Array.from(document.querySelectorAll('#isomer-list label'));
        const r = rows.find(r => r.textContent.indexOf('C/C=C/C') >= 0);
        const th = r && r.querySelector('[data-role="skeletal-thumb"]');
        if (!th) return false;
        th.click();
        return true;
    });
    await page.waitForTimeout(800);
    const lb = await page.evaluate(() => window.__skeletalLightbox.state());
    ok('T1 大图使用立体 SMILES 且渲染成功', lbClicked && lb.open && lb.smiles === 'C/C=C/C'
        && lb.topology === 'CC=CC' && lb.rendered === true, lb);
    await page.evaluate(() => window.__hideSkeletalLightbox());
    await page.waitForFunction(() => getComputedStyle(document.getElementById('skeletal-lightbox')).display === 'none', null, { timeout: 5000 }).catch(() => {});

    // G5 UI 勾选 E+Z 两个候选并生成（keepExisting 并排）→ 两颗分子分别 trans/cis
    await page.evaluate(() => {
        const rows = Array.from(document.querySelectorAll('#isomer-list label'));
        rows.forEach(r => {
            const cb = r.querySelector('input[type="checkbox"]');
            if (cb && cb.checked) cb.click();
        });
        const e = rows.find(r => r.textContent.indexOf('C/C=C/C') >= 0);
        const z = rows.find(r => r.textContent.indexOf('C/C=C\\C') >= 0);
        if (e) e.querySelector('input[type="checkbox"]').click();
        if (z) z.querySelector('input[type="checkbox"]').click();
    });
    await page.click('#btn-isomer-generate');
    await page.waitForFunction(() => window.__dragMode.atoms().length >= 24, null, { timeout: 60000 });
    const g5 = await page.evaluate(() => ({
        n: window.__dragMode.atoms().length,
        d0: window.__probeDihedral(0, 12),
        d1: window.__probeDihedral(12, 24)
    }));
    ok('G5 UI 勾选 E+Z 生成两颗分子：先 trans 后 cis',
        g5.n === 24 && g5.d0 !== null && g5.d1 !== null && g5.d0 > 150 && g5.d1 < 30, g5);

    // ============ C 手性：C4H10O 的 (2R)/(2S)-2-丁醇 ============
    await openFormula('C4H10O', 8, 'C\u2084H\u2081\u2080O');
    const chUi = await readRows();
    const rowR = chUi.find(r => /\(2R\)-butan-2-ol/i.test(r.text));
    const rowS = chUi.find(r => /\(2S\)-butan-2-ol/i.test(r.text));
    ok('C1 UI C4H10O 保留 (2R)/(2S)-2-丁醇两条（isoSmiles 含 @）',
        !!rowR && !!rowS && rowR.badge && rowS.badge
        && /@/.test(rowR.smi || '') && /@/.test(rowS.smi || '') && rowR.smi !== rowS.smi,
        { R: rowR && rowR.smi, S: rowS && rowS.smi });
    await page.evaluate(() => {
        const rows = Array.from(document.querySelectorAll('#isomer-list label'));
        const r = rows.find(r => /\(2R\)-butan-2-ol/i.test(r.textContent));
        const s = rows.find(r => /\(2S\)-butan-2-ol/i.test(r.textContent));
        if (r) r.querySelector('input[type="checkbox"]').click();
        if (s) s.querySelector('input[type="checkbox"]').click();
    });
    await page.click('#btn-isomer-generate');
    await page.waitForFunction(() => window.__dragMode.atoms().length >= 30, null, { timeout: 60000 });
    const c2 = await page.evaluate(() => {
        const centers = window.__chirality.all(0.01)
            .filter(r => r.types.slice().sort().join(',') === 'C,C,H,O');
        return {
            n: window.__dragMode.atoms().length,
            centers: centers.map(c => ({ id: c.id, sign: c.sign, det: c.det }))
        };
    });
    ok('C2 UI 勾选 R+S 生成两颗手性分子，构型符号相反',
        c2.n === 30 && c2.centers.length === 2
        && c2.centers[0].sign !== 0 && c2.centers[0].sign === -c2.centers[1].sign, c2);

    // ============ D 33 例几何自测回归（3 参 waitForFunction） ============
    await page.evaluate(() => { window.lastRunResults = null; setTimeout(() => { try { runAllExamplesAndTests(); } catch (e) {} }, 0); });
    await page.waitForFunction(() => !!window.lastRunResults && Array.isArray(window.lastRunResults.results)
        && window.lastRunResults.results.length >= 33, null, { timeout: 240000 }).catch(() => {});
    const auto = await page.evaluate(() => {
        const lrr = window.lastRunResults;
        if (!lrr || !Array.isArray(lrr.results)) return null;
        return { n: lrr.results.length, fails: lrr.results.filter(r => !r.pass).map(r => r.example) };
    });
    if (auto) {
        ok('D1 页面 33 例自测全过（' + (auto.n - auto.fails.length) + '/' + auto.n + '）',
            auto.n >= 33 && auto.fails.length === 0, auto.fails.length ? auto.fails : undefined);
    } else ok('D1 页面自测结果可读', false, { lastRunResults: 'missing' });

    ok('E1 零 console 错误', errs.length === 0, { errs: errs.slice(0, 3), extNet: netErrs.length });
    console.log(results.join('\n'));
    const failed = results.filter(r => r.startsWith('FAIL'));
    console.log(failed.length ? ('RESULT: ' + failed.length + ' FAILED') : 'RESULT: ALL PASS');
    await browser.close();
    process.exit(failed.length ? 1 : 0);
})();
