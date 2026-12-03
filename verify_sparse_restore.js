// 验证：大分子「稀疏视觉」在历史恢复路径上的保持（2026-12-03）
//   用户报告：大型分子生成时自动隐藏的标签，在进行一步操作之后再撤销会重新显现。
//   根因：restoreHistorySnapshot() 用 createCompleteAtom() 重建整棵分子时，
//         _sparseAtomVisuals 已在生成结束时复位为 false（生成期只在 generateFromPDB 内
//         临时置位），createLabel() 因此拦不住 → 撤销一次就把 9058 个 CSS2D 标签与
//         同样数量的光晕球全部重建出来（帧率与内存双重回归，标签也复活了）。
//   修复：restoreHistorySnapshot() 在恢复前按**快照重原子数**（与 generateFromPDB 的
//         struct.atoms.length 同口径）临时置位 _sparseAtomVisuals，finally 里还原。
//         判据必须用重原子数而非总原子数：1HRC 重原子 866 / 补氢后 1742，生成时是会建
//         标签的，按总原子数判稀疏会反过来把已显示的 1742 个标签删掉（反向回归）。
// 运行：cmd /c "node verify_sparse_restore.js > verify_sparse_restore.json 2>&1"
const { chromium } = require('playwright');

const URL = 'http://127.0.0.1:8000/%E7%90%83%E6%A3%8D%E6%A8%A1%E5%9E%8B4.html?noauto=1&v=sparserestore';

const out = { name: 'verify_sparse_restore', started: Date.now(), tests: [], pass: 0, fail: 0, errors: [] };
const t = (name, cond, detail) => {
  out.tests.push({ name, pass: !!cond, detail: detail === undefined ? '' : String(detail).slice(0, 600) });
  if (cond) out.pass++; else out.fail++;
};

// 页面助手：按蛋白名走真实入口生成（generateFromInput 读 #name-input）
const GEN_BY_NAME = `(name) => {
  const el = document.getElementById('name-input');
  el.value = name;
  return window.__generateFromInput();
}`;

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const pageErrors = [];
  const consoleErrors = [];
  page.on('pageerror', e => pageErrors.push(String(e).slice(0, 300)));
  page.on('console', m => {
    if (m.type() !== 'error') return;
    const s = m.text();
    if (/Failed to load resource/.test(s)) return;   // RCSB/PubChem 404 属预期噪声
    consoleErrors.push(s.slice(0, 300));
  });

  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(
    () => window.__generateFromInput && window.__history && window.__diag && window.__atomLabels && window.__setInputPanelOpen,
    null, { timeout: 30000 }
  );
  await page.evaluate(() => window.__setInputPanelOpen(false));

  const vis = () => page.evaluate(() => {
    const v = window.__diag.visualStats();
    return {
      atoms: v.atoms, labels: v.labels, glows: v.glows, sparse: v.sparse,
      domLabels: document.querySelectorAll('[data-role="atom-label"]').length
    };
  });

  // ---------- S1 生成 2HHB（重原子 4556 > 1500 → 稀疏视觉，标签/光晕全部省略） ----------
  const s1 = await page.evaluate(async (fnSrc) => {
    const g = await (new Function('return ' + fnSrc))()('血红蛋白');
    const v = window.__diag.visualStats();
    return {
      ok: g === true, atoms: v.atoms, labels: v.labels, glows: v.glows, sparse: v.sparse,
      domLabels: document.querySelectorAll('[data-role="atom-label"]').length,
      undoDepth: window.__history.depth().undo
    };
  }, GEN_BY_NAME);
  t('S1 生成血红蛋白 2HHB：9058 原子且零标签 / 零光晕',
    s1.ok === true && s1.atoms === 9058 && s1.labels === 0 && s1.glows === 0 && s1.sparse === true && s1.domLabels === 0 && s1.undoDepth >= 1,
    JSON.stringify(s1));

  // ---------- S2 一步真实操作：换成小分子甲烷（同样提交历史） ----------
  const s2 = await page.evaluate(async () => {
    window.__diag.generateSpec('methane');
    const v = window.__diag.visualStats();
    return { atoms: v.atoms, labels: v.labels, sparse: v.sparse, undoDepth: window.__history.depth().undo };
  });
  t('S2 小分子步骤正常建标签', s2.atoms === 5 && s2.labels === 5 && s2.sparse === false, JSON.stringify(s2));

  // ---------- S3 撤销回大分子：标签/光晕不得复活（本次修复点） ----------
  const s3 = await page.evaluate(() => {
    const ok = window.__history.undo();
    const v = window.__diag.visualStats();
    const lab = window.__atomLabels.state();
    return {
      ok, atoms: v.atoms, labels: v.labels, glows: v.glows, sparse: v.sparse,
      stateLabels: lab.labels, stateSparse: lab.sparse,
      domLabels: document.querySelectorAll('[data-role="atom-label"]').length
    };
  });
  t('S3 撤销回大分子后仍零标签 / 零光晕',
    s3.ok === true && s3.atoms === 9058 && s3.labels === 0 && s3.glows === 0 && s3.domLabels === 0,
    JSON.stringify(s3));

  // ---------- S4 恢复（redo）回小分子：标签回来 ----------
  const s4 = await page.evaluate(() => {
    const ok = window.__history.redo();
    const v = window.__diag.visualStats();
    return { ok, atoms: v.atoms, labels: v.labels };
  });
  t('S4 恢复回小分子：标签正常重建', s4.ok === true && s4.atoms === 5 && s4.labels === 5, JSON.stringify(s4));

  // ---------- S5 再次撤销回大分子 ----------
  const s5 = await page.evaluate(() => {
    const ok = window.__history.undo();
    const v = window.__diag.visualStats();
    return { ok, atoms: v.atoms, labels: v.labels, glows: v.glows };
  });
  t('S5 第二次撤销仍零标签 / 零光晕', s5.ok === true && s5.atoms === 9058 && s5.labels === 0 && s5.glows === 0, JSON.stringify(s5));

  // ---------- S6 继续撤销到空画布基线，再恢复大分子 ----------
  const s6 = await page.evaluate(() => {
    const u1 = window.__history.undo();
    const emptyAtoms = window.__diag.visualStats().atoms;
    const r1 = window.__history.redo();
    const v = window.__diag.visualStats();
    return { u1, emptyAtoms, r1, atoms: v.atoms, labels: v.labels, glows: v.glows };
  });
  t('S6 撤销到空画布后再恢复大分子：依旧零标签 / 零光晕',
    s6.u1 === true && s6.emptyAtoms === 0 && s6.r1 === true && s6.atoms === 9058 && s6.labels === 0 && s6.glows === 0,
    JSON.stringify(s6));

  // ---------- S7 1HRC（重原子 866 / 补氢后 1742）：生成时就带标签 ----------
  const s7 = await page.evaluate(async (fnSrc) => {
    document.getElementById('btn-clear-molecule').click();
    const g = await (new Function('return ' + fnSrc))()('细胞色素c');
    const v = window.__diag.visualStats();
    return { ok: g === true, atoms: v.atoms, labels: v.labels, sparse: v.sparse };
  }, GEN_BY_NAME);
  t('S7 1HRC（1742 原子、重原子 866）生成时保留标签',
    s7.ok === true && s7.atoms === 1742 && s7.labels === 1742,
    JSON.stringify(s7));

  // ---------- S8 1HRC 一步操作后撤销：标签不得被误删（修复判据的反向保护） ----------
  const s8 = await page.evaluate(async () => {
    window.__diag.generateSpec('methane');
    const okU = window.__history.undo();
    const v = window.__diag.visualStats();
    return { okU, atoms: v.atoms, labels: v.labels };
  });
  t('S8 撤销回 1HRC 后标签仍为 1742（不因总数 >1500 被一刀切）',
    s8.okU === true && s8.atoms === 1742 && s8.labels === 1742,
    JSON.stringify(s8));

  // ---------- S9 显式开启标签：大分子仍按稀疏规则省略并提示 ----------
  const s9 = await page.evaluate(async (fnSrc) => {
    document.getElementById('btn-clear-molecule').click();
    const g = await (new Function('return ' + fnSrc))()('血红蛋白');
    const r = window.__atomLabels.set(true);
    const v = window.__diag.visualStats();
    const st = window.__atomLabels.state();
    return { ok: g === true, created: r.created, labels: v.labels, stateSparse: st.sparse, atoms: v.atoms };
  }, GEN_BY_NAME);
  t('S9 显式开启标签时大分子仍省略（created=0、稀疏标记保持）',
    s9.ok === true && s9.atoms === 9058 && s9.created === 0 && s9.labels === 0 && s9.stateSparse === true,
    JSON.stringify(s9));
  await page.evaluate(() => window.__atomLabels.set(false));

  // ---------- S10 33 例几何自测无回归 ----------
  await page.evaluate(() => { window.runAllExamplesAndTests(); });
  let last = null;
  try {
    await page.waitForFunction(() => window.lastRunResults && window.lastRunResults.results && window.lastRunResults.results.length === 33, null, { timeout: 240000 });
    last = await page.evaluate(() => {
      const lr = window.lastRunResults;
      return { n: lr.results.length, fails: lr.results.filter(r => !r.pass).map(r => r.example) };
    });
  } catch (e) {
    last = { n: 0, fails: ['等待自测完成超时'] };
  }
  t('S10 33 例几何自测全过', last && last.n === 33 && last.fails.length === 0, JSON.stringify(last));

  t('S11 零 pageerror', pageErrors.length === 0, JSON.stringify(pageErrors));
  t('S12 零 console error', consoleErrors.length === 0, JSON.stringify(consoleErrors));

  out.ended = Date.now();
  console.log(JSON.stringify(out, null, 2));
  await browser.close();
})().catch(e => {
  out.errors.push(String(e && e.stack ? e.stack : e).slice(0, 800));
  console.log(JSON.stringify(out, null, 2));
  process.exit(1);
});