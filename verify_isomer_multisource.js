// verify_isomer_multisource.js — 多数据源（PubChem / ChEMBL / EPA CompTox）异构体管线验证（2026-12-25）
// A 三源合并/去重/排序与 probe 复用 · B 单源失败降级/全失败/空结果/分块失败/代理回退/404
// C 检索前筛选多源候选与自动扫描 · D 真实 UI 来源徽标 + 3D 回退链 + keepExisting 并排
// E 33 例几何自测 / F 零 console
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
    const extNet = [];
    page.on('console', m => {
        if (m.type() !== 'error') return;
        const t = m.text();
        if (/Failed to load resource|net::ERR_|ERR_CONNECTION|ERR_TIMED_OUT|ERR_FAILED/i.test(t)) extNet.push(t);
        else errs.push('console: ' + t);
    });

    await page.goto(URL);
    await page.waitForFunction(() => !!(window.__probeFormulaCandidates && window.__fetchFormulaIsomers
        && window.__isomerPresearch && window.__generateFromSmiles && window.__generateFrom3D
        && window.__ddAnim), null, { timeout: 30000 });

    // ============================================================
    // 本地 fetch mock（三源 + 3D），覆盖确定性网络分支
    // ============================================================
    await page.evaluate(() => {
        const realFetch = window.fetch;
        const realBound = realFetch.bind(window);
        const log = [];
        window.__msLog = log;
        const resp = (status, body) => Promise.resolve({
            ok: status >= 200 && status < 300,
            status,
            json: async () => (typeof body === 'string' ? JSON.parse(body) : body),
            text: async () => (typeof body === 'string' ? body : JSON.stringify(body))
        });
        const mkAtomRow = (x, y, z, el) =>
            x.toFixed(4).padStart(10) + y.toFixed(4).padStart(10) + z.toFixed(4).padStart(10) + ' ' + String(el).padEnd(3);
        const mkBondRow = (a, b, o) => String(a).padStart(3) + String(b).padStart(3) + String(o).padStart(3) + '  0';
        const sdf = (title, atoms, bonds) => [
            title, '  mock', 'comment',
            String(atoms.length).padStart(3) + String(bonds.length).padStart(3) + '  0  0  0  0  0  0  0  0999 V2000',
            ...atoms.map(a => mkAtomRow(a[0], a[1], a[2], a[3])),
            ...bonds.map(b => mkBondRow(b[0], b[1], b[2])),
            'M  END', '$$$$'
        ].join('\n');
        // 两原子（C-O）合法 V2000 SDF：仅用于验证 ChEMBL 条目 CACTUS 3D 回退分支
        const SDF_CO = sdf('mock-co', [[0, 0, 0, 'C'], [1.42, 0, 0, 'O']], [[1, 2, 1]]);

        // ---- 主合并分子式 C7H16 ----
        const mainPub = {
            11: { CID: 11, MolecularFormula: 'C2H6O', ConnectivitySMILES: 'CCO', SMILES: 'CCO', IUPACName: 'Ethanol' },
            12: { CID: 12, MolecularFormula: 'C2H4O2', ConnectivitySMILES: 'CC(=O)O', SMILES: 'CC(=O)O', IUPACName: 'Acetic acid' },
            13: { CID: 13, MolecularFormula: 'CH4O', ConnectivitySMILES: 'CO', SMILES: '[2H]OC', IUPACName: 'Methanol-d1' },
            14: { CID: 14, MolecularFormula: 'C3H8', ConnectivitySMILES: 'CCC', SMILES: 'CCC', IUPACName: 'Propane-deuterio' },
            15: { CID: 15, MolecularFormula: 'C3H8O', ConnectivitySMILES: 'CC(C)O', SMILES: 'CC(C)O', IUPACName: 'Isopropanol' }
        };
        const mainChem = [
            { molecule_chembl_id: 'CHEMBL101', pref_name: 'Ethanol-chembl', molecule_structures: { canonical_smiles: 'CCO' } },
            { molecule_chembl_id: 'CHEMBL102', pref_name: 'Butan-1-ol-chembl', molecule_structures: { canonical_smiles: 'CCCCO' } },
            { molecule_chembl_id: 'CHEMBL103', pref_name: 'Bad-fragment', molecule_structures: { canonical_smiles: 'CC.O' } },
            { molecule_chembl_id: 'CHEMBL104', pref_name: 'trans-Butene-chembl', molecule_structures: { canonical_smiles: 'C/C=C/C' } }
        ];
        const mainComp = [
            { dtxsid: 'DTXSID001', smiles: 'CCCC', iupacName: 'Butane-comptox', preferredName: 'ignored', pubchemCid: 4, molFormula: 'C4H10' },
            { dtxsid: 'DTXSID002', smiles: 'CCCCO', iupacName: 'Duplicate-butanol-comptox', pubchemCid: 5 },
            { dtxsid: 'DTXSID003', smiles: 'CC(C)O', preferredName: 'Isopropanol-comptox', pubchemCid: 9 },
            { dtxsid: 'DTXSID004', smiles: 'CCCCCC', preferredName: 'Hexane-comptox', pubchemCid: 10 },
            { dtxsid: 'DTXSID005', smiles: 'C[H]', preferredName: 'Bad-H' },
            { dtxsid: 'DTXSID006', smiles: 'C/C=C\\C', iupacName: 'cis-Butene-comptox' }
        ];

        window.fetch = async (url, opts) => {
            const u = String(url);
            const method = (opts && opts.method) || 'GET';
            const push = (kind, formula) => log.push({ kind: kind, formula: formula || '', url: u.slice(0, 160) });

            // ---- 3D 回退链（仅 UI 生成阶段命中） ----
            if (method === 'POST' && /pubchem\.ncbi\.nlm\.nih\.gov\/rest\/pug\/compound\/smiles\/SDF\?record_type=3d/.test(u)) {
                push('pubchem3d_post');
                return resp(404, '');
            }
            const get3d = u.match(/pubchem\.ncbi\.nlm\.nih\.gov\/rest\/pug\/compound\/smiles\/([^/]+)\/record\/SDF\?record_type=3d/);
            if (get3d) {
                push('pubchem3d_get');
                return resp(404, '');
            }
            if (/cactus\.nci\.nih\.gov\/chemical\/structure\//.test(u)) {
                push('cactus');
                if (/\/CCCCO\/file\?format=sdf&get3d=true/.test(u)) return resp(200, SDF_CO);
                return resp(404, '');
            }

            // ---- PubChem fastformula probe/list ----
            const pf = u.match(/pubchem\.ncbi\.nlm\.nih\.gov\/rest\/pug\/compound\/fastformula\/([^/]+)\/cids\/JSON/);
            if (pf) {
                const f = decodeURIComponent(pf[1]);
                const maxR = parseInt((u.match(/MaxRecords=(\d+)/) || [])[1] || '0', 10);
                const isProbe = maxR < 100000;
                push(isProbe ? 'pubchem_probe' : 'pubchem_list', f);
                if (f === 'C9H20' || f === 'C8H18') return resp(500, '');
                if (f === 'C18H38') return resp(404, '');
                if (f === 'C14H30') return resp(200, { IdentifierList: { CID: Array.from({ length: 401 }, (_, i) => i + 1) } });
                if (f === 'C12H26') return resp(200, { IdentifierList: { CID: [101, 102] } });
                if (f === 'C13H28') return resp(200, { IdentifierList: { CID: [201] } });
                if (f === 'C11H24') return resp(200, { IdentifierList: { CID: [301] } });
                if (f === 'C7H16') return resp(200, { IdentifierList: { CID: [11, 12, 13, 14, 15] } });
                if (f === 'C10H22' || f === 'C17H36') return resp(200, { IdentifierList: { CID: [] } });
                return realBound(url, opts);
            }
            // ---- PubChem property ----
            const prop = u.match(/pubchem\.ncbi\.nlm\.nih\.gov\/rest\/pug\/compound\/cid\/([^/]+)\/property\//);
            if (prop) {
                const ids = decodeURIComponent(prop[1]).split(',').map(n => parseInt(n, 10));
                const known = ids.length ? ids[0] : 0;
                push('pubchem_props');
                if (ids.includes(301)) return resp(500, '');
                if (ids.every(id => mainPub[id])) {
                    return resp(200, { PropertyTable: { Properties: ids.map(id => mainPub[id]) } });
                }
                if (ids.includes(101)) {
                    const map = {
                        101: { CID: 101, MolecularFormula: 'C2H6O', ConnectivitySMILES: 'CCO', SMILES: 'CCO', IUPACName: 'Presearch-ethanol' },
                        102: { CID: 102, MolecularFormula: 'C6H6', ConnectivitySMILES: 'c1ccccc1', SMILES: 'c1ccccc1', IUPACName: 'Benzene-pubchem' }
                    };
                    return resp(200, { PropertyTable: { Properties: ids.map(id => map[id]).filter(Boolean) } });
                }
                if (ids.includes(201)) {
                    return resp(200, { PropertyTable: { Properties: [{ CID: 201, MolecularFormula: 'C2H6O', ConnectivitySMILES: 'CCO', SMILES: 'CCO', IUPACName: 'Ethanol-ui-pubchem' }] } });
                }
                return resp(200, { PropertyTable: { Properties: [] } });
            }

            // ---- ChEMBL probe/list ----
            if (/www\.ebi\.ac\.uk\/chembl\/api\/data\/molecule\.json/.test(u)) {
                const f = decodeURIComponent((u.match(/full_molformula=([^&]+)/) || [])[1] || '');
                const lim = parseInt((u.match(/[?&]limit=(\d+)/) || [])[1] || '0', 10);
                const off = parseInt((u.match(/[?&]offset=(\d+)/) || [])[1] || '0', 10);
                const isProbe = lim <= 401;
                push(isProbe ? 'chembl_probe' : 'chembl_list', f);
                if (f === 'C9H20') return resp(500, '');
                if (f === 'C18H38') return resp(404, '');
                if (f === 'C8H18') {
                    return resp(200, { page_meta: { total_count: 1 }, molecules: off > 0 ? [] : [{ molecule_chembl_id: 'CHEMBL201', pref_name: 'Octane-chembl', molecule_structures: { canonical_smiles: 'CCCCCCCC' } }] });
                }
                if (f === 'C12H26') {
                    return resp(200, { page_meta: { total_count: 2 }, molecules: off > 0 ? [] : [
                        { molecule_chembl_id: 'CHEMBL301', pref_name: 'Benzene-chembl-dup', molecule_structures: { canonical_smiles: 'c1ccccc1' } },
                        { molecule_chembl_id: 'CHEMBL302', pref_name: 'Pyridine-chembl', molecule_structures: { canonical_smiles: 'c1ccncc1' } }
                    ] });
                }
                if (f === 'C13H28') {
                    return resp(200, { page_meta: { total_count: 1 }, molecules: off > 0 ? [] : [
                        { molecule_chembl_id: 'CHEMBL401', pref_name: 'Butanol-ui-chembl', molecule_structures: { canonical_smiles: 'CCCCO' } }
                    ] });
                }
                if (f === 'C7H16') {
                    return resp(200, { page_meta: { total_count: mainChem.length }, molecules: off > 0 ? [] : mainChem });
                }
                if (f === 'C10H22' || f === 'C11H24' || f === 'C14H30') {
                    return resp(200, { page_meta: { total_count: 0 }, molecules: [] });
                }
                return resp(200, { page_meta: { total_count: 0 }, molecules: [] });
            }

            // ---- EPA CompTox（代理 / 直连） ----
            const ct = u.match(/\/search\/formula\/exact\/([^/?]+)/);
            if (ct) {
                const f = decodeURIComponent(ct[1]);
                const isProxy = /^https:\/\/cors\.redoc\.ly\//.test(u);
                push(isProxy ? 'comptox_proxy' : 'comptox_direct', f);
                if (f === 'C8H18' || f === 'C9H20') return resp(503, '');
                if (f === 'C18H38') return resp(404, '');
                if (f === 'C17H36') {
                    if (isProxy) return resp(503, '');
                    return resp(200, [{ dtxsid: 'DTXSID901', smiles: 'CCCCCCCCCCCCCCCCCC', iupacName: 'Heptadecane-comptox' }]);
                }
                if (f === 'C12H26') {
                    return resp(200, [
                        { dtxsid: 'DTXSID401', smiles: 'c1ccncc1', iupacName: 'Pyridine-comptox-dup' },
                        { dtxsid: 'DTXSID402', smiles: 'Oc1ccccc1', iupacName: 'Phenol-comptox' }
                    ]);
                }
                if (f === 'C13H28') {
                    return resp(200, [{ dtxsid: 'DTXSID501', smiles: 'CCCCCC', iupacName: 'Hexane-ui-comptox', pubchemCid: 77 }]);
                }
                if (f === 'C7H16') return resp(200, mainComp);
                if (f === 'C10H22' || f === 'C11H24' || f === 'C14H30') return resp(200, []);
                return resp(200, []);
            }

            return realBound(url, opts);
        };
        window.__msRealFetch = realFetch;
    });

    // ============ A 主合并：probe / fetch 带 probe / fetch 不带 probe ============
    const a = await page.evaluate(async () => {
        const probe = await window.__probeFormulaCandidates('C7H16');
        const logAfterProbe = window.__msLog.slice();
        const r1 = await window.__fetchFormulaIsomers('C7H16', { probe: probe });
        const logAfterFetch1 = window.__msLog.slice();
        const r2 = await window.__fetchFormulaIsomers('C7H16');
        const logAfterFetch2 = window.__msLog.slice();
        return {
            probe: probe && {
                ok: probe.ok, capped: probe.capped, threshold: probe.threshold,
                counts: probe.counts, errors: probe.errors,
                cids: probe.cids, listLens: probe.lists ? {
                    p: probe.lists.pubchem.length, c: probe.lists.chembl.length, x: probe.lists.comptox.length
                } : null
            },
            logAfterProbe: logAfterProbe.map(x => x.kind + ':' + x.formula),
            r1: r1 && {
                ok: r1.ok, n: r1.items && r1.items.length, chunkFail: r1.chunkFail, errors: r1.errors,
                items: (r1.items || []).map(it => ({
                    name: it.name, source: it.source, cid: it.cid, pubchemCid: it.pubchemCid,
                    chemblId: it.chemblId, dtxsid: it.dtxsid, smiles: it.smiles, isoSmiles: it.isoSmiles,
                    formula: it.formula, cond: it.cond
                }))
            },
            logAfterFetch1: logAfterFetch1.map(x => x.kind + ':' + x.formula),
            r2: r2 && { ok: r2.ok, n: r2.items && r2.items.length, names: (r2.items || []).map(i => i.name) },
            logAfterFetch2: logAfterFetch2.map(x => x.kind + ':' + x.formula)
        };
    });
    const pA = a.probe;
    ok('A1 三源 probe 合并计数/阈值/错误/复用列表',
        pA.ok === true && pA.capped === false && pA.threshold === 400
        && pA.counts && pA.counts.pubchem === 5 && pA.counts.chembl === 4 && pA.counts.comptox === 6 && pA.counts.total === 15
        && Object.keys(pA.errors || {}).length === 0
        && pA.cids.length === 5 && pA.listLens && pA.listLens.p === 5 && pA.listLens.c === 4 && pA.listLens.x === 6,
        { probe: pA });
    const it1 = (a.r1 && a.r1.items) || [];
    const bySrc = (s) => it1.filter(i => i.source === s);
    const findName = (n) => it1.find(i => i.name === n);
    const ethanol = findName('Ethanol');
    const isoprop = findName('Isopropanol');
    const butanol = findName('Butan-1-ol-chembl');
    const butaneC = findName('Butane-comptox');
    const trans = findName('trans-Butene-chembl');
    const cis = findName('cis-Butene-comptox');
    const hexane = findName('Hexane-comptox');
    const sorted = it1.every((x, i) => i === 0 || String(it1[i - 1].name).localeCompare(String(x.name), 'en') <= 0);
    ok('A2 三源合并：PubChem 优先去重、立体不同保留、过滤同位素/片段、字段完整并排序',
        a.r1.ok === true && it1.length === 8 && a.r1.chunkFail === 0 && Object.keys(a.r1.errors || {}).length === 0
        && sorted && bySrc('pubchem').length === 3 && bySrc('chembl').length === 2 && bySrc('comptox').length === 3
        && !!ethanol && ethanol.cid === 11 && ethanol.pubchemCid === 11 && ethanol.smiles === 'CCO' && ethanol.isoSmiles === 'CCO'
        && typeof ethanol.cond === 'string' && ethanol.cond.length > 0
        && !!isoprop && isoprop.source === 'pubchem' && isoprop.isoSmiles === 'CC(C)O'
        && !!butanol && butanol.source === 'chembl' && butanol.chemblId === 'CHEMBL102' && butanol.cid === null
        && butanol.smiles === 'CCCCO' && butanol.isoSmiles === 'CCCCO' && butanol.formula === 'C7H16'
        && !!butaneC && butaneC.source === 'comptox' && butaneC.dtxsid === 'DTXSID001' && butaneC.pubchemCid === 4 && butaneC.cid === 4
        && !!trans && trans.source === 'chembl' && trans.smiles === 'CC=CC' && trans.isoSmiles === 'C/C=C/C'
        && !!cis && cis.source === 'comptox' && cis.smiles === 'CC=CC' && cis.isoSmiles === 'C/C=C\\C'
        && !!hexane && hexane.name === 'Hexane-comptox' && hexane.dtxsid === 'DTXSID004'
        && !findName('Ethanol-chembl') && !findName('Isopropanol-comptox') && !findName('Duplicate-butanol-comptox')
        && !it1.some(i => /Methanol-d1|Propane-deuterio|Bad-fragment|Bad-H/.test(i.name)),
        { n: it1.length, names: it1.map(i => i.source + ':' + i.name), ethanol: ethanol, butanol: butanol });
    const fetchKinds1 = a.logAfterFetch1.slice(a.logAfterProbe.length).map(s => s.split(':')[0]);
    ok('A3 带 probe 抓取：复用三源候选列表，仅发 1 次 PubChem 属性请求',
        fetchKinds1.length === 1 && fetchKinds1[0] === 'pubchem_props', { kinds: fetchKinds1 });
    const fetchKinds2 = a.logAfterFetch2.slice(a.logAfterFetch1.length).map(s => s.split(':')[0]);
    ok('A4 不带 probe 抓取：走完整列表路径但结果一致（8 条）',
        a.r2.ok === true && a.r2.n === 8
        && fetchKinds2.filter(k => k === 'pubchem_list').length === 1
        && fetchKinds2.filter(k => k === 'chembl_list').length === 1
        && fetchKinds2.filter(k => k === 'comptox_proxy').length === 0
        && fetchKinds2.filter(k => k === 'pubchem_props').length === 1,
        { kinds: fetchKinds2, r2: a.r2 });

    // ============ B 单源失败降级 / 全失败 / 空结果 / 分块失败 / 代理回退 / 404 ============
    const b = await page.evaluate(async () => {
        const out = {};
        // B: C8H18 — PubChem 500、CompTox 503、ChEMBL 正常
        const p8 = await window.__probeFormulaCandidates('C8H18');
        const r8 = await window.__fetchFormulaIsomers('C8H18', { probe: p8 });
        out.deg = {
            probe: { ok: p8.ok, capped: p8.capped, counts: p8.counts, errors: p8.errors,
                lists: p8.lists ? { p: p8.lists.pubchem.length, c: p8.lists.chembl.length, x: p8.lists.comptox.length } : null },
            res: { ok: r8.ok, n: r8.items && r8.items.length, errors: r8.errors,
                items: (r8.items || []).map(i => ({ name: i.name, source: i.source, chemblId: i.chemblId })) }
        };
        // C9H20 — 三源 500 全失败
        const p9 = await window.__probeFormulaCandidates('C9H20');
        const r9 = await window.__fetchFormulaIsomers('C9H20');
        out.fail = {
            probe: { ok: p9.ok, error: p9.error, errors: p9.errors },
            res: { ok: r9.ok, error: r9.error, errors: r9.errors }
        };
        // C10H22 — 三源均 200 空
        const p10 = await window.__probeFormulaCandidates('C10H22');
        const r10 = await window.__fetchFormulaIsomers('C10H22', { probe: p10 });
        out.empty = {
            probe: { ok: p10.ok, capped: p10.capped, counts: p10.counts },
            res: { ok: r10.ok, error: r10.error, errors: r10.errors }
        };
        // C11H24 — PubChem 有 1 个 CID 但属性分块失败，其余源空
        const p11 = await window.__probeFormulaCandidates('C11H24');
        const r11 = await window.__fetchFormulaIsomers('C11H24', { probe: p11 });
        out.chunk = {
            probe: { ok: p11.ok, counts: p11.counts },
            res: { ok: r11.ok, error: r11.error, chunkFail: r11.chunkFail, errors: r11.errors }
        };
        // C17H36 — CompTox 代理 503 → 直连 200 回退
        const p17 = await window.__probeFormulaCandidates('C17H36');
        const r17 = await window.__fetchFormulaIsomers('C17H36', { probe: p17 });
        out.proxyFallback = {
            probe: { ok: p17.ok, counts: p17.counts, errors: p17.errors, capped: p17.capped },
            res: { ok: r17.ok, n: r17.items && r17.items.length, errors: r17.errors,
                items: (r17.items || []).map(i => ({ name: i.name, source: i.source, dtxsid: i.dtxsid })) }
        };
        // C18H38 — 三源均 404 → 按空列表处理
        const p18 = await window.__probeFormulaCandidates('C18H38');
        const r18 = await window.__fetchFormulaIsomers('C18H38', { probe: p18 });
        out.nf = {
            probe: { ok: p18.ok, capped: p18.capped, counts: p18.counts, errors: p18.errors },
            res: { ok: r18.ok, error: r18.error, errors: r18.errors }
        };
        return out;
    });
    ok('B1 C8H18 部分源失败：probe 仍 ok、错误定位 pubchem+comptox、counts 正确',
        b.deg.probe.ok === true && b.deg.probe.capped === false
        && b.deg.probe.counts.pubchem === 0 && b.deg.probe.counts.chembl === 1 && b.deg.probe.counts.comptox === 0 && b.deg.probe.counts.total === 1
        && !b.deg.probe.errors.chembl && !!b.deg.probe.errors.pubchem && !!b.deg.probe.errors.comptox
        && b.deg.probe.lists && b.deg.probe.lists.p === 0 && b.deg.probe.lists.c === 1 && b.deg.probe.lists.x === 0,
        b.deg.probe);
    ok('B2 C8H18 抓取降级：只返回 ChEMBL 条目并携带失败源诊断',
        b.deg.res.ok === true && b.deg.res.n === 1 && b.deg.res.items[0].name === 'Octane-chembl'
        && b.deg.res.items[0].source === 'chembl' && b.deg.res.items[0].chemblId === 'CHEMBL201'
        && !b.deg.res.errors.chembl && !!b.deg.res.errors.pubchem && !!b.deg.res.errors.comptox,
        b.deg.res);
    ok('B3 C9H20 三源全失败：probe 与 fetch 均 ok:false 且带三源 errors',
        b.fail.probe.ok === false && !!b.fail.probe.error
        && !!b.fail.probe.errors.pubchem && !!b.fail.probe.errors.chembl && !!b.fail.probe.errors.comptox
        && b.fail.res.ok === false && /请求失败/.test(b.fail.res.error || '')
        && !!b.fail.res.errors.pubchem && !!b.fail.res.errors.chembl && !!b.fail.res.errors.comptox,
        { probe: b.fail.probe, res: b.fail.res });
    ok('B4 C10H22 三源均空：probe ok 计数 0，fetch 报「未找到该分子式的任何记录」',
        b.empty.probe.ok === true && b.empty.probe.counts.total === 0 && b.empty.probe.capped === false
        && b.empty.res.ok === false && b.empty.res.error === '未找到该分子式的任何记录',
        b.empty);
    ok('B5 C11H24 属性分块失败且无任何归一化条目：报「结构信息获取失败」',
        b.chunk.probe.ok === true && b.chunk.probe.counts.pubchem === 1
        && b.chunk.res.ok === false
        && b.chunk.res.error === '结构信息获取失败（网络或数据源限流），请稍后重试',
        b.chunk);
    ok('B6 C17H36 CompTox 代理 503 后自动回退直连成功（errors 为空）',
        b.proxyFallback.probe.ok === true && b.proxyFallback.probe.counts.comptox === 1
        && Object.keys(b.proxyFallback.probe.errors || {}).length === 0
        && b.proxyFallback.res.ok === true && b.proxyFallback.res.n === 1
        && b.proxyFallback.res.items[0].name === 'Heptadecane-comptox'
        && b.proxyFallback.res.items[0].source === 'comptox' && b.proxyFallback.res.items[0].dtxsid === 'DTXSID901',
        b.proxyFallback);
    ok('B7 C18H38 三源均 404：按空列表处理，probe 成功空结果、fetch 未找到',
        b.nf.probe.ok === true && b.nf.probe.counts.total === 0 && Object.keys(b.nf.probe.errors || {}).length === 0
        && b.nf.res.ok === false && b.nf.res.error === '未找到该分子式的任何记录',
        b.nf);

    // ============ C 检索前筛选：多源候选合并 / 自动扫描 / capped UI ============
    const c = await page.evaluate(async () => {
        const sleep = (ms) => new Promise(r => setTimeout(r, ms));
        const st0 = window.__isomerPresearch.open('C12H26');
        // 等后台候选列表预载完成
        for (let i = 0; i < 100; i++) {
            const s = window.__isomerPresearch.state();
            if (s.listLen > 0 || (s.sourceErrors && Object.values(s.sourceErrors).some(Boolean))) break;
            await sleep(30);
        }
        const preOpen = window.__isomerPresearch.state();
        window.__isomerPresearch.set({
            groups: ['aromatic'], types: [], custom: [], groupCounts: {}, customCounts: {},
            countRaw: '', noExch: false, mode: 'all', limit: 10, stereoConsider: true, stereoTypes: []
        });
        window.__isomerPresearch.start();
        for (let i = 0; i < 300; i++) {
            const s = window.__isomerPresearch.state();
            if (!s.running && s.matches > 0) break;
            await sleep(30);
        }
        await sleep(500);
        const afterRun = window.__isomerPresearch.state();
        const matches = window.__isomerPresearch.matches();
        const rows = Array.from(document.querySelectorAll('#isomer-list label')).map(l => ({
            text: l.textContent,
            src: l.querySelector('.iso-source') ? l.querySelector('.iso-source').dataset.source : null,
            label: l.querySelector('.iso-source') ? l.querySelector('.iso-source').textContent : null,
            visible: getComputedStyle(l).display !== 'none',
            anGroups: l._an ? l._an.groups : null
        }));
        const title = document.getElementById('isomer-panel-title').textContent;
        const note = {
            display: getComputedStyle(document.getElementById('isomer-presearch-note')).display,
            text: document.getElementById('isomer-presearch-note-text').textContent
        };
        const preHidden = !window.__isomerPresearch.visible();
        return { st0: st0, preOpen: { listLen: preOpen.listLen, total: preOpen.total, totalKnown: preOpen.totalKnown, sourceCounts: preOpen.sourceCounts, sourceErrors: preOpen.sourceErrors, listCapped: preOpen.listCapped }, afterRun: { matches: afterRun.matches, scanned: afterRun.scanned, exhausted: afterRun.exhausted, total: afterRun.total, totalKnown: afterRun.totalKnown, listLen: afterRun.listLen }, matches, rows, title, note, preHidden };
    });
    ok('C1 检索前候选列表三源合并统计：PubChem 2 / ChEMBL 2 / CompTox 2，总数 6 且无错误',
        c.preOpen.listLen === 6 && c.preOpen.total === 6 && c.preOpen.totalKnown === true && c.preOpen.listCapped === false
        && c.preOpen.sourceCounts && c.preOpen.sourceCounts.pubchem === 2 && c.preOpen.sourceCounts.chembl === 2 && c.preOpen.sourceCounts.comptox === 2
        && c.preOpen.sourceErrors && !c.preOpen.sourceErrors.pubchem && !c.preOpen.sourceErrors.chembl && !c.preOpen.sourceErrors.comptox,
        c.preOpen);
    const mNames = (c.matches || []).map(m => m.source + ':' + m.name);
    ok('C2 自动扫描+筛选「芳香环」：三源命中 3 条，PubChem 优先级保留、结果面板显示来源徽标与预筛选说明',
        c.afterRun.matches === 3 && c.afterRun.exhausted === true && c.afterRun.scanned === 6
        && c.afterRun.total === 6 && c.afterRun.totalKnown === true && c.afterRun.listLen === 6
        && c.matches.some(m => m.source === 'pubchem' && m.name === 'Benzene-pubchem')
        && c.matches.some(m => m.source === 'chembl' && m.name === 'Pyridine-chembl')
        && c.matches.some(m => m.source === 'comptox' && m.name === 'Phenol-comptox')
        && !c.matches.some(m => /Presearch-ethanol|Benzene-chembl-dup|Pyridine-comptox-dup/.test(m.name))
        && c.rows.length === 3 && c.rows.every(r => r.visible && r.src && r.label)
        && c.rows.filter(r => r.src === 'pubchem').length === 1
        && c.rows.filter(r => r.src === 'chembl').length === 1
        && c.rows.filter(r => r.src === 'comptox').length === 1
        && c.title.indexOf('预筛选') >= 0 && c.title.indexOf('3 个') >= 0
        && c.note.display !== 'none' && /已扫描|扫描/.test(c.note.text)
        && c.preHidden === true,
        { afterRun: c.afterRun, matches: mNames, rows: c.rows.map(r => r.src + ':' + r.label), note: c.note, title: c.title });
    // 关闭结果面板并等收尾
    await page.evaluate(() => window.__hideIsomerPanel());
    await page.waitForFunction(() => window.__ddAnim.idle() && getComputedStyle(document.getElementById('isomer-panel')).display === 'none', null, { timeout: 10000 });

    // C3 — capped 分子式经真实 UI 打开检索前筛选
    await page.evaluate(() => window.__setInputPanelOpen(true));
    await page.fill('#formula-input', 'C14H30');
    await page.press('#formula-input', 'Enter');
    await page.waitForFunction(() => window.__isomerPresearch.visible() && window.__isomerPresearch.state().listLen > 0, null, { timeout: 15000 });
    const c3 = await page.evaluate(() => {
        const st = window.__isomerPresearch.state();
        return {
            visible: window.__isomerPresearch.visible(),
            state: { formula: st.formula, listLen: st.listLen, total: st.total, totalKnown: st.totalKnown, sourceCounts: st.sourceCounts, sourceErrors: st.sourceErrors },
            title: document.getElementById('isomer-pre-title').textContent,
            hint: document.getElementById('isomer-pre-hint').textContent,
            isomerDisplay: getComputedStyle(document.getElementById('isomer-panel')).display,
            toast: document.getElementById('toast-message').textContent
        };
    });
    ok('C3 UI 输入 C14H30（probe 401 条）→ 自动打开检索前筛选并提示超过 400',
        c3.visible === true && c3.state.formula === 'C14H30' && c3.state.listLen === 401
        && c3.state.total === 401 && c3.state.totalKnown === true
        && c3.state.sourceCounts && c3.state.sourceCounts.pubchem === 401
        && c3.title.indexOf('检索前筛选') >= 0 && c3.hint.indexOf('400') >= 0
        && c3.isomerDisplay === 'none', c3);
    await page.evaluate(() => window.__isomerPresearch.close());
    await page.waitForFunction(() => window.__ddAnim.idle() && !window.__isomerPresearch.visible(), null, { timeout: 10000 });
    await page.evaluate(() => window.__setInputPanelOpen(false));

    // ============ D 真实 UI：来源徽标 + 勾选生成回退链 + keepExisting ============
    // 预置旧分子（苯环 12 原子），验证 keepExisting 右移并排。
    await page.evaluate(() => { window.__diag.generate('benzene'); });
    await page.waitForFunction(() => window.__dragMode.atoms().length === 12, null, { timeout: 15000 });
    await page.evaluate(() => window.__setInputPanelOpen(true));
    await page.fill('#formula-input', 'C13H28');
    await page.press('#formula-input', 'Enter');
    await page.waitForFunction(() => {
        const p = document.getElementById('isomer-panel');
        const rows = document.querySelectorAll('#isomer-list label');
        return p && getComputedStyle(p).display !== 'none' && rows.length === 3;
    }, null, { timeout: 30000 });
    await page.waitForFunction(() => {
        const cvs = Array.from(document.querySelectorAll('#isomer-list canvas'));
        return cvs.length >= 3 && cvs.every(cv => cv.dataset.rendered === '1');
    }, null, { timeout: 15000 }).catch(() => {});
    const d1 = await page.evaluate(() => {
        const rows = Array.from(document.querySelectorAll('#isomer-list label')).map(r => {
            const s = r.querySelector('.iso-source');
            const cs = s ? getComputedStyle(s) : null;
            return {
                name: r.querySelector('.iso-name') ? r.querySelector('.iso-name').textContent : '',
                source: s ? s.dataset.source : null,
                label: s ? s.textContent : null,
                title: s ? s.title : null,
                color: cs ? cs.color : null,
                cond: r.querySelector('.iso-cond') ? r.querySelector('.iso-cond').textContent : null,
                smi: r.querySelector('.iso-smiles') ? r.querySelector('.iso-smiles').textContent : null
            };
        });
        return {
            title: document.getElementById('isomer-panel-title').textContent,
            rows: rows,
            visible: getComputedStyle(document.getElementById('isomer-panel')).display !== 'none'
        };
    });
    const srcOf = (src) => d1.rows.find(r => r.source === src);
    const rPub = srcOf('pubchem'), rChem = srcOf('chembl'), rComp = srcOf('comptox');
    ok('D1 结果面板三源来源徽标：文案/ID title/data-source/各自配色正确',
        d1.visible === true && d1.rows.length === 3
        && d1.title.indexOf('3 个') >= 0
        && !!rPub && rPub.label === 'PubChem' && /CID 201/.test(rPub.title) && rPub.color === 'rgb(159, 195, 255)'
        && !!rChem && rChem.label === 'ChEMBL' && /CHEMBL401/.test(rChem.title) && rChem.color === 'rgb(143, 214, 168)'
        && !!rComp && rComp.label === 'EPA CompTox' && /DTXSID501/.test(rComp.title) && rComp.color === 'rgb(196, 168, 255)'
        && rPub.name.indexOf('Ethanol-ui-pubchem') >= 0
        && rChem.name.indexOf('Butanol-ui-chembl') >= 0
        && rComp.name.indexOf('Hexane-ui-comptox') >= 0,
        d1);

    // 勾选 ChEMBL + CompTox（按 DOM 顺序：先 ChEMBL 后 CompTox），点真实「生成选中」
    await page.locator('#isomer-list label', { hasText: 'Butanol-ui-chembl' }).locator('input[type=checkbox]').check();
    await page.locator('#isomer-list label', { hasText: 'Hexane-ui-comptox' }).locator('input[type=checkbox]').check();
    const countTxt = await page.evaluate(() => document.getElementById('isomer-count').textContent);
    // 先记录生成前日志分界
    await page.evaluate(() => { window.__msLog.length = 0; window.__genBefore = window.__dragMode.atoms().length; });
    await page.locator('#btn-isomer-generate').click();
    const dHist = [];
    let genDone = false;
    for (let i = 0; i < 80; i++) {
        const st = await page.evaluate(() => ({
            n: window.__dragMode.atoms().length,
            toast: document.getElementById('toast-message').textContent,
            log: window.__msLog.map(x => x.kind).slice(-8)
        }));
        if (i === 0 || i % 4 === 0) dHist.push(st);
        if (/已生成 2 个异构体/.test(st.toast || '') && st.n >= 22) { genDone = true; break; }
        await new Promise(r => setTimeout(r, 500));
    }
    await page.waitForFunction(() => window.__ddAnim.idle(), null, { timeout: 10000 }).catch(() => {});
    const d2 = await page.evaluate(() => {
        const atoms = window.__dragMode.atoms();
        const oldN = window.__genBefore;
        const xs = atoms.map(a => a.p[0]);
        const chemXs = xs.slice(0, 2);
        const hexXs = xs.slice(2);
        const lastLog = window.__msLog.map(x => x.kind);
        const cnt = {};
        lastLog.forEach(k => { cnt[k] = (cnt[k] || 0) + 1; });
        return {
            total: atoms.length,
            oldN: oldN,
            toast: document.getElementById('toast-message').textContent,
            molName: document.getElementById('molecule-name').textContent,
            panelDisplay: getComputedStyle(document.getElementById('isomer-panel')).display,
            formulaVal: document.getElementById('formula-input').value,
            kinds: cnt,
            chemMinX: Math.min(...chemXs),
            chemMaxX: Math.max(...chemXs),
            hexMinX: Math.min(...hexXs),
            hexMaxX: Math.max(...hexXs),
            chemTypes: atoms.slice(0, 2).map(a => a.t).join('+'),
            hexHeavy: atoms.slice(2, 8).map(a => a.t).join('')
        };
    });
    ok('D2 ChEMBL 条目走 CACTUS 3D、CompTox 条目回退本地 SMILES 管线并并排生成（首个条目清空旧分子）',
        genDone === true
        && countTxt === '已选 2 个'
        && d2.kinds.pubchem3d_post === 2 && d2.kinds.cactus === 2
        && d2.kinds.pubchem3d_get === 1
        && d2.oldN === 12 && d2.total === 2 + 20
        && d2.chemTypes === 'C+O' && d2.hexHeavy === 'CCCCCC'
        && /已生成 2 个异构体.*并排显示/.test(d2.toast)
        && d2.panelDisplay === 'none' && d2.formulaVal === ''
        && d2.molName.indexOf('Butanol-ui-chembl') >= 0,
        { countTxt: countTxt, genDone: genDone, hist: genDone ? undefined : dHist, d2: d2 });
    ok('D3 keepExisting 并排：第二项右移后与第一项间距约 4Å（CACTUS 2 原子 → 本地己烷 20 原子）',
        Math.abs((d2.hexMinX - d2.chemMaxX) - 4) < 0.08,
        { chemMinX: d2.chemMinX, chemMaxX: d2.chemMaxX, hexMinX: d2.hexMinX,
          gap: d2.hexMinX - d2.chemMaxX, total: d2.total });

    // 恢复真实 fetch
    await page.evaluate(() => { if (window.__msRealFetch) window.fetch = window.__msRealFetch; });
    await page.evaluate(() => window.__setInputPanelOpen(false));

    // ============ E 33 例几何自测 ============
    await page.evaluate(() => { window.lastRunResults = null; setTimeout(() => { try { runAllExamplesAndTests(); } catch (e) {} }, 0); });
    await page.waitForFunction(() => !!window.lastRunResults && Array.isArray(window.lastRunResults.results) && window.lastRunResults.results.length >= 33, null, { timeout: 240000 }).catch(() => {});
    const auto = await page.evaluate(() => {
        const lrr = window.lastRunResults;
        if (!lrr || !Array.isArray(lrr.results)) return null;
        return { n: lrr.results.length, fails: lrr.results.filter(r => !r.pass).map(r => r.example) };
    });
    if (auto) ok('E1 页面 33 例几何自测全过（' + (auto.n - auto.fails.length) + '/' + auto.n + '）',
        auto.n >= 33 && auto.fails.length === 0, auto.fails.length ? auto.fails : undefined);
    else ok('E1 页面 33 例自测结果可读', false, { lastRunResults: 'missing' });

    ok('F1 零 pageerror / 非网络 console 错误', errs.length === 0, { errs: errs.slice(0, 5), extNet: extNet.length });
    console.log(results.join('\n'));
    const failed = results.filter(r => r.startsWith('FAIL'));
    console.log(failed.length ? ('RESULT: ' + failed.length + ' FAILED') : 'RESULT: ALL PASS');
    await browser.close();
    process.exit(failed.length ? 1 : 0);
})();
