// 异构体面板：结构简式 + 键线式缩略图 验证（2026-10）
// 2026-10-17：缩略图/大图改为本地 SmilesDrawer v1.2.0 渲染（画布，非 PubChem 图片；离线可用、羟基合并 OH）
const { chromium } = require('playwright');
(async () => {
    const results = [];
    const ok = (name, cond, extra) => results.push((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? '  ' + JSON.stringify(extra) : ''));
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    const errs = [];
    page.on('pageerror', e => errs.push('pageerror: ' + e.message));
    const netErrs = [];
    page.on('console', m => { if (m.type() !== 'error') return; const t = m.text(); if (/Failed to load resource|net::ERR_|ERR_CONNECTION|ERR_TIMED_OUT|ERR_FAILED/i.test(t)) netErrs.push(t); else errs.push('console: ' + t); });
    await page.goto('http://127.0.0.1:8000/%E7%90%83%E6%A3%8D%E6%A8%A1%E5%9E%8B4.html');
    await page.waitForFunction(() => window.__smilesToCondensed && window.__setInputPanelOpen, { timeout: 30000 });

    // 1) 函数电池（页面内）
    const battery = [
        ['CCO', 'CH3CH2OH'], ['COC', 'CH3OCH3'], ['CC(=O)O', 'CH3COOH'], ['COC=O', 'CH3OCHO'],
        ['C=O', 'HCHO'], ['CC#N', 'CH3CN'], ['c1ccccc1', 'C6H6'], ['C1=CC=CC=C1', 'C6H6'],
        ['Cc1ccccc1', 'C6H5CH3'], ['C=Cc1ccccc1', 'C6H5CH=CH2'], ['OCCO', 'HOCH2CH2OH'],
        ['CC(=O)Oc1ccccc1', 'C6H5OCOCH3'], ['CN(=O)=O', 'CH3NO2'], ['CC(C)(C)C', 'CH3C(CH3)2CH3'],
        ['c1ccncc1', null], ['C1CCCCC1', null],
    ];
    const bat = await page.evaluate((cases) => {
        return cases.map(([smi, exp]) => {
            let got = null;
            try { got = window.__smilesToCondensed(smi); } catch (e) { got = 'THREW:' + e.message; }
            return { smi, exp, got, ok: got === exp };
        });
    }, battery);
    const badBat = bat.filter(b => !b.ok);
    ok('B1 转换器电池 ' + (battery.length - badBat.length) + '/' + battery.length, badBat.length === 0, badBat.slice(0, 4));

    const sub = await page.evaluate(() => window.__toSubscriptCondensed('CH3CH(CH3)2'));
    ok('B2 展示下标化 (CH3)2', sub === 'CH\u2083CH(CH\u2083)\u2082', sub);

    // 1b) 本地键线式渲染器（SmilesDrawer 内联）：有笔画 + 红色 O 标签（元素配色）
    const skel = await page.evaluate(() => {
        const cv = document.createElement('canvas');
        cv.width = 144; cv.height = 108;
        cv.style.cssText = 'position:fixed; left:-9999px; top:0;';
        document.body.appendChild(cv);
        const drawn = window.__skeletalRender(cv, 'CCO', 144, 108);
        const d = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data;
        let inked = 0, red = 0;
        for (let i = 0; i < d.length; i += 4) {
            if (d[i + 3] > 12 && (d[i] < 245 || d[i + 1] < 245 || d[i + 2] < 245)) inked++;
            if (d[i] > 140 && d[i + 1] < 110 && d[i + 2] < 110) red++;
        }
        const flag = cv.dataset.rendered === '1';
        cv.remove();
        return { drawn, inked, red, flag };
    });
    ok('B3 本地渲染（乙醇：笔画 ' + skel.inked + 'px + 红色 O 标签 ' + skel.red + 'px）', skel.drawn === true && skel.flag && skel.inked > 80 && skel.red > 15, skel);

    // 2) 真实流程：C2H6O → 面板
    await page.evaluate(() => window.__setInputPanelOpen(true));
    await page.fill('#formula-input', 'C2H6O');
    await page.press('#formula-input', 'Enter');
    await page.waitForFunction(() => {
        const p = document.getElementById('isomer-panel');
        return p && p.style.display === 'flex';
    }, { timeout: 40000 });
    // 缩略图为本地画布（懒渲染：行进入视口后 data-rendered='1'）
    await page.waitForFunction(() => {
        const cvs = Array.from(document.querySelectorAll('#isomer-list [data-role="skeletal-thumb"] canvas'));
        return cvs.length >= 2 && cvs.every(c => c.dataset.rendered === '1');
    }, null, { timeout: 30000 }).catch(() => {});
    const stat = await page.evaluate(() => {
        const rows = Array.from(document.querySelectorAll('#isomer-list label'));
        const texts = rows.map(r => r.textContent);
        const cvs = Array.from(document.querySelectorAll('#isomer-list [data-role="skeletal-thumb"] canvas'));
        const condSpans = Array.from(document.querySelectorAll('#isomer-list span[style*="255, 210, 138"]')).map(s => s.textContent);
        return {
            rows: rows.length,
            texts: texts,
            condSpans: condSpans,
            cvs: cvs.length,
            rendered: cvs.filter(c => c.dataset.rendered === '1').length,
            nativeImgs: document.querySelectorAll('#isomer-list img').length,
        };
    });
    ok('C1 行数=2（乙醇/甲醚）', stat.rows === 2, stat.rows);
    const joined = stat.texts.join(' | ');
    ok('C2 行含下标结构简式 CH₃CH₂OH', joined.includes('CH\u2083CH\u2082OH'), stat.condSpans);
    ok('C3 行含下标结构简式 CH₃OCH₃', joined.includes('CH\u2083OCH\u2083'));
    ok('C4 行含下标分子式 C₂H₆O', joined.includes('C\u2082H\u2086O'));
    ok('C5 键线式缩略图 2/2 本地画布渲染（零 PubChem 图片）', stat.cvs === 2 && stat.rendered === 2 && stat.nativeImgs === 0, { canvases: stat.cvs, rendered: stat.rendered, nativeImgs: stat.nativeImgs });

    await page.screenshot({ path: 'verify_isomer_condensed.png' });

    // 2b) 点击缩略图放大查看（2026-10 新增）
    const thumbBox = await page.locator('#isomer-list [data-role="skeletal-thumb"]').first().boundingBox();
    ok('F0 缩略图可定位', !!thumbBox, thumbBox ? { x: Math.round(thumbBox.x), y: Math.round(thumbBox.y) } : null);
    if (thumbBox) {
        const cx = thumbBox.x + thumbBox.width / 2, cy = thumbBox.y + thumbBox.height / 2;
        const cbBefore = await page.evaluate(() => document.querySelectorAll('#isomer-list input[type="checkbox"]:checked').length);
        await page.mouse.click(cx, cy);
        const lbOpen = await page.waitForFunction(() => {
            const lb = document.getElementById('skeletal-lightbox');
            const cv = document.getElementById('skeletal-lightbox-canvas');
            const load = document.getElementById('skeletal-lightbox-loading');
            return lb && lb.style.display === 'flex' && cv && cv.dataset.rendered === '1'
                && cv.width >= 600 && load && load.style.display === 'none';
        }, null, { timeout: 30000 }).then(() => true).catch(() => false);
        ok('F1 点击缩略图弹出大图并本地渲染', lbOpen);
        const lbStat = await page.evaluate(() => {
            const cv = document.getElementById('skeletal-lightbox-canvas');
            const cap = document.getElementById('skeletal-lightbox-caption');
            const cbAfter = document.querySelectorAll('#isomer-list input[type="checkbox"]:checked').length;
            const cnt = document.getElementById('isomer-count');
            // 回归保护：内容应充满大部分画布（防"CSS/后备尺寸不一致导致缩放失控画成一小团"回归）
            const dd = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data;
            let minX = 1e9, maxX = -1;
            for (let y = 0; y < cv.height; y++) for (let x = 0; x < cv.width; x++) {
                const i = (y * cv.width + x) * 4;
                if (dd[i + 3] > 12 && (dd[i] < 245 || dd[i + 1] < 245 || dd[i + 2] < 245)) {
                    if (x < minX) minX = x;
                    if (x > maxX) maxX = x;
                }
            }
            return { w: cv.width, h: cv.height, inkW: maxX >= minX ? maxX - minX : 0, cap: cap ? cap.textContent : '', checked: cbAfter, count: cnt ? cnt.textContent : '' };
        });
        ok('F2 大图后备分辨率 ' + lbStat.w + 'x' + lbStat.h + '，内容宽 ' + lbStat.inkW + 'px（缩放正常）', lbStat.w >= 300 && lbStat.inkW >= 400);
        ok('F3 图说含名称/分子式/结构简式', lbStat.cap.includes('ethanol') && lbStat.cap.includes('C\u2082H\u2086O') && lbStat.cap.includes('CH\u2083CH\u2082OH'), lbStat.cap);
        ok('F4 点缩略图不改变勾选（前 ' + cbBefore + ' 后 ' + lbStat.checked + '，' + lbStat.count + '）', cbBefore === 0 && lbStat.checked === 0 && /已选 0 个/.test(lbStat.count));
        await page.screenshot({ path: 'verify_isomer_lightbox.png' });
        await page.mouse.click(8, 8);
        const closed1 = await page.waitForFunction(() => document.getElementById('skeletal-lightbox').style.display === 'none', null, { timeout: 6000 }).then(() => true).catch(() => false);
        ok('F5 点暗背景关闭', closed1);
        await page.mouse.click(cx, cy);
        await page.waitForFunction(() => document.getElementById('skeletal-lightbox').style.display === 'flex', null, { timeout: 8000 }).catch(() => {});
        await page.keyboard.press('Escape');
        const closed2 = await page.waitForFunction(() => document.getElementById('skeletal-lightbox').style.display === 'none', null, { timeout: 6000 }).then(() => true).catch(() => false);
        ok('F6 Escape 关闭', closed2);
        await page.mouse.click(cx, cy);
        await page.waitForFunction(() => document.getElementById('skeletal-lightbox').style.display === 'flex', null, { timeout: 8000 }).catch(() => {});
        const closeBox = await page.locator('#skeletal-lightbox-close').boundingBox();
        let closed3 = false;
        if (closeBox) {
            await page.mouse.click(closeBox.x + closeBox.width / 2, closeBox.y + closeBox.height / 2);
            closed3 = await page.waitForFunction(() => document.getElementById('skeletal-lightbox').style.display === 'none', null, { timeout: 6000 }).then(() => true).catch(() => false);
        }
        ok('F7 ✕ 按钮关闭', closed3);

        // ---- 2c) 放大界面左右切换 + 勾选生成（2026-10-17 新增）----
        await page.mouse.click(cx, cy);
        await page.waitForFunction(() => {
            const lb = document.getElementById('skeletal-lightbox');
            const cv = document.getElementById('skeletal-lightbox-canvas');
            return lb && lb.style.display === 'flex' && cv && cv.dataset.rendered === '1';
        }, null, { timeout: 30000 }).catch(() => {});
        const g1 = await page.evaluate(() => {
            const idx = document.getElementById('skeletal-lightbox-index');
            const cap = document.getElementById('skeletal-lightbox-caption');
            const pick = document.getElementById('skeletal-lightbox-pick');
            const cb = document.getElementById('skeletal-lightbox-pick-cb');
            return {
                idx: idx ? idx.textContent : '', idxShown: idx ? idx.style.display !== 'none' : false,
                cap: cap ? cap.textContent : '',
                pickShown: pick ? getComputedStyle(pick).display !== 'none' : false,
                pickChecked: cb ? cb.checked : null,
                keysShown: (function () { const k = document.getElementById('skeletal-lightbox-keys'); return k ? getComputedStyle(k).display !== 'none' : false; })(),
                keysText: (function () { const k = document.getElementById('skeletal-lightbox-keys'); return k ? k.textContent : ''; })(),
                smiles: window.__skeletalLightbox.state().smiles,
            };
        });
        ok('G1 放大界面位置指示 1/2 + 勾选框初始未选 + 快捷键提示', g1.idx === '1 / 2' && g1.idxShown && g1.cap.includes('ethanol') && g1.pickShown && g1.pickChecked === false && g1.keysShown && /Enter/.test(g1.keysText) && /←/.test(g1.keysText) && /Home\/End/.test(g1.keysText) && /PgUp\/PgDn/.test(g1.keysText) && /Ctrl\+A/.test(g1.keysText) && /Ctrl\+Enter/.test(g1.keysText) && /空格/.test(g1.keysText), { idx: g1.idx, cap: g1.cap.slice(0, 40), pickShown: g1.pickShown, pickChecked: g1.pickChecked, keysShown: g1.keysShown, keysText: g1.keysText });
        await page.screenshot({ path: 'verify_isomer_lightbox_nav.png' });
        // 点 › 切换到第 2 项
        const nextBox = await page.locator('#skeletal-lightbox-next').boundingBox();
        let g2 = null;
        if (nextBox) {
            await page.mouse.click(nextBox.x + nextBox.width / 2, nextBox.y + nextBox.height / 2);
            await page.waitForFunction((prevSmiles) => {
                const st = window.__skeletalLightbox.state();
                const idx = document.getElementById('skeletal-lightbox-index');
                return st.smiles !== prevSmiles && idx && idx.textContent === '2 / 2';
            }, g1.smiles, { timeout: 15000 }).catch(() => {});
            g2 = await page.evaluate(() => ({
                idx: document.getElementById('skeletal-lightbox-index').textContent,
                cap: document.getElementById('skeletal-lightbox-caption').textContent,
                smiles: window.__skeletalLightbox.state().smiles,
            }));
        }
        ok('G2 点 › 切换下一项（2/2，图说与结构变化）', !!g2 && g2.idx === '2 / 2' && g2.smiles !== g1.smiles && !g2.cap.includes('ethanol'), g2 ? { idx: g2.idx, smiles: g2.smiles, cap: g2.cap.slice(0, 40) } : null);
        // 点 ‹ 回退 + 向左环绕
        const prevBox = await page.locator('#skeletal-lightbox-prev').boundingBox();
        let g3 = null;
        if (prevBox) {
            const pcx = prevBox.x + prevBox.width / 2, pcy = prevBox.y + prevBox.height / 2;
            await page.mouse.click(pcx, pcy);
            const back1 = await page.waitForFunction(() => document.getElementById('skeletal-lightbox-index').textContent === '1 / 2', null, { timeout: 8000 }).then(() => true).catch(() => false);
            await page.mouse.click(pcx, pcy);
            const wrap2 = await page.waitForFunction(() => document.getElementById('skeletal-lightbox-index').textContent === '2 / 2', null, { timeout: 8000 }).then(() => true).catch(() => false);
            g3 = { back1, wrap2 };
        }
        ok('G3 点 ‹ 回退且向左循环（2/2 → 1/2 → 2/2 环绕）', !!g3 && g3.back1 && g3.wrap2, g3);
        // 方向键：2/2 →（→ 环绕）1/2 →（←）2/2
        await page.keyboard.press('ArrowRight');
        await page.waitForTimeout(150);
        const g4a = await page.evaluate(() => document.getElementById('skeletal-lightbox-index').textContent);
        await page.keyboard.press('ArrowLeft');
        await page.waitForTimeout(150);
        const g4b = await page.evaluate(() => document.getElementById('skeletal-lightbox-index').textContent);
        ok('G4 ←/→ 方向键切换（右环绕 2/2→1/2，左回 1/2→2/2）', g4a === '1 / 2' && g4b === '2 / 2', { g4a, g4b });
        // 勾选「生成此分子」（当前 2/2，未选）
        const pickBox = await page.locator('#skeletal-lightbox-pick').boundingBox();
        let g5 = null;
        if (pickBox) {
            await page.mouse.click(pickBox.x + 10, pickBox.y + pickBox.height / 2);
            await page.waitForTimeout(160);
            g5 = await page.evaluate(() => {
                const rows = Array.from(document.querySelectorAll('#isomer-list label'));
                return {
                    idx: document.getElementById('skeletal-lightbox-index').textContent,
                    cb: document.getElementById('skeletal-lightbox-pick-cb').checked,
                    rows: rows.map(r => r.querySelector('input').checked),
                    cnt: document.getElementById('isomer-count').textContent,
                    lbCnt: document.getElementById('skeletal-lightbox-picked').textContent,
                };
            });
        }
        ok('G5 放大界面勾选「生成此分子」→ 行勾选+计数同步（已选 1 个）', !!g5 && g5.cb === true && g5.rows[1] === true && g5.rows[0] === false && /已选 1 个/.test(g5.cnt) && /已选 1 个/.test(g5.lbCnt), g5);
        // 切换后勾选状态跟随：1/2（未选）↔ 2/2（已选）
        await page.keyboard.press('ArrowLeft');
        await page.waitForTimeout(150);
        const g6a = await page.evaluate(() => ({
            idx: document.getElementById('skeletal-lightbox-index').textContent,
            checked: document.getElementById('skeletal-lightbox-pick-cb').checked,
        }));
        await page.keyboard.press('ArrowRight');
        await page.waitForTimeout(150);
        const g6b = await page.evaluate(() => ({
            idx: document.getElementById('skeletal-lightbox-index').textContent,
            checked: document.getElementById('skeletal-lightbox-pick-cb').checked,
        }));
        ok('G6 切换后勾选状态跟随（1/2 未选 → 2/2 已选）', g6a.idx === '1 / 2' && g6a.checked === false && g6b.idx === '2 / 2' && g6b.checked === true, { g6a, g6b });
        // 取消勾选 → 计数归零
        const pickBox2 = await page.locator('#skeletal-lightbox-pick').boundingBox();
        let g7 = null;
        if (pickBox2) {
            await page.mouse.click(pickBox2.x + 10, pickBox2.y + pickBox2.height / 2);
            await page.waitForTimeout(160);
            g7 = await page.evaluate(() => ({
                cb: document.getElementById('skeletal-lightbox-pick-cb').checked,
                n: document.querySelectorAll('#isomer-list input[type="checkbox"]:checked').length,
                cnt: document.getElementById('isomer-count').textContent,
            }));
        }
        ok('G7 放大界面取消勾选 → 行/计数归零', !!g7 && g7.cb === false && g7.n === 0 && /已选 0 个/.test(g7.cnt), g7);
        // Enter 快捷键勾选/取消（当前 2/2 未选；G7 的鼠标点击可能让勾选框持有焦点）
        await page.keyboard.press('Enter');
        await page.waitForTimeout(160);
        const g8a = await page.evaluate(() => {
            const rows = Array.from(document.querySelectorAll('#isomer-list label'));
            return {
                idx: document.getElementById('skeletal-lightbox-index').textContent,
                cb: document.getElementById('skeletal-lightbox-pick-cb').checked,
                rows: rows.map(r => r.querySelector('input').checked),
                cnt: document.getElementById('isomer-count').textContent,
                lbCnt: document.getElementById('skeletal-lightbox-picked').textContent,
            };
        });
        await page.keyboard.press('Enter');
        await page.waitForTimeout(160);
        const g8b = await page.evaluate(() => ({
            cb: document.getElementById('skeletal-lightbox-pick-cb').checked,
            n: document.querySelectorAll('#isomer-list input[type="checkbox"]:checked').length,
            cnt: document.getElementById('isomer-count').textContent,
        }));
        ok('G8 Enter 勾选/取消「生成此分子」（行勾选 + 计数同步）',
            g8a.idx === '2 / 2' && g8a.cb === true && g8a.rows[1] === true && g8a.rows[0] === false &&
            /已选 1 个/.test(g8a.cnt) && /已选 1 个/.test(g8a.lbCnt) &&
            g8b.cb === false && g8b.n === 0 && /已选 0 个/.test(g8b.cnt),
            { on: g8a, off: g8b });
        // 输入框内 ←/→/Enter/Home/End/PgUp/PgDn/空格/Ctrl+A/Ctrl+Enter 不得被查看器快捷键吞掉
        // （SMILES 小键盘输入、筛选输入等场景）
        const g9 = await page.evaluate(() => {
            const inp = document.createElement('input');
            inp.type = 'text';
            inp.id = '__slb_probe_input';
            inp.style.cssText = 'position:fixed;left:-999px;top:0;';
            document.body.appendChild(inp);
            inp.focus();
            const idxBefore = document.getElementById('skeletal-lightbox-index').textContent;
            const cbBefore = document.getElementById('skeletal-lightbox-pick-cb').checked;
            const keysBefore = document.getElementById('skeletal-lightbox-keys').textContent;
            const nBefore = document.querySelectorAll('#isomer-list input[type="checkbox"]:checked').length;
            ['ArrowLeft', 'ArrowRight', 'Enter', 'Home', 'End', 'PageUp', 'PageDown', ' '].forEach(key => {
                inp.dispatchEvent(new KeyboardEvent('keydown', { key: key, bubbles: true, cancelable: true }));
            });
            inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', ctrlKey: true, bubbles: true, cancelable: true }));
            inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true, cancelable: true }));
            const idxAfter = document.getElementById('skeletal-lightbox-index').textContent;
            const cbAfter = document.getElementById('skeletal-lightbox-pick-cb').checked;
            const keysAfter = document.getElementById('skeletal-lightbox-keys').textContent;
            const nAfter = document.querySelectorAll('#isomer-list input[type="checkbox"]:checked').length;
            const open = window.__skeletalLightbox.state().open;
            inp.remove();
            return { idxBefore, idxAfter, cbBefore, cbAfter, keysBefore, keysAfter, nBefore, nAfter, open };
        });
        ok('G9 输入框内方向键/回车/空格/Ctrl+A/Ctrl+Enter 均不触发查看器快捷键', g9.open === true && g9.idxBefore === g9.idxAfter && g9.cbBefore === g9.cbAfter && g9.nBefore === g9.nAfter && g9.keysBefore === g9.keysAfter, g9);
        // Home/End：首项/末项（2 项面板，当前 2/2）
        await page.keyboard.press('Home');
        await page.waitForTimeout(150);
        const g10a = await page.evaluate(() => document.getElementById('skeletal-lightbox-index').textContent);
        await page.keyboard.press('End');
        await page.waitForTimeout(150);
        const g10b = await page.evaluate(() => document.getElementById('skeletal-lightbox-index').textContent);
        ok('G10 Home/End 跳到首项/末项（2/2 → 1/2 → 2/2）', g10a === '1 / 2' && g10b === '2 / 2', { g10a, g10b });
        await page.keyboard.press('Escape');
        await page.waitForFunction(() => document.getElementById('skeletal-lightbox').style.display === 'none', null, { timeout: 6000 }).catch(() => {});

        // ---- 2d) 快捷键扩展：25 项合成列表（Home/End、PgUp/PgDn、Ctrl+A、空格、Ctrl+Enter）----
        await page.evaluate(() => window.__hideIsomerPanel());
        await page.waitForFunction(() => window.__ddAnim.idle(), null, { timeout: 5000 }).catch(() => {});
        await page.evaluate(() => {
            const items = [];
            for (let i = 0; i < 25; i++) {
                items.push({ name: '测试候选 ' + (i + 1), formula: 'C2H6O', smiles: 'CCO', cond: 'CH3CH2OH' });
            }
            window.__showIsomerPanel('C2H6O', items);
            window.__openSkeletalLightbox(items[0]);
        });
        await page.waitForFunction(() => {
            const lb = document.getElementById('skeletal-lightbox');
            const idx = document.getElementById('skeletal-lightbox-index');
            return lb && lb.style.display === 'flex' && idx && idx.textContent === '1 / 25';
        }, null, { timeout: 15000 }).catch(() => {});
        const g10c = await page.evaluate(() => window.__skeletalLightbox.state());
        ok('G10b 25 项合成列表打开（1/25）', g10c.open === true && g10c.total === 25 && g10c.indexText === '1 / 25', { total: g10c.total, indexText: g10c.indexText });

        // PageDown/PageUp：每次 ±10，越界夹取（1 → 11 → 21 → 25(夹取) → 15）
        const jumps = [];
        await page.keyboard.press('PageDown');
        await page.waitForTimeout(120);
        jumps.push(await page.evaluate(() => document.getElementById('skeletal-lightbox-index').textContent));
        await page.keyboard.press('PageDown');
        await page.waitForTimeout(120);
        jumps.push(await page.evaluate(() => document.getElementById('skeletal-lightbox-index').textContent));
        await page.keyboard.press('PageDown');
        await page.waitForTimeout(120);
        jumps.push(await page.evaluate(() => document.getElementById('skeletal-lightbox-index').textContent));
        await page.keyboard.press('PageUp');
        await page.waitForTimeout(120);
        jumps.push(await page.evaluate(() => document.getElementById('skeletal-lightbox-index').textContent));
        ok('G11 PgDn/PgUp 每次跳 10 并在边界夹取（11/25 → 21/25 → 25/25 → 15/25）',
            jumps[0] === '11 / 25' && jumps[1] === '21 / 25' && jumps[2] === '25 / 25' && jumps[3] === '15 / 25', { jumps });

        // Ctrl+A：全选当前筛选可见项 → 再次按下取消全选（计数与面板「全选」同步）
        await page.keyboard.press('Control+a');
        await page.waitForTimeout(150);
        const g12a = await page.evaluate(() => ({
            n: document.querySelectorAll('#isomer-list input[type="checkbox"]:checked').length,
            cnt: document.getElementById('isomer-count').textContent,
            all: document.getElementById('isomer-select-all').checked,
            keys: document.getElementById('skeletal-lightbox-keys').textContent,
            lbCnt: document.getElementById('skeletal-lightbox-picked').textContent,
            pick: document.getElementById('skeletal-lightbox-pick-cb').checked,
        }));
        await page.keyboard.press('Control+a');
        await page.waitForTimeout(150);
        const g12b = await page.evaluate(() => ({
            n: document.querySelectorAll('#isomer-list input[type="checkbox"]:checked').length,
            cnt: document.getElementById('isomer-count').textContent,
            all: document.getElementById('isomer-select-all').checked,
            keys: document.getElementById('skeletal-lightbox-keys').textContent,
        }));
        ok('G12 Ctrl+A 全选/取消全选当前筛选（25 → 0，计数与「全选」同步）',
            g12a.n === 25 && /已选 25 个/.test(g12a.cnt) && /已选 25 个/.test(g12a.lbCnt) && g12a.all === true && /已全选/.test(g12a.keys) &&
            g12b.n === 0 && /已选 0 个/.test(g12b.cnt) && g12b.all === false && /已取消全选/.test(g12b.keys),
            { on: g12a, off: g12b });

        // 空格：焦点在勾选框上时只由浏览器原生切换一次（不双重翻转）
        await page.keyboard.press('Home');
        await page.waitForTimeout(120);
        await page.focus('#skeletal-lightbox-pick-cb');
        await page.keyboard.press('Space');
        await page.waitForTimeout(150);
        const g13a = await page.evaluate(() => ({
            cb: document.getElementById('skeletal-lightbox-pick-cb').checked,
            row0: document.querySelectorAll('#isomer-list input[type="checkbox"]')[0].checked,
            n: document.querySelectorAll('#isomer-list input[type="checkbox"]:checked').length,
            idx: document.getElementById('skeletal-lightbox-index').textContent,
        }));
        await page.keyboard.press('Space');
        await page.waitForTimeout(150);
        const g13b = await page.evaluate(() => ({
            cb: document.getElementById('skeletal-lightbox-pick-cb').checked,
            n: document.querySelectorAll('#isomer-list input[type="checkbox"]:checked').length,
        }));
        ok('G13 勾选框聚焦时空格恰好切换一次（无双重翻转）', g13a.idx === '1 / 25' && g13a.cb === true && g13a.row0 === true && g13a.n === 1 && g13b.cb === false && g13b.n === 0, { on: g13a, off: g13b });

        // Ctrl+Enter：未勾选时给出可见提示且不关闭查看器（已勾选时才触发生成）
        await page.keyboard.press('Control+Enter');
        await page.waitForTimeout(200);
        const g14 = await page.evaluate(() => ({
            open: window.__skeletalLightbox.state().open,
            idx: document.getElementById('skeletal-lightbox-index').textContent,
            keys: document.getElementById('skeletal-lightbox-keys').textContent,
            n: document.querySelectorAll('#isomer-list input[type="checkbox"]:checked').length,
        }));
        ok('G14 Ctrl+Enter 未勾选时提示先勾选（查看器保持打开、不触发生成）',
            g14.open === true && g14.idx === '1 / 25' && g14.n === 0 && /请先用 Enter 勾选/.test(g14.keys), g14);

        await page.keyboard.press('Escape');
        await page.waitForFunction(() => document.getElementById('skeletal-lightbox').style.display === 'none', null, { timeout: 6000 }).catch(() => {});
        await page.evaluate(() => window.__hideIsomerPanel());
        await page.waitForFunction(() => window.__ddAnim.idle(), null, { timeout: 5000 }).catch(() => {});
    }

    // 3) 页面 33 例几何自测回归（注意：waitForFunction 的 options 必须放第 3 个参数，
    //    第 2 个参数是 arg——曾把 {timeout} 误传第 2 参导致默认 30s 超时截断 ~40s 的自测）
    await page.evaluate(() => { setTimeout(() => { try { runAllExamplesAndTests(); } catch (e) {} }, 0); });
    await page.waitForFunction(() => !!window.lastRunResults, null, { timeout: 240000 }).catch(() => {});
    const auto = await page.evaluate(() => {
        const lrr = window.lastRunResults;
        if (!lrr || !Array.isArray(lrr.results)) return null;
        return { n: lrr.results.length, fails: lrr.results.filter(r => !r.pass).map(r => r.example), ts: lrr.timestamp };
    });
    if (auto) {
        const passCount = auto.n - auto.fails.length;
        ok('D1 页面 33 例自测全过（' + passCount + '/' + auto.n + '）', auto.n >= 30 && auto.fails.length === 0, auto.fails.length ? auto.fails : undefined);
    } else ok('D1 页面自测结果可读', false, { lastRunResults: 'missing' });

    ok('E1 零 console 错误', errs.length === 0, { errs: errs.slice(0, 3), extNet: netErrs.length });
    console.log(results.join('\n'));
    const failed = results.filter(r => r.startsWith('FAIL'));
    console.log(failed.length ? ('RESULT: ' + failed.length + ' FAILED') : 'RESULT: ALL PASS');
    await browser.close();
    process.exit(failed.length ? 1 : 0);
})();
