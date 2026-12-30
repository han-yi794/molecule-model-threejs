// 验证：Rubisco 名称生成回归修复（2026-12-30 数据源扩展引入的 Wikidata 超时截胡）
//   R1 Rubisco 直接命中蛋白关键字 → RCSB 1RBA（不访问 Wikidata）
//   R2 不在蛋白关键字表的 rubredoxin：Wikidata 不可达 → network 兜底仍能走 RCSB 1BE7
//   R3 ZH_NAME_FIX 常用中文名（青蒿素）不再先等 Wikidata，仍快速走 PubChem 3D 42 原子
//   R4 33 例几何自测全过
//   R5 零 pageerror / 零真实 console error
// 运行: cmd /c "node verify_rubisco_fix.js > verify_rubisco_fix.log 2>&1"
const { chromium } = require('playwright-core');

const URL = 'http://127.0.0.1:8000/%E7%90%83%E6%A3%8D%E6%A8%A1%E5%9E%8B4.html?noauto=1&v=rubiscofix';

(async () => {
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const results = [];
    const errs = [];
    let wdAttempts = 0;
    page.on('pageerror', e => errs.push('pageerror: ' + e.message));
    page.on('console', m => {
        if (m.type() === 'error' && !/Failed to load resource|blocked by CORS policy|ERR_FAILED/.test(m.text())) errs.push('console: ' + m.text());
    });
    // 模拟当前网络环境：query.wikidata.org 不可达（超时/连接重置）
    await page.route(/query\.wikidata\.org/, route => { wdAttempts++; return route.abort('failed'); });

    const ok = (name, cond, extra) => {
        const line = (cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? '  ' + JSON.stringify(extra) : '');
        results.push(line);
        console.log(line);
    };
    const genByName = (name) => page.evaluate(async (name) => {
        const clearBtn = document.getElementById('btn-clear-molecule');
        if (clearBtn) clearBtn.click();
        document.getElementById('name-input').value = name;
        const smi = document.getElementById('smiles-input');
        if (smi) smi.value = '';
        const f = document.getElementById('formula-input');
        if (f) f.value = '';
        const t0 = performance.now();
        const r = await window.__generateFromInput();
        const ms = Math.round(performance.now() - t0);
        const pos = window.__diag.atomPositions();
        return {
            ok: r === true || !!(r && r.ok),
            atoms: pos.length,
            h: pos.filter(a => a.type === 'H').length,
            formula: window.__statusBar().formula,
            toast: (document.getElementById('toast-message') || {}).textContent || '',
            ms
        };
    }, name);

    await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForFunction(() => !!(window.__diag && window.__resolveNameToSmiles && window.__generateFromProteinNameSearch && window.__generateFromInput), null, { timeout: 60000 });
    await page.evaluate(() => window.__setInputPanelOpen(false));

    // ---------------- R1 Rubisco 直接走 RCSB ----------------
    const wdBeforeR1 = wdAttempts;
    const r1 = await genByName('Rubisco');
    ok('R1 Rubisco → PDB 1RBA 13023 原子（不依赖 Wikidata）',
        !!(r1 && r1.ok && r1.atoms === 13023 && r1.formula === 'C4175H6438N1162O1217S31' && /PDB 1RBA/.test(r1.toast))
        && wdAttempts === wdBeforeR1,
        Object.assign({ wdAttempts: wdAttempts - wdBeforeR1 }, r1));

    // ---------------- R2 network 兜底 → 蛋白检索 ----------------
    const wdBeforeR2 = wdAttempts;
    const r2 = await genByName('rubredoxin');
    ok('R2 rubredoxin（Wikidata 不可达 network）→ 兜底 RCSB 1BE7 786 原子',
        !!(r2 && r2.ok && r2.atoms === 786 && /PDB 1BE7/.test(r2.toast))
        && wdAttempts > wdBeforeR2,
        Object.assign({ wdAttempts: wdAttempts - wdBeforeR2 }, r2));

    // ---------------- R3 ZH_NAME_FIX 中文名跳过 Wikidata 直查 ----------------
    const wdBeforeR3 = wdAttempts;
    const r3 = await genByName('青蒿素');
    ok('R3 青蒿素（ZH_NAME_FIX）→ 42 原子 C15H22O5，不等 Wikidata',
        !!(r3 && r3.ok && r3.atoms === 42 && r3.h === 22 && r3.formula === 'C15H22O5' && r3.ms < 12000)
        && wdAttempts === wdBeforeR3,
        Object.assign({ wdAttempts: wdAttempts - wdBeforeR3 }, r3));

    // ---------------- R4 33 例几何自测 ----------------
    let r4 = null;
    try {
        await page.evaluate(() => window.runAllExamplesAndTests());
        await page.waitForFunction(() => {
            const r = window.lastRunResults;
            return !!(r && r.results && r.results.length === 33);
        }, null, { timeout: 180000 });
        r4 = await page.evaluate(() => ({
            total: window.lastRunResults.results.length,
            passed: window.lastRunResults.results.filter(x => x && x.pass).length,
            fails: window.lastRunResults.results.filter(x => x && !x.pass).map(x => x.example)
        }));
    } catch (e) {
        r4 = { error: String(e && e.message || e).slice(0, 300) };
    }
    ok('R4 33 例几何自测全过', !!r4 && r4.total === 33 && r4.passed === 33, r4);

    // ---------------- R5 零 console ----------------
    ok('R5 零 pageerror / 零真实 console error', errs.length === 0, errs.slice(0, 8));

    const passed = results.filter(l => l.startsWith('PASS ')).length;
    console.log(`\n== verify_rubisco_fix: ${passed}/${results.length} passed ==`);
    await browser.close();
    process.exit(passed === results.length ? 0 : 1);
})().catch(e => { console.error('FATAL', e); process.exit(1); });
