// verify_azo_local.js — 本地 SMILES 管线偶氮/联苯几何 + 3 理论结构分析 + 回归（2026-12-27）
// A 偶氮三理论结构（含 ③ 酮/环 C4-C6 键长修复）· B 小偶氮 + 联苯 · C 三结构筛选条件
// D 回归 butene2 顺式 / 苯乙烯 / 苯甲酸 · E 33 例几何自测 · F 零实验错误
const { chromium } = require('playwright');

const URL = 'http://127.0.0.1:8000/%E7%90%83%E6%A3%8D%E6%A8%A1%E5%9E%8B4.html?noauto=1';
const S3 = [
    'O=Cc1ccc(N=NC(C)(C)C(C)(C)C)cc1',
    'O=Cc1ccc(N=NC(CC)(CC)CC)cc1',
    'CC(C)C(=O)c1ccc(N=NC(C)(C)C)cc1'
];

(async () => {
    const results = [];
    const ok = (name, cond, extra) => {
        results.push((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? '  ' + JSON.stringify(extra) : ''));
    };
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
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
    await page.waitForFunction(() => !!(window.__generateFromSmiles && window.__analyzeIsomerStructure
        && window.__isomerFilter && window.__assessMoleculeQuality && window.__dragMode && window.__diag
        && window.__cisTrans && window.__ddAnim), null, { timeout: 30000 });

    // 注入只读几何测量工具（每次调用实时读取当前画布）
    await page.evaluate(() => {
        const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
        const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
        const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
        const len = (v) => Math.hypot(v[0], v[1], v[2]);
        const ang = (p0, p1, p2) => {
            const u = sub(p0, p1), v = sub(p2, p1);
            const lu = len(u), lv = len(v);
            if (lu < 1e-9 || lv < 1e-9) return NaN;
            return Math.acos(Math.max(-1, Math.min(1, dot(u, v) / (lu * lv)))) * 180 / Math.PI;
        };
        const dih = (p0, p1, p2, p3) => {
            const b1 = sub(p1, p0), b2 = sub(p2, p1), b3 = sub(p3, p2);
            const n1 = cross(b1, b2), n2 = cross(b2, b3);
            const lb2 = len(b2);
            if (lb2 < 1e-9) return NaN;
            const m1 = cross(n1, [b2[0] / lb2, b2[1] / lb2, b2[2] / lb2]);
            return Math.atan2(dot(m1, n2), dot(n1, n2)) * 180 / Math.PI;
        };
        window.__azoMeasure = () => {
            const atoms = window.__dragMode.atoms();
            const byId = new Map(atoms.map(a => [a.id, a]));
            const bonds = window.__diag.bonds().map(b => {
                const pa = byId.get(b.pair[0]).p, pb = byId.get(b.pair[1]).p;
                return Object.assign({}, b, { d: len(sub(pa, pb)) });
            });
            const adj = new Map();
            for (const b of bonds) {
                const [i, j] = b.pair;
                if (!adj.has(i)) adj.set(i, []);
                if (!adj.has(j)) adj.set(j, []);
                adj.get(i).push(j); adj.get(j).push(i);
            }
            const p = id => byId.get(id).p;
            const t = id => byId.get(id).t;
            const bondOf = (a, b) => bonds.find(x => (x.pair[0] === a && x.pair[1] === b) || (x.pair[0] === b && x.pair[1] === a));
            const ratioMax = bonds.reduce((m, b) => Math.max(m, b.target > 0 ? b.d / b.target : 0), 0);
            const longBonds = bonds.filter(b => b.target > 0 && b.d > b.target * 1.10 + 0.01)
                .map(b => ({ pair: b.pair, types: b.types, len: +b.d.toFixed(3), target: b.target }));
            const nn = bonds.find(b => b.types[0] === 'N' && b.types[1] === 'N' && b.type === 2) || null;
            let nnLen = null, nnTors = null, nnPair = null;
            if (nn) {
                nnPair = nn.pair.slice();
                nnLen = +nn.d.toFixed(3);
                const [n1, n2] = nn.pair;
                const c1 = (adj.get(n1) || []).filter(x => x !== n2 && t(x) !== 'H');
                const c2 = (adj.get(n2) || []).filter(x => x !== n1 && t(x) !== 'H');
                if (c1.length && c2.length) nnTors = +dih(p(c1[0]), p(n1), p(n2), p(c2[0])).toFixed(2);
            }
            // 最小非键距离（排除同一键对与 H 参与的近距键合）
            let minNonBond = Infinity;
            for (let i = 0; i < atoms.length; i++) {
                for (let j = i + 1; j < atoms.length; j++) {
                    const a = atoms[i], b = atoms[j];
                    if (bondOf(a.id, b.id)) continue;
                    const d = len(sub(a.p, b.p));
                    if (d < minNonBond) minNonBond = d;
                }
            }
            return {
                atoms: atoms.length, bonds: bonds.length, byId: null, adj: null,
                q: window.__assessMoleculeQuality({ fragments: 1 }),
                ratioMax: +ratioMax.toFixed(3), longBonds, nnLen, nnTors, nnPair,
                minNonBond: +minNonBond.toFixed(3)
            };
        };
        // 返回结构 ③ 羰基 C / 异丙基 CH / 环 ipso C 的局部几何与大/小键角
        window.__azoC3Geom = () => {
            const atoms = window.__dragMode.atoms();
            const byId = new Map(atoms.map(a => [a.id, a]));
            const bonds = window.__diag.bonds().map(b => {
                const pa = byId.get(b.pair[0]).p, pb = byId.get(b.pair[1]).p;
                return Object.assign({}, b, { d: len(sub(pa, pb)) });
            });
            const adj = new Map();
            for (const b of bonds) {
                const [i, j] = b.pair;
                if (!adj.has(i)) adj.set(i, []);
                if (!adj.has(j)) adj.set(j, []);
                adj.get(i).push(j); adj.get(j).push(i);
            }
            const p = id => byId.get(id).p;
            const t = id => byId.get(id).t;
            const typesOf = id => bonds.filter(b => b.pair.includes(id)).map(b => b.type);
            const bCO = bonds.find(b => b.type === 2 && b.types.includes('C') && b.types.includes('O'));
            if (!bCO) return null;
            const c4 = bCO.pair.find(id => t(id) === 'C');
            const o5 = bCO.pair.find(id => t(id) === 'O');
            const cNbs = (adj.get(c4) || []).filter(x => t(x) === 'C');
            const c2 = cNbs.find(x => !typesOf(x).some(v => v > 1.01) && (adj.get(x) || []).length === 4);
            const c6 = cNbs.find(x => x !== c2);
            if (c2 == null || c6 == null) return null;
            const ringNb = (adj.get(c6) || []).find(x => x !== c4 && t(x) === 'C');
            const dist = (a, b) => {
                const u = sub(p(a), p(b));
                return +len(u).toFixed(3);
            };
            const angle = (a, b, c) => +ang(p(a), p(b), p(c)).toFixed(2);
            const tor = (a, b, c, d) => +dih(p(a), p(b), p(c), p(d)).toFixed(2);
            const c2Nbs = (adj.get(c2) || []).slice();
            const c2Angles = [];
            for (let i = 0; i < c2Nbs.length; i++) for (let j = i + 1; j < c2Nbs.length; j++) {
                c2Angles.push(angle(c2Nbs[i], c2, c2Nbs[j]));
            }
            return {
                c2, c4, c6, o5,
                lenC2C4: dist(c2, c4), lenC4C6: dist(c4, c6), lenC4O5: dist(c4, o5),
                angAtC4: [angle(c2, c4, o5), angle(c2, c4, c6), angle(o5, c4, c6)],
                c2AngleMin: Math.min(...c2Angles), c2AngleMax: Math.max(...c2Angles),
                dihO5C4C6Ring: ringNb != null ? tor(o5, c4, c6, ringNb) : null,
                dihC2C4C6Ring: ringNb != null ? tor(c2, c4, c6, ringNb) : null
            };
        };
        // 联苯：两 6 元环平面法线夹角 + 桥键 + 环数
        window.__azoBiphenyl = () => {
            const atoms = window.__dragMode.atoms();
            const byId = new Map(atoms.map(a => [a.id, a]));
            const bonds = window.__diag.bonds().map(b => {
                const pa = byId.get(b.pair[0]).p, pb = byId.get(b.pair[1]).p;
                return Object.assign({}, b, { d: len(sub(pa, pb)) });
            });
            const rings = window.__diag.ringsInfo().filter(r => r.len === 6 && r.ids && r.ids.length === 6);
            const normals = rings.map(r => {
                const pts = r.ids.slice(0, 3).map(id => byId.get(id).p);
                const n = cross(sub(pts[1], pts[0]), sub(pts[2], pts[0]));
                const l = len(n) || 1;
                return [n[0] / l, n[1] / l, n[2] / l];
            });
            let cosPlanes = null;
            if (normals.length >= 2) cosPlanes = Math.abs(dot(normals[0], normals[1]));
            let bridge = null;
            if (rings.length >= 2) {
                const inA = new Set(rings[0].ids), inB = new Set(rings[1].ids);
                const bb = bonds.find(b => (inA.has(b.pair[0]) && inB.has(b.pair[1])) || (inB.has(b.pair[0]) && inA.has(b.pair[1])));
                if (bb) bridge = { pair: bb.pair, len: +bb.d.toFixed(3), type: bb.type };
            }
            return { atoms: atoms.length, bonds: bonds.length, ring6: rings.length, cosPlanes, bridge };
        };
    });

    // ============ A 三理论结构 + 小偶氮 ============
    const azoSmis = S3.concat(['CN=NC', 'CCN=NCC', 'c1ccccc1N=Nc1ccccc1']);
    const azoData = {};
    for (const smi of azoSmis) {
        azoData[smi] = await page.evaluate(async (s) => {
            let r = null, err = null;
            try { r = await window.__generateFromSmiles(s, {}); } catch (e) { err = String(e && e.message || e); }
            const gm = window.__azoMeasure();
            const cs = s === 'CC(C)C(=O)c1ccc(N=NC(C)(C)C)cc1' ? window.__azoC3Geom() : null;
            return {
                ok: !!(r && r.ok), rErr: r && r.error ? (r.error.msg || String(r.error)) : null,
                genErr: err, atoms: gm.atoms, bonds: gm.bonds,
                q: { ok: gm.q.ok, clashes: gm.q.clashes, badBonds: gm.q.badBonds, components: gm.q.components },
                nnLen: gm.nnLen, nnTors: gm.nnTors, ratioMax: gm.ratioMax,
                longBonds: gm.longBonds, minNonBond: gm.minNonBond, c3: cs
            };
        }, smi);
    }
    const checkStruct = (label, d, expectedAtoms, expectedBonds) => {
        const nOk = Math.abs(d.nnLen - 1.235) <= 0.05;
        const tOk = d.nnTors !== null && Math.abs(d.nnTors) >= 170;
        ok(label,
            d.ok === true && d.atoms === expectedAtoms && d.bonds === expectedBonds && d.q.ok === true
            && d.q.clashes === 0 && d.q.badBonds === 0 && d.q.components === 1
            && d.nnLen !== null && nOk && tOk
            && d.longBonds.length === 0 && d.ratioMax <= 1.10,
            { atoms: d.atoms, bonds: d.bonds, q: d.q, nnLen: d.nnLen, nnTors: d.nnTors,
              ratioMax: d.ratioMax, longBonds: d.longBonds, rErr: d.rErr, genErr: d.genErr });
    };
    checkStruct('A1 偶氮醛① O=Cc1ccc(N=NC(C)(C)C(C)(C)C)cc1 本地生成几何健康（37 原子，N=N 1.235Å trans）', azoData[S3[0]], 37, 37);
    checkStruct('A2 偶氮醛② O=Cc1ccc(N=NC(CC)(CC)CC)cc1 本地生成几何健康（37 原子，N=N trans）', azoData[S3[1]], 37, 37);
    checkStruct('A3 偶氮酮③ CC(C)C(=O)c1ccc(N=NC(C)(C)C)cc1 本地生成几何健康（37 原子，N=N trans）', azoData[S3[2]], 37, 37);
    {
        const d = azoData[S3[2]];
        const c = d.c3 || {};
        const angOk = Array.isArray(c.angAtC4) && c.angAtC4.every(v => Math.abs(v - 120) <= 4);
        ok('A4 结构③ C4–C6 修复为正常单键（1.49-1.58Å）、C2–C4 正常、C4≈120°/C2≈109.5°、羰基-环共面',
            !!c.lenC4C6 && c.lenC4C6 >= 1.49 && c.lenC4C6 <= 1.58
            && !!c.lenC2C4 && c.lenC2C4 >= 1.49 && c.lenC2C4 <= 1.58
            && angOk && c.c2AngleMin >= 104 && c.c2AngleMax <= 115
            && c.dihO5C4C6Ring !== null && Math.abs(Math.abs(c.dihO5C4C6Ring) - 180) <= 15
            && c.dihC2C4C6Ring !== null && Math.abs(c.dihC2C4C6Ring) <= 15,
            c);
    }
    checkStruct('A5 小偶氮 CN=NC（10 原子）几何健康', azoData['CN=NC'], 10, 9);
    checkStruct('A6 小偶氮 CCN=NCC（16 原子）几何健康（手性/偶氮回归）', azoData['CCN=NCC'], 16, 15);
    checkStruct('A7 偶氮苯 c1ccccc1N=Nc1ccccc1（24 原子）几何健康（N=N trans 180°）', azoData['c1ccccc1N=Nc1ccccc1'], 24, 25);

    // ============ B 联苯 ============
    const bip = await page.evaluate(async () => {
        let r = null, err = null;
        try { r = await window.__generateFromSmiles('c1ccccc1-c1ccccc1', {}); } catch (e) { err = String(e && e.message || e); }
        return { ok: !!(r && r.ok), err, gm: window.__azoMeasure(), bp: window.__azoBiphenyl() };
    });
    ok('B1 联苯 c1ccccc1-c1ccccc1 本地生成：22 原子 / 2 个六元环 / 共面 / 桥键正常 / 无坏键',
        bip.ok === true && bip.gm.atoms === 22 && bip.gm.bonds === 23
        && bip.gm.q.ok === true && bip.gm.q.clashes === 0 && bip.gm.q.badBonds === 0 && bip.gm.q.components === 1
        && bip.gm.longBonds.length === 0 && bip.gm.ratioMax <= 1.10
        && bip.bp.ring6 === 2 && bip.bp.cosPlanes !== null && bip.bp.cosPlanes >= 0.9
        && !!bip.bp.bridge && bip.bp.bridge.type === 1 && bip.bp.bridge.len >= 1.49 && bip.bp.bridge.len <= 1.60,
        { gm: bip.gm, bp: bip.bp, err: bip.err });

    // ============ C 三理论结构官能团/¹H NMR/自定义基团条件 ============
    const anData = await page.evaluate((smis) => {
        const out = {};
        for (const s of smis) {
            const an = window.__analyzeIsomerStructure(s);
            out[s] = an ? {
                groups: an.groups, hTypes: an.hTypes, ratio: an.ratio,
                methyl: an.groupCounts ? an.groupCounts.methyl : null,
                ketone: an.groupCounts ? an.groupCounts.ketone : null,
                ald: an.groupCounts ? an.groupCounts.ald : null,
                oh: window.__isomerFilter.matchCustom(an, 'R-OH'),
                azo: window.__isomerFilter.matchCustom(an, 'R-N=N-R'),
                arCHO: window.__isomerFilter.matchCustom(an, 'Rc1ccc(C=O)cc1'),
                coreCHO: window.__isomerFilter.matchCustom(an, 'O=Cc1ccc(R)cc1')
            } : null;
        }
        return out;
    }, S3);
    const hasGroups = (an, want) => want.every(g => an.groups.indexOf(g) >= 0);
    const customOk = (an) => an.oh === false && an.azo === true && an.arCHO === true && an.coreCHO === true;
    {
        const a1 = anData[S3[0]];
        ok('C1 结构①分析：醛/苯环/芳香/环/甲基、¹H 峰面积比 1:2:2:6:9、自定义 R-OH×/R-N=N-R✓/R-ArCHO✓',
            !!a1 && hasGroups(a1, ['ald', 'benzene', 'aromatic', 'ring', 'methyl'])
            && a1.hTypes.ald === true && a1.hTypes.ar === true && a1.hTypes.oh === false
            && a1.ratio === '1:2:2:6:9' && a1.methyl === 5 && a1.ald === 1 && a1.ketone === 0 && customOk(a1), a1);
        const a2 = anData[S3[1]];
        ok('C2 结构②分析：醛/苯环/芳香/环/甲基、¹H 峰面积比 1:2:2:6:9、甲基数 3、自定义基团结合同样命中',
            !!a2 && hasGroups(a2, ['ald', 'benzene', 'aromatic', 'ring', 'methyl'])
            && a2.hTypes.ald === true && a2.hTypes.ar === true && a2.hTypes.oh === false
            && a2.ratio === '1:2:2:6:9' && a2.methyl === 3 && a2.ald === 1 && a2.ketone === 0 && customOk(a2), a2);
        const a3 = anData[S3[2]];
        ok('C3 结构③分析：酮/苯环/芳香/环/甲基（非醛）、¹H 峰面积比 6:1:2:2:9、酮 1/甲基 5、自定义 R-N=N-R✓/ArCHO✓',
            !!a3 && hasGroups(a3, ['ketone', 'benzene', 'aromatic', 'ring', 'methyl'])
            && a3.groups.indexOf('ald') < 0 && a3.hTypes.ald === false && a3.hTypes.ar === true
            && a3.ratio === '6:1:2:2:9' && a3.methyl === 5 && a3.ketone === 1 && a3.ald === 0 && customOk(a3), a3);
    }

    // ============ D 回归：butene2 顺式 / 苯乙烯 / 苯甲酸 ============
    const d1 = await page.evaluate(() => {
        window.__diag.generate('butene2');
        const atoms = window.__dragMode.atoms();
        const bonds = window.__diag.bonds();
        const db = bonds.find(b => b.types[0] === 'C' && b.types[1] === 'C' && b.type === 2);
        const cis = db ? window.__cisTrans.of(db.pair[0], db.pair[1]) : null;
        return {
            atoms: atoms.length, bonds: bonds.length, cis,
            pair: db ? db.pair : null, dbLen: db ? +db.len.toFixed(3) : null,
            q: window.__assessMoleculeQuality({ fragments: 1 })
        };
    });
    ok('D1 butene2 顺式示例回归：12 原子、C=C 双键、__cisTrans.of = cis、质量健康（示例为预置坐标，C=C 1.10Å）',
        d1.atoms === 12 && d1.bonds === 11 && d1.cis === 'cis' && d1.q && d1.q.ok === true
        && !!d1.pair && Math.abs(d1.dbLen - 1.1) <= 0.02, d1);

    for (const [key, label, smi, expAtoms] of [
        ['styrene', 'D2 回归 C=Cc1ccccc1（16 原子）：本地管线几何健康、非键最近距 >1.5Å', 'C=Cc1ccccc1', 16],
        ['benzoic', 'D3 回归 O=C(O)c1ccccc1（15 原子）：本地管线几何健康、非键最近距 >1.5Å', 'O=C(O)c1ccccc1', 15]
    ]) {
        const dd = await page.evaluate(async (s) => {
            let r = null, err = null;
            try { r = await window.__generateFromSmiles(s, {}); } catch (e) { err = String(e && e.message || e); }
            return { ok: !!(r && r.ok), err, gm: window.__azoMeasure() };
        }, smi);
        ok(label,
            dd.ok === true && dd.gm.atoms === expAtoms && dd.gm.q.ok === true && dd.gm.q.clashes === 0
            && dd.gm.q.badBonds === 0 && dd.gm.q.components === 1
            && dd.gm.longBonds.length === 0 && dd.gm.ratioMax <= 1.10 && dd.gm.minNonBond > 1.5,
            { atoms: dd.gm.atoms, q: dd.gm.q, ratioMax: dd.gm.ratioMax, minNonBond: dd.gm.minNonBond, longBonds: dd.gm.longBonds, err: dd.err });
    }

    // ============ E 33 例几何自测 ============
    await page.evaluate(() => {
        window.lastRunResults = null;
        setTimeout(() => { try { runAllExamplesAndTests(); } catch (e) {} }, 0);
    });
    await page.waitForFunction(() => !!window.lastRunResults && Array.isArray(window.lastRunResults.results)
        && window.lastRunResults.results.length >= 33, null, { timeout: 240000 }).catch(() => {});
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
    console.log('EXTNET ' + extNet.length);
    await browser.close();
    process.exit(failed.length ? 1 : 0);
})();
