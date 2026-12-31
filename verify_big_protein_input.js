// 验证：大分子名称 / 结构输入健壮性（2026-12-30 大分子检查修复）
//   P1 parsePDB 多模型 NMR 结构（MODEL…ENDMDL×N）只取第一模型，单模型 PDB 不受影响
//   P2 蛋白名（p53 / bcl-2 / bcl2 / p21 …）前端预检豁免，SMILES 仍被引导
//   P3 RCSB 搜索：多词 group AND、204 空响应不抛错、复数回退、物种修饰词回退
//   P4 UniProt：相关度门槛（human growth hormone 拒无关别名半匹配）、INN 别名命中
//      （epoetin alfa → P01588）、复数回退（histones → histone）
//   P5 RCSB 候选按规模预排序（非超限优先、超限按大小升序）+ 取消语义 + UI 路径
//      （取消 toast「已取消生成」；成功走蛋白路线不碰 PubChem）
//   P6 AlphaFold accession 直查（UI 全路径 + 名称 / toast / 来源日志）
//   P7 AlphaFold 超大预测模型确认弹窗（取消 → 「已取消生成」）
//   P8 33 例几何自测全过
//   P9 零 pageerror / 零真实 console error
// 运行: cmd /c "node verify_big_protein_input.js > verify_big_protein_input.log 2>&1"
const { chromium } = require('playwright-core');

const PAGE_URL = 'http://127.0.0.1:8000/%E7%90%83%E6%A3%8D%E6%A8%A1%E5%9E%8B4.html?noauto=1&v=bigprotein';
const CORS = { 'access-control-allow-origin': '*' };

// ---------- 合成 PDB 构造 ----------
function pdbAtom(serial, name, resName, chain, resSeq, x, y, z, el) {
    const padL = (v, n) => String(v).padStart(n, ' ');
    const padR = (v, n) => String(v).padEnd(n, ' ').slice(0, n);
    return 'ATOM  ' + padL(serial, 5) + ' ' + padR(name, 4) + ' ' + padR(resName, 3) + ' ' +
        (chain || 'A') + padL(resSeq, 4) + '    ' +
        Number(x).toFixed(3).padStart(8, ' ') + Number(y).toFixed(3).padStart(8, ' ') + Number(z).toFixed(3).padStart(8, ' ') +
        '  1.00  0.00          ' + padL(el || 'C', 2);
}
function pdbAtomLine(serial, x, y, z, el) {
    return pdbAtom(serial, 'C', 'GLY', 'A', serial, x, y, z, el || 'C');
}
// 小分子量蛋白 PDB：6 个碳 z 字链（间距 1.5Å，仅相邻成键），生成时自动补氢
function makeSmallPdb() {
    const lines = [];
    for (let i = 0; i < 6; i++) lines.push(pdbAtomLine(i + 1, i * 1.5, 0, 0, 'C'));
    lines.push('END');
    return lines.join('\n');
}
// 超大 AlphaFold 模型 PDB：15001 个重原子（间距 4Å 不成键，避免键推断开销）
function makeBigPdb(n) {
    const nAtoms = n || 15001;
    const side = Math.ceil(Math.cbrt(nAtoms));
    const lines = [];
    for (let i = 0; i < nAtoms; i++) {
        const x = (i % side) * 4, y = (Math.floor(i / side) % side) * 4, z = Math.floor(i / (side * side)) * 4;
        lines.push(pdbAtomLine(i + 1, x, y, z, 'C'));
    }
    lines.push('END');
    return lines.join('\n');
}

function queryValues(q) {
    if (!q) return [];
    if (q.type === 'group' && Array.isArray(q.nodes)) return q.nodes.reduce((acc, n) => acc.concat(queryValues(n)), []);
    if (q.parameters && q.parameters.value != null) return [String(q.parameters.value)];
    return [];
}

(async () => {
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const results = [];
    const errs = [];
    const allLogs = [];
    let consoleErrors = 0;

    const netLog = { rcsb: [], data: [], files: [], uniprot: [], afApi: [], hosts: {} };
    const mock = {
        rcsbHandler: null,
        rcsbCounts: {},
        rcsbFiles: {},
        uniprotHandler: null,
        afApi: {},
        afFiles: {},
        pubchem: 0
    };
    const resetNet = () => {
        netLog.rcsb.length = 0; netLog.data.length = 0; netLog.files.length = 0;
        netLog.uniprot.length = 0; netLog.afApi.length = 0; netLog.hosts = {};
        mock.pubchem = 0;
    };
    const resetMock = () => {
        mock.rcsbHandler = null; mock.rcsbCounts = {}; mock.rcsbFiles = {};
        mock.uniprotHandler = null; mock.afApi = {}; mock.afFiles = {};
        resetNet();
    };
    const okJson = (obj) => ({ status: 200, headers: CORS, contentType: 'application/json', body: JSON.stringify(obj) });

    page.on('pageerror', e => errs.push('pageerror: ' + e.message));
    page.on('console', m => {
        const t = m.text();
        allLogs.push(m.type() + ': ' + t);
        if (m.type() === 'error') {
            consoleErrors++;
            if (!/Failed to load resource|blocked by CORS policy|ERR_FAILED|net::ERR/.test(t)) errs.push('console: ' + t);
        }
    });

    // 统一网络 mock：本地页面放行，其余全部拦截（离线确定性 + 记录请求）
    await page.route('**/*', async (route) => {
        const req = route.request();
        const u = req.url();
        try {
            if (u.startsWith('http://127.0.0.1:8000/')) return route.continue();
            const host = new URL(u).hostname;
            netLog.hosts[host] = (netLog.hosts[host] || 0) + 1;
            if (host === 'search.rcsb.org') {
                const qs = new URL(u).searchParams.get('json');
                let parsed = null;
                try { parsed = qs ? JSON.parse(qs) : null; } catch (e) { parsed = null; }
                netLog.rcsb.push(parsed);
                if (mock.rcsbHandler) {
                    const r = await mock.rcsbHandler(parsed);
                    if (r) return route.fulfill(r);
                }
                return route.fulfill({ status: 204, headers: CORS });
            }
            if (host === 'data.rcsb.org') {
                const m = u.match(/\/entry\/([A-Za-z0-9]+)/);
                const id = m ? m[1].toUpperCase() : '';
                netLog.data.push(id);
                if (id in mock.rcsbCounts && mock.rcsbCounts[id] != null) {
                    return route.fulfill(okJson({ rcsb_entry_info: { deposited_atom_count: mock.rcsbCounts[id] } }));
                }
                return route.fulfill({ status: 404, headers: CORS, contentType: 'application/json', body: '{}' });
            }
            if (host === 'files.rcsb.org') {
                const m = u.match(/\/download\/([A-Za-z0-9]+)\.pdb/i);
                const id = m ? m[1].toUpperCase() : '';
                netLog.files.push(id);
                if (id in mock.rcsbFiles) {
                    return route.fulfill({ status: 200, headers: CORS, contentType: 'text/plain', body: mock.rcsbFiles[id] });
                }
                return route.fulfill({ status: 404, headers: CORS, body: '' });
            }
            if (host === 'rest.uniprot.org') {
                const q = new URL(u).searchParams.get('query') || '';
                netLog.uniprot.push(q);
                if (mock.uniprotHandler) {
                    const r = await mock.uniprotHandler(q);
                    if (r) return route.fulfill(r);
                }
                return route.fulfill(okJson({ results: [] }));
            }
            if (host === 'alphafold.ebi.ac.uk') {
                const mApi = u.match(/\/api\/prediction\/([A-Za-z0-9]+)/);
                if (mApi) {
                    const acc = mApi[1].toUpperCase();
                    netLog.afApi.push(acc);
                    if (acc in mock.afApi) return route.fulfill(mock.afApi[acc]);
                    return route.fulfill({ status: 404, headers: CORS, body: '' });
                }
                if (u in mock.afFiles) {
                    return route.fulfill({ status: 200, headers: CORS, contentType: 'text/plain', body: mock.afFiles[u] });
                }
                return route.fulfill({ status: 404, headers: CORS, body: '' });
            }
            if (host === 'pubchem.ncbi.nlm.nih.gov') mock.pubchem++;
            return route.fulfill({ status: 404, headers: CORS, contentType: 'application/json', body: '{}' });
        } catch (e) {
            try { return await route.fulfill({ status: 500, headers: CORS, body: '' }); } catch (e2) { return undefined; }
        }
    });

    const ok = (name, cond, extra) => {
        const line = (cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? '  ' + JSON.stringify(extra) : '');
        results.push(line);
        console.log(line);
    };

    // 页面内：超大分子弹窗监视器（auto='cancel' 自动点取消；null 只记录）
    const installOc = (auto) => page.evaluate((auto) => {
        window.__ocInstall = function (mode) {
            window.__ocTrack = { count: 0, texts: [], auto: mode || null };
            const wrap = document.getElementById('oversize-confirm');
            if (window.__ocObs) window.__ocObs.disconnect();
            window.__ocObs = new MutationObserver(() => {
                if (wrap.style.display === 'flex') {
                    window.__ocTrack.count++;
                    window.__ocTrack.texts.push((document.getElementById('oversize-confirm-text') || {}).textContent || '');
                    if (window.__ocTrack.auto === 'cancel') {
                        setTimeout(() => {
                            const b = document.getElementById('oversize-confirm-cancel');
                            if (b) b.click();
                        }, 5);
                    }
                }
            });
            window.__ocObs.observe(wrap, { attributes: true, attributeFilter: ['style'] });
        };
        window.__ocInstall(auto);
    }, auto);

    const genByName = (name, auto) => page.evaluate(async ({ name, auto }) => {
        const clearBtn = document.getElementById('btn-clear-molecule');
        if (clearBtn) clearBtn.click();
        const ni = document.getElementById('name-input');
        ni.value = name;
        for (const id of ['smiles-input', 'formula-input', 'seq-input']) {
            const el = document.getElementById(id);
            if (el) el.value = '';
        }
        if (window.__ocInstall) window.__ocInstall(auto || null);
        const t0 = performance.now();
        const r = await window.__generateFromInput();
        const ms = Math.round(performance.now() - t0);
        const pos = window.__diag.atomPositions();
        return {
            ok: r === true || !!(r && r.ok),
            atoms: pos.length,
            formula: window.__statusBar().formula,
            toast: (document.getElementById('toast-message') || {}).textContent || '',
            molName: (document.getElementById('molecule-name') || {}).textContent || '',
            oc: window.__ocTrack ? { count: window.__ocTrack.count, texts: window.__ocTrack.texts.slice() } : null,
            ms
        };
    }, { name, auto });

    await page.goto(PAGE_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForFunction(() => !!(window.__diag && window.__parsePDB && window.__precheckNameInput &&
        window.__searchRcsbPdb && window.__fetchUniProtAccession && window.__fetchAlphaFoldPDB &&
        window.__generateFromProteinNameSearch && window.__generateFromInput && window.__oversizeConfirm), null, { timeout: 60000 });
    await page.evaluate(() => window.__setInputPanelOpen(false));

    // ================= P1 parsePDB 多模型 =================
    const p1 = await page.evaluate(() => {
        const mk = (x0) => [
            'MODEL        1',
            'ATOM      1  C   GLY A   1       0.000   0.000   0.000  1.00  0.00           C',
            'ATOM      2  C   GLY A   2       1.500   0.000   0.000  1.00  0.00           C',
            'ATOM      3  C   GLY A   3       3.000   0.000   0.000  1.00  0.00           C',
            'ENDMDL'
        ].join('\n');
        const two = 'MODEL        1\n' +
            'ATOM      1  C   GLY A   1       0.000   0.000   0.000  1.00  0.00           C\n' +
            'ATOM      2  C   GLY A   2       1.500   0.000   0.000  1.00  0.00           C\n' +
            'ATOM      3  C   GLY A   3       3.000   0.000   0.000  1.00  0.00           C\n' +
            'ENDMDL\n' +
            'MODEL        2\n' +
            'ATOM      4  C   GLY A   1      10.000  10.000  10.000  1.00  0.00           C\n' +
            'ATOM      5  C   GLY A   2      11.500  10.000  10.000  1.00  0.00           C\n' +
            'ATOM      6  C   GLY A   3      13.000  10.000  10.000  1.00  0.00           C\n' +
            'ENDMDL\nEND\n';
        const single = [
            'ATOM      1  C   GLY A   1       0.000   0.000   0.000  1.00  0.00           C',
            'ATOM      2  C   GLY A   2       1.500   0.000   0.000  1.00  0.00           C',
            'ATOM      3  C   GLY A   3       3.000   0.000   0.000  1.00  0.00           C',
            'ATOM      4  C   GLY A   4       4.500   0.000   0.000  1.00  0.00           C',
            'END'
        ].join('\n');
        const a = window.__parsePDB(two, { proteinOnly: true, altLocFirst: true });
        const b = window.__parsePDB(single, { proteinOnly: true, altLocFirst: true });
        return {
            multiAtoms: a ? a.atoms.length : -1,
            multiX: a ? a.atoms.map(x => +x.pos.x.toFixed(1)) : [],
            multiBonds: a ? a.bonds.length : -1,
            singleAtoms: b ? b.atoms.length : -1,
            mkOk: typeof mk === 'function'
        };
    });
    ok('P1 parsePDB 多模型只取第一模型（3 原子而非 6）、单模型 PDB 仍解析全部 4 原子',
        p1.multiAtoms === 3 && p1.multiX.join(',') === '0,1.5,3' && p1.multiBonds === 2 && p1.singleAtoms === 4, p1);

    // ================= P2 蛋白名预检豁免 =================
    const p2 = await page.evaluate(() => {
        const list = ['p53', 'bcl-2', 'bcl2', 'p21', 'histones', 'epoetin alfa', 'human growth hormone',
            'myosin', 'Rubisco', 'thrombin', '50-78-2', 'BSYNRYMUTXBXSQ-UHFFFAOYSA-N'];
        const out = {};
        for (const n of list) out[n] = window.__precheckNameInput(n);
        return {
            out,
            smi1: window.__precheckNameInput('c1ccccc1'),
            smi2: window.__precheckNameInput('zzzqqq999'),
            smi3: window.__precheckNameInput('CC(=O)O'),
            ethanol: window.__precheckNameInput('乙醇')
        };
    });
    const p2pass = Object.keys(p2.out).every(k => p2.out[k] === null) &&
        p2.smi1 && p2.smi1.kind === 'looks_smiles' &&
        p2.smi2 && p2.smi2.kind === 'looks_smiles' &&
        p2.smi3 && p2.smi3.kind === 'looks_smiles' &&
        p2.ethanol === null;
    ok('P2 蛋白名（p53/bcl-2/bcl2/p21/…/CAS/InChIKey）预检豁免；SMILES 仍判 looks_smiles', !!p2pass, p2);

    // ================= P3 RCSB 搜索 =================
    resetMock();
    const p3a = await page.evaluate(async () => {
        try {
            const r = await window.__searchRcsbPdb('epoetin alfa');
            return { threw: false, r };
        } catch (e) { return { threw: true, err: String(e && e.message || e) }; }
    });
    const p3aFirst = netLog.rcsb[0] && netLog.rcsb[0].query;
    const p3aOk = !p3a.threw && p3a.r === null &&
        !!(p3aFirst && p3aFirst.type === 'group' && p3aFirst.logical_operator === 'and' &&
            queryValues(p3aFirst).join('|') === 'epoetin|alfa') &&
        netLog.rcsb.some(q => q && q.query && q.query.parameters && q.query.parameters.operator === 'contains_phrase' &&
            q.query.parameters.value === 'epoetin alfa') &&
        netLog.rcsb.length === 3;
    ok('P3a epoetin alfa：首查 group AND 两词（epoetin + alfa）+ phrase 回退；204 空响应不抛错返回 null',
        p3aOk, { threw: p3a.threw, r: p3a.r, reqs: netLog.rcsb.map(q => q && queryValues(q.query)), n: netLog.rcsb.length });

    resetMock();
    mock.rcsbHandler = (parsed) => {
        const vals = queryValues(parsed && parsed.query);
        if (vals.length === 1 && vals[0] === 'histone') return okJson({ result_set: [{ identifier: '1AOI_1' }], total_count: 1 });
        return null;
    };
    const p3b = await page.evaluate(() => window.__searchRcsbPdb('histones'));
    const p3bOk = !!(p3b && p3b.pdbId === '1AOI' && p3b.hits.length === 1 && p3b.hits[0] === '1AOI' && p3b.total === 1) &&
        netLog.rcsb.some(q => queryValues(q && q.query).join('|') === 'histone') &&
        netLog.rcsb.some(q => queryValues(q && q.query).join('|') === 'histones');
    ok('P3b histones：复数 204 → 单数 histone 命中 1AOI（entity 后缀剥离）', p3bOk,
        { r: p3b, reqs: netLog.rcsb.map(q => queryValues(q && q.query)) });

    resetMock();
    mock.rcsbHandler = (parsed) => {
        const vals = queryValues(parsed && parsed.query);
        if (vals.length === 1 && vals[0] === 'histone') return okJson({ result_set: [{ identifier: '1KX5_2' }], total_count: 2 });
        return null;
    };
    const p3c = await page.evaluate(() => window.__searchRcsbPdb('human histone'));
    const p3cReqVals = netLog.rcsb.map(q => queryValues(q && q.query));
    const p3cOk = !!(p3c && p3c.pdbId === '1KX5' && p3c.hits[0] === '1KX5' && p3c.total === 2) &&
        p3cReqVals.some(v => v.length === 2 && v.includes('human') && v.includes('histone')) &&
        p3cReqVals.some(v => v.length === 1 && v[0] === 'histone');
    ok('P3c human histone：两词 204 → 去物种修饰词回退单 token histone 命中 1KX5',
        p3cOk, { r: p3c, reqs: p3cReqVals });

    // ================= P4 UniProt 相关度门槛 =================
    resetMock();
    mock.uniprotHandler = (q) => {
        if (/protein_name:human growth hormone\b/.test(q)) {
            return okJson({
                results: [{
                    primaryAccession: 'Q15645',
                    proteinDescription: {
                        recommendedName: { fullName: { value: 'Pachytene checkpoint protein 2 homolog' } },
                        alternativeNames: [{ fullName: { value: 'Thyroid hormone receptor-associated protein 3' } }]
                    },
                    organism: { scientificName: 'Homo sapiens' }
                }]
            });
        }
        return okJson({ results: [] });
    };
    const p4a = await page.evaluate(() => window.__fetchUniProtAccession('human growth hormone'));
    ok('P4a human growth hormone：仅别名含 hormone 的无关条目（首个主词 growth 未命中）→ null',
        p4a === null && netLog.uniprot.length === 1, { r: p4a, reqs: netLog.uniprot });

    resetMock();
    mock.uniprotHandler = (q) => {
        if (/protein_name:epoetin alfa\b/.test(q)) {
            return okJson({
                results: [{
                    primaryAccession: 'P01588',
                    proteinDescription: {
                        recommendedName: { fullName: { value: 'Erythropoietin' } },
                        innNames: [{ value: 'Epoetin' }]
                    },
                    organism: { scientificName: 'Homo sapiens' }
                }]
            });
        }
        return okJson({ results: [] });
    };
    const p4b = await page.evaluate(() => window.__fetchUniProtAccession('epoetin alfa'));
    ok('P4b epoetin alfa：推荐名 Erythropoietin + INN Epoetin 半匹配 → P01588',
        !!(p4b && p4b.accession === 'P01588' && p4b.proteinName === 'Erythropoietin'), p4b);

    resetMock();
    mock.uniprotHandler = (q) => {
        if (/protein_name:histones\b/.test(q)) return okJson({ results: [] });
        if (/protein_name:histone\b/.test(q)) {
            return okJson({
                results: [{
                    primaryAccession: 'P16401',
                    proteinDescription: { recommendedName: { fullName: { value: 'Histone H1.5' } } },
                    organism: { scientificName: 'Homo sapiens' }
                }]
            });
        }
        return okJson({ results: [] });
    };
    const p4c = await page.evaluate(() => window.__fetchUniProtAccession('histones'));
    ok('P4c histones：UniProt 复数空结果 → 回退单数 histone → P16401',
        !!(p4c && p4c.accession === 'P16401') &&
        netLog.uniprot.some(q => /protein_name:histones\b/.test(q)) &&
        netLog.uniprot.some(q => /protein_name:histone\b/.test(q)),
        { r: p4c, reqs: netLog.uniprot });

    // ================= P5 RCSB 候选预排序 + 取消 + UI =================
    const SMALL_PDB = makeSmallPdb();
    resetMock();
    mock.rcsbHandler = (parsed) => {
        const vals = queryValues(parsed && parsed.query);
        if (vals.includes('pretest') && vals.includes('protein')) {
            return okJson({ result_set: [{ identifier: '9AA1_1' }, { identifier: '9BB2_1' }, { identifier: '9CC3_1' }], total_count: 3 });
        }
        return null;
    };
    mock.rcsbCounts = { '9AA1': 20000, '9BB2': 16000, '9CC3': 100 };
    mock.rcsbFiles = { '9CC3': SMALL_PDB };
    await installOc(null);
    const p5a = await page.evaluate(() => window.__generateFromProteinNameSearch('pretest protein', 'pretest'));
    const p5aOc = await page.evaluate(() => window.__ocTrack);
    const p5aOk = !!(p5a && p5a.ok && p5a.source === 'rcsb' && p5a.pdbId === '9CC3') &&
        p5aOc.count === 0 &&
        ['9AA1', '9BB2', '9CC3'].every(id => netLog.data.includes(id)) &&
        netLog.files.length === 1 && netLog.files[0] === '9CC3';
    ok('P5a 候选预排序：3 候选（20000/16000/100）→ 直接选非超限 9CC3、零弹窗、不下载超限条目',
        p5aOk, { r: p5a, oc: p5aOc, files: netLog.files });

    resetMock();
    mock.rcsbHandler = (parsed) => {
        const vals = queryValues(parsed && parsed.query);
        if (vals.includes('cancel') && vals.includes('protein')) {
            return okJson({ result_set: [{ identifier: '9AA1_1' }, { identifier: '9BB2_1' }], total_count: 2 });
        }
        return null;
    };
    mock.rcsbCounts = { '9AA1': 20000, '9BB2': 16000 };
    await installOc('cancel');
    const p5b = await page.evaluate(() => window.__generateFromProteinNameSearch('cancel protein', 'pre-cancel'));
    const p5bOc = await page.evaluate(() => window.__ocTrack);
    const p5bOk = !!(p5b && p5b.ok === false && p5b.cancelled === true) &&
        p5bOc.count === 1 && /16,000/.test(p5bOc.texts[0] || '') && /pre-cancel/.test(p5bOc.texts[0] || '') &&
        netLog.files.length === 0;
    ok('P5b 全超限候选：先确认最小的 9BB2（16,000），取消 → cancelled、只弹一次、不下载',
        p5bOk, { r: p5b, oc: p5bOc, files: netLog.files });

    // P5c UI 取消路径
    resetMock();
    mock.rcsbHandler = (parsed) => {
        const vals = queryValues(parsed && parsed.query);
        if (vals.includes('myosin')) return okJson({ result_set: [{ identifier: '9AA1_1' }], total_count: 1 });
        return null;
    };
    mock.rcsbCounts = { '9AA1': 20000 };
    const p5c = await genByName('myosin', 'cancel');
    const p5cOk = p5c.ok === false && /已取消生成/.test(p5c.toast) && p5c.atoms === 0 &&
        p5c.oc && p5c.oc.count === 1 && mock.pubchem === 0;
    ok('P5c UI 取消：myosin 超限弹窗取消 → toast「已取消生成」、空画布、不碰 PubChem',
        p5cOk, { p5c, pubchem: mock.pubchem });

    // P5d UI 成功路径（蛋白路线不落 PubChem）
    resetMock();
    mock.rcsbHandler = (parsed) => {
        const vals = queryValues(parsed && parsed.query);
        if (vals.includes('p53')) return okJson({ result_set: [{ identifier: '9CC3_1' }], total_count: 1 });
        return null;
    };
    mock.rcsbCounts = { '9CC3': 100 };
    mock.rcsbFiles = { '9CC3': SMALL_PDB };
    const p5d = await genByName('p53', 'cancel');
    const p5dOk = p5d.ok === true && /已从名称生成: p53 \(\d+ 原子 · PDB 9CC3\)/.test(p5d.toast) &&
        p5d.molName === 'p53' && p5d.atoms > 6 && p5d.oc.count === 0 && mock.pubchem === 0;
    ok('P5d UI 成功：p53（含数字蛋白名不被误判 SMILES/分子式）→ 9CC3 生成、名称/toast/零弹窗、不碰 PubChem',
        p5dOk, { p5d, pubchem: mock.pubchem });

    // ================= P6 AlphaFold accession 直查（UI） =================
    resetMock();
    const afSmallUrl = 'https://alphafold.ebi.ac.uk/files/AF-P01308-F1-model_v6.pdb';
    mock.afApi['P01308'] = okJson([{
        pdbUrl: afSmallUrl, modelEntityId: 'AF-P01308-F1', globalMetricValue: 91.2,
        uniprotDescription: 'Insulin', organismScientificName: 'Homo sapiens'
    }]);
    mock.afFiles[afSmallUrl] = SMALL_PDB;
    const p6 = await genByName('P01308', 'cancel');
    const logIdx6 = allLogs.findIndex(l => l.includes('[分子来源] AlphaFold DB P01308'));
    const p6Ok = p6.ok === true && /已生成: P01308 \(\d+ 原子 · AlphaFold P01308\)/.test(p6.toast) &&
        p6.molName === 'P01308' && p6.atoms > 6 && logIdx6 >= 0 &&
        netLog.afApi.join(',') === 'P01308' && mock.pubchem === 0;
    ok('P6 P01308（accession 豁免分子式/不被误当 SMILES）→ AlphaFold 生成、名称/toast/来源日志齐、不碰 PubChem',
        p6Ok, { p6, pubchem: mock.pubchem, afApi: netLog.afApi });

    // ================= P7 AlphaFold 超大预测模型确认取消 =================
    resetMock();
    const afBigUrl = 'https://alphafold.ebi.ac.uk/files/AF-P09999-F1-model_v6.pdb';
    mock.afApi['P09999'] = okJson([{
        pdbUrl: afBigUrl, modelEntityId: 'AF-P09999-F1', globalMetricValue: 80,
        uniprotDescription: 'Giant protein', organismScientificName: 'Homo sapiens'
    }]);
    mock.afFiles[afBigUrl] = makeBigPdb(15001);
    const p7 = await genByName('P09999', 'cancel');
    const p7Ok = p7.ok === false && /已取消生成/.test(p7.toast) && p7.atoms === 0 &&
        p7.oc && p7.oc.count === 1 && /15,001/.test(p7.oc.texts[0] || '') && /P09999/.test(p7.oc.texts[0] || '');
    ok('P7 AlphaFold 超大（15001 原子）→ 弹确认（15,001 / P09999），取消 → toast「已取消生成」、空画布',
        p7Ok, { p7 });

    // ================= P8 33 例几何自测 =================
    resetMock();
    let p8 = null;
    try {
        await page.evaluate(() => window.runAllExamplesAndTests());
        await page.waitForFunction(() => {
            const r = window.lastRunResults;
            return !!(r && r.results && r.results.length === 33);
        }, null, { timeout: 180000 });
        p8 = await page.evaluate(() => ({
            total: window.lastRunResults.results.length,
            passed: window.lastRunResults.results.filter(x => x && x.pass).length,
            fails: window.lastRunResults.results.filter(x => x && !x.pass).map(x => x.example)
        }));
    } catch (e) {
        p8 = { error: String(e && e.message || e).slice(0, 300) };
    }
    ok('P8 33 例几何自测全过', !!p8 && p8.total === 33 && p8.passed === 33, p8);

    // ================= P9 零 console =================
    ok('P9 零 pageerror / 零真实 console error', errs.length === 0, { errs: errs.slice(0, 8), consoleErrors });

    const passed = results.filter(l => l.startsWith('PASS ')).length;
    console.log(`\n== verify_big_protein_input: ${passed}/${results.length} passed ==`);
    await browser.close();
    process.exit(passed === results.length ? 0 : 1);
})().catch(e => { console.error('FATAL', e); process.exit(1); });
