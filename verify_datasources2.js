// 验证：扩展在线数据源第二批（球棍模型4.html 2026-12-30）
//   D1 接口就绪：__resolveOpsinSmiles / __resolveChebiSmiles / __resolveWikidataSmiles
//   D2 OPSIN：IUPAC 系统名 → 带立体 SMILES；俗名 aspirin → not_found
//   D3 ChEBI（EBI Search）：caffeine → chebiId 27732 + SMILES；严格精确匹配（前缀/垃圾输入 not_found）
//   D4 Wikidata：中文 label（布洛芬 → Q186969 / CID 3672）、CAS 50-78-2 → Q18216 / CID 2244、
//      InChIKey → Q18216 / CID 2244、二甲双胍多 CID 聚合取最小 4091
//   D5 mock 兜底链：阻断前序源后 OPSIN → ethan-1-ol、ChEBI → caffeine、
//      Wikidata → ibuprofen（均返回各自 source）
//   D6 CJK 快路径：resolveNameToSmiles('布洛芬') 直接走 Wikidata 并带 cid
//   D7 前端分流豁免：CAS / InChIKey 不被 precheckNameInput 拦截
//   D8 E2E 名称框：50-78-2 → 阿司匹林 21 原子 C9H8O4
//   D9 E2E 名称框：InChIKey → 阿司匹林 21 原子 C9H8O4
//   D10 E2E 名称框：布洛芬 → 33 原子 C13H18O2（不被误译/误路由到蛋白）
//   D11 未知名称 resolveNameToSmiles 返回 not_found（不抛异常）
//   D12 33 例几何自测全过
//   D13 零 console / pageerror
// 运行: cmd /c "node verify_datasources2.js > verify_datasources2.log 2>&1"
const { chromium } = require('playwright-core');

const URL = 'http://127.0.0.1:8000/%E7%90%83%E6%A3%8D%E6%A8%A1%E5%9E%8B4.html?noauto=1&v=datasources2';

(async () => {
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const results = [];
    const errs = [];
    page.on('pageerror', e => errs.push('pageerror: ' + e.message));
    page.on('console', m => {
        if (m.type() === 'error' && !/Failed to load resource|blocked by CORS policy/.test(m.text())) errs.push('console: ' + m.text());
    });

    const ok = (name, cond, extra) => {
        const line = (cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? '  ' + JSON.stringify(extra) : '');
        results.push(line);
        console.log(line);
    };
    const genByName = (name) => page.evaluate(async (name) => {
        document.getElementById('btn-clear-molecule').click();
        document.getElementById('name-input').value = name;
        const smi = document.getElementById('smiles-input');
        if (smi) smi.value = '';
        const f = document.getElementById('formula-input');
        if (f) f.value = '';
        const r = await window.__generateFromInput();
        const pos = window.__diag.atomPositions();
        return { ok: r === true || !!(r && r.ok), atoms: pos.length, h: pos.filter(a => a.type === 'H').length, formula: window.__statusBar().formula, toast: (document.getElementById('toast-message') || {}).textContent || '' };
    }, name);

    await page.goto(URL, { waitUntil: 'networkidle', timeout: 60000 });
    await page.waitForFunction(() => !!(window.__diag && window.__resolveOpsinSmiles && window.__resolveChebiSmiles && window.__resolveWikidataSmiles && window.__resolveNameToSmiles), null, { timeout: 60000 });
    await page.evaluate(() => window.__setInputPanelOpen(false));

    // ---------------- D1 接口 ----------------
    const d1 = await page.evaluate(() => ({
        opsin: typeof window.__resolveOpsinSmiles,
        chebi: typeof window.__resolveChebiSmiles,
        wikidata: typeof window.__resolveWikidataSmiles,
        unified: typeof window.__resolveNameToSmiles
    }));
    ok('D1 三个新数据源接口就绪',
        d1.opsin === 'function' && d1.chebi === 'function' && d1.wikidata === 'function' && d1.unified === 'function', d1);

    // ---------------- D2 OPSIN ----------------
    const d2 = await page.evaluate(async () => {
        const pos = await window.__resolveOpsinSmiles('(2S)-2-aminopropanoic acid');
        const neg = await window.__resolveOpsinSmiles('aspirin');
        return { pos, neg };
    });
    ok('D2 OPSIN IUPAC 名 → 立体 SMILES；aspirin 不识别 → not_found',
        !!(d2.pos && d2.pos.smiles && /@/.test(d2.pos.smiles) && /C\(=O\)O/.test(d2.pos.smiles) && d2.pos.source === 'opsin')
        && !!(d2.neg && d2.neg.error === 'not_found'), d2);

    // ---------------- D3 ChEBI（EBI Search） ----------------
    const d3 = await page.evaluate(async () => {
        const pos = await window.__resolveChebiSmiles('caffeine');
        const prefix = await window.__resolveChebiSmiles('caffeinex');
        const junk = await window.__resolveChebiSmiles('zzqqqxxx123');
        return { pos, prefix, junk };
    });
    ok('D3 ChEBI caffeine → chebiId 27732 + SMILES；前缀/垃圾输入严格拒绝',
        !!(d3.pos && d3.pos.chebiId === '27732' && d3.pos.smiles && !/\*/.test(d3.pos.smiles) && d3.pos.source === 'chebi')
        && !!(d3.prefix && d3.prefix.error === 'not_found')
        && !!(d3.junk && d3.junk.error === 'not_found'), d3);

    // ---------------- D4 Wikidata ----------------
    const d4 = await page.evaluate(async () => {
        const ibu = await window.__resolveWikidataSmiles('布洛芬');
        const cas = await window.__resolveWikidataSmiles('50-78-2');
        const ik = await window.__resolveWikidataSmiles('BSYNRYMUTXBXSQ-UHFFFAOYSA-N');
        const met = await window.__resolveWikidataSmiles('二甲双胍');
        return { ibu, cas, ik, met };
    });
    ok('D4 Wikidata 中文 label / CAS / InChIKey / 多 CID 聚合取最小',
        !!(d4.ibu && d4.ibu.wikidataId === 'Q186969' && d4.ibu.cid === 3672 && d4.ibu.smiles)
        && !!(d4.cas && d4.cas.wikidataId === 'Q18216' && d4.cas.cid === 2244 && d4.cas.smiles)
        && !!(d4.ik && d4.ik.wikidataId === 'Q18216' && d4.ik.cid === 2244 && d4.ik.smiles)
        && !!(d4.met && d4.met.cid === 4091 && d4.met.smiles), d4);

    // ---------------- D5 mock 兜底链 ----------------
    // 用 route 对指定来源返回 404（带 CORS 头），验证 resolveNameToSmiles 的兜底顺序
    const mock = { block: new Set() };
    await page.route('**/*', route => {
        const u = route.request().url();
        const hit = (k, re) => mock.block.has(k) && re.test(u);
        const blocked = hit('pubchem', /pubchem\.ncbi\.nlm\.nih\.gov/) ||
            hit('cactus', /cactus\.nci\.nih\.gov/) ||
            hit('chembl', /ebi\.ac\.uk\/chembl/) ||
            hit('opsin', /ebi\.ac\.uk\/opsin/) ||
            hit('chebi', /ebi\.ac\.uk\/ebisearch/) ||
            hit('wikidata', /query\.wikidata\.org/);
        if (blocked) return route.fulfill({ status: 404, headers: { 'access-control-allow-origin': '*' }, contentType: 'application/json', body: '{}' });
        return route.continue();
    });
    mock.block = new Set(['pubchem', 'cactus', 'chembl']);
    const d5a = await page.evaluate(() => window.__resolveNameToSmiles('ethan-1-ol'));
    ok('D5a mock 阻断前序源 → OPSIN 兜底 ethan-1-ol', !!(d5a && d5a.source === 'opsin' && /^C\(?C\)?O$/.test(d5a.smiles || '')), d5a);
    mock.block = new Set(['pubchem', 'cactus', 'chembl', 'opsin']);
    const d5b = await page.evaluate(() => window.__resolveNameToSmiles('caffeine'));
    ok('D5b mock 阻断至 ChEBI → caffeine 命中 ChEBI 27732', !!(d5b && d5b.source === 'chebi' && d5b.chebiId === '27732' && d5b.smiles), d5b);
    mock.block = new Set(['pubchem', 'cactus', 'chembl', 'opsin', 'chebi']);
    const d5c = await page.evaluate(() => window.__resolveNameToSmiles('ibuprofen'));
    ok('D5c mock 阻断至 Wikidata → ibuprofen 命中 Wikidata', !!(d5c && d5c.source === 'wikidata' && d5c.smiles && /^Q\d+$/.test(d5c.wikidataId || '') && d5c.cid), d5c);
    mock.block = new Set();
    await page.unroute('**/*');

    // ---------------- D6 CJK 快路径 ----------------
    const d6 = await page.evaluate(async () => {
        const t0 = performance.now();
        const r = await window.__resolveNameToSmiles('布洛芬');
        return { r, ms: Math.round(performance.now() - t0) };
    });
    ok('D6 中文名快路径：布洛芬 → Wikidata Q186969 + CID 3672',
        !!(d6.r && d6.r.source === 'wikidata' && d6.r.wikidataId === 'Q186969' && d6.r.cid === 3672 && d6.r.smiles), d6);

    // ---------------- D7 前端分流豁免 ----------------
    const d7 = await page.evaluate(() => ({
        cas: window.__precheckNameInput('50-78-2'),
        ik: window.__precheckNameInput('BSYNRYMUTXBXSQ-UHFFFAOYSA-N'),
        smiStill: window.__precheckNameInput('c1ccccc1'),
        lettersOnly: window.__precheckNameInput('乙醇')
    }));
    ok('D7 CAS / InChIKey 豁免前端预检（SMILES 仍被引导）',
        d7.cas === null && d7.ik === null && !!(d7.smiStill && d7.smiStill.kind === 'looks_smiles') && d7.lettersOnly === null, d7);

    // ---------------- D8 E2E CAS 50-78-2 ----------------
    const d8 = await genByName('50-78-2');
    ok('D8 名称框 50-78-2 → 阿司匹林 21 原子 C9H8O4',
        d8.ok === true && d8.atoms === 21 && d8.formula === 'C9H8O4', d8);

    // ---------------- D9 E2E InChIKey ----------------
    const d9 = await genByName('BSYNRYMUTXBXSQ-UHFFFAOYSA-N');
    ok('D9 名称框 InChIKey → 阿司匹林 21 原子 C9H8O4',
        d9.ok === true && d9.atoms === 21 && d9.formula === 'C9H8O4', d9);

    // ---------------- D10 E2E 布洛芬 ----------------
    const d10 = await genByName('布洛芬');
    ok('D10 名称框 布洛芬 → 33 原子 C13H18O2（3D，不误路由蛋白）',
        d10.ok === true && d10.atoms === 33 && d10.formula === 'C13H18O2' && d10.h === 18, d10);

    // ---------------- D11 未知名称 ----------------
    const d11 = await page.evaluate(async () => {
        const t0 = performance.now();
        const r = await window.__resolveNameToSmiles('XQZWZZ99');
        return { r, ms: Math.round(performance.now() - t0) };
    });
    ok('D11 未知名称 resolveNameToSmiles 返回 not_found（不抛异常）',
        !!(d11.r && (d11.r.error === 'not_found' || d11.r.error === 'network')), d11);

    // ---------------- D12 33 例几何自测 ----------------
    let d12 = null;
    try {
        await page.evaluate(() => window.runAllExamplesAndTests());
        await page.waitForFunction(() => {
            const r = window.lastRunResults;
            return !!(r && r.results && r.results.length === 33);
        }, null, { timeout: 180000 });
        d12 = await page.evaluate(() => ({
            total: window.lastRunResults.results.length,
            passed: window.lastRunResults.results.filter(x => x && x.pass).length,
            fails: window.lastRunResults.results.filter(x => x && !x.pass).map(x => x.example)
        }));
    } catch (e) {
        d12 = { error: String(e && e.message || e).slice(0, 300) };
    }
    ok('D12 33 例几何自测全过', !!d12 && d12.total === 33 && d12.passed === 33, d12);

    // ---------------- D13 零 console ----------------
    ok('D13 零 console / pageerror', errs.length === 0, errs.slice(0, 8));

    const passed = results.filter(l => l.startsWith('PASS ')).length;
    console.log(`\n== verify_datasources2: ${passed}/${results.length} passed ==`);
    await browser.close();
    process.exit(passed === results.length ? 0 : 1);
})().catch(e => { console.error('FATAL', e); process.exit(1); });
