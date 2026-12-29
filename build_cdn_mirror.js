// build_cdn_mirror.js — 生成 jsDelivr 可执行的 XHTML 镜像（无账号加速入口）
//
// 背景：GitHub Pages（Fastly）在部分网络下握手就要 16–21 秒、整页 28 秒以上；
// jsDelivr（Cloudflare）下载同一文件只需 ~3 秒，但 jsDelivr 对 .html 返回
// `text/plain` + `nosniff`，浏览器只显示源码不执行；`.xhtml` 则返回
// `application/xhtml+xml` 正常渲染。
//
// 做法：把 球棍模型4.html 原文放进 XHTML 的 CDATA 里，外层只用标准 XHTML 的
// iframe + srcdoc 把原文作为 HTML 文档载入（内层仍是完整 HTML5 文档，不改
// 主文件、不影响 file:// 离线双击打开）。产物是单文件 index.xhtml，提交到
// 独立的 `mirror` 分支（不污染 master / gh-pages），由 jsDelivr 提供 CDN。
//
// 用法：
//   node build_cdn_mirror.js                    # 构建 mirror 分支提交（不推送）
//   node build_cdn_mirror.js --update-readme    # 同时把 README 里的镜像链接固定到新提交
//   node build_cdn_mirror.js --push             # 构建后 git push origin mirror
//   node build_cdn_mirror.js --write <file>     # 顺带把生成的 index.xhtml 写到本地（测试/排查用）
//
// 铁律：所有 plumbing git 调用必须透传带 GIT_INDEX_FILE 的 env；只更新 mirror
// 分支（工作区与 master/gh-pages 索引完全不动）。
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = __dirname;
const SOURCE = path.join(ROOT, '球棍模型4.html');
const README = path.join(ROOT, 'README.md');
const MIRROR_BRANCH = 'mirror';
const MIRROR_FILE = 'index.xhtml';
const JSDELIVR_HOSTS = ['gcore.jsdelivr.net', 'testingcf.jsdelivr.net'];
const REPO_SLUG = 'han-yi794/molecule-model-threejs';

function extractFavicon(html) {
    const m = html.match(/<link\s+rel="icon"[^>]*href="(data:image\/svg\+xml;base64,[^"]+)"/);
    return m ? m[1] : '';
}

function buildMirrorXhtml(html) {
    if (!/<!DOCTYPE html>/i.test(html)) throw new Error('源文件缺少 <!DOCTYPE html>');
    // XML 不允许的控制字符（保留 \t \n \r）
    const bad = html.match(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/);
    if (bad) throw new Error('源文件含 XML 非法控制字符: U+' + bad[0].charCodeAt(0).toString(16));
    // CDATA 不能包含 ]]>；用 ]]]]><![CDATA[> 拆分（与原文拼接后逐字节一致）
    const cdata = html.split(']]>').join(']]]]><![CDATA[>');
    const favicon = extractFavicon(html);
    return `<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" lang="zh-CN">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1.0"/>
<title>球棍模型</title>${favicon ? `\n<link rel="icon" type="image/svg+xml" href="${favicon}"/>` : ''}
<style type="text/css">
html,body{margin:0;padding:0;height:100%;overflow:hidden;background:#080a0d;}
iframe{display:block;width:100vw;height:100vh;border:0;}
</style>
</head>
<body>
<iframe id="app-frame" title="球棍模型"></iframe>
<script type="text/plain" id="app-source"><![CDATA[${cdata}]]></script>
<script type="text/javascript">
//<![CDATA[
(function () {
    var frame = document.getElementById('app-frame');
    var source = document.getElementById('app-source');
    frame.srcdoc = source.textContent;
})();
//]]>
</script>
</body>
</html>
`;
}

function git(args, opts) {
    const o = opts || {};
    return execFileSync('git', args, {
        cwd: ROOT,
        env: o.env || process.env,
        input: o.input,
        encoding: 'utf8',
        maxBuffer: 64 * 1024 * 1024,
        stdio: ['pipe', 'pipe', 'pipe']
    }).trim();
}

function buildMirrorCommit(html, xhtml) {
    const blob = git(['hash-object', '-w', '--stdin'], { input: xhtml });
    const tmpIndex = path.join(os.tmpdir(), `opencode-mirror-index-${process.pid}-${Date.now()}`);
    const env = { ...process.env, GIT_INDEX_FILE: tmpIndex };
    try {
        git(['read-tree', '--empty'], { env });
        git(['update-index', '--add', '--cacheinfo', `100644,${blob},${MIRROR_FILE}`], { env });
        const tree = git(['write-tree'], { env });
        let parent = '';
        for (const ref of [`refs/heads/${MIRROR_BRANCH}`, `refs/remotes/origin/${MIRROR_BRANCH}`]) {
            try { parent = git(['rev-parse', '--verify', `${ref}^{commit}`]); break; } catch (e) { parent = ''; }
        }
        if (parent) {
            const parentTree = git(['rev-parse', `${parent}^{tree}`]);
            if (parentTree === tree) return { commit: parent, blob, tree, unchanged: true };
        }
        const sourceBlob = git(['hash-object', path.join(ROOT, '球棍模型4.html')]);
        const msg = `chore: 构建 jsDelivr 镜像（源文件 blob ${sourceBlob.slice(0, 12)}）`;
        const args = ['commit-tree', tree, '-m', msg];
        if (parent) args.push('-p', parent);
        const commit = git(args);
        git(['update-ref', `refs/heads/${MIRROR_BRANCH}`, commit], { env });
        return { commit, blob, tree, unchanged: false };
    } finally {
        try { fs.rmSync(tmpIndex, { force: true }); } catch (e) {}
    }
}

function updateReadmeMirrorLinks(commit) {
    let readme = fs.readFileSync(README, 'utf8');
    let changed = 0;
    for (const host of JSDELIVR_HOSTS) {
        const re = new RegExp(`https://${host.replace(/\./g, '\\.')}/gh/${REPO_SLUG}@[0-9a-f]{40}/index\\.xhtml`, 'g');
        const next = readme.replace(re, `https://${host}/gh/${REPO_SLUG}@${commit}/index.xhtml`);
        if (next !== readme) { changed += (readme.match(re) || []).length; readme = next; }
    }
    if (changed) fs.writeFileSync(README, readme, 'utf8');
    return changed;
}

function main() {
    const args = process.argv.slice(2);
    const html = fs.readFileSync(SOURCE, 'utf8');
    const xhtml = buildMirrorXhtml(html);
    const writeIdx = args.indexOf('--write');
    if (writeIdx >= 0 && args[writeIdx + 1]) {
        const out = path.resolve(args[writeIdx + 1]);
        fs.mkdirSync(path.dirname(out), { recursive: true });
        fs.writeFileSync(out, xhtml, 'utf8');
    }
    const res = buildMirrorCommit(html, xhtml);
    console.log(`[mirror] commit ${res.commit}${res.unchanged ? ' (unchanged)' : ''} blob=${res.blob} size=${Buffer.byteLength(xhtml)}B`);
    for (const host of JSDELIVR_HOSTS) {
        console.log(`[mirror] https://${host}/gh/${REPO_SLUG}@${res.commit}/${MIRROR_FILE}`);
    }
    console.log(`[mirror] 分支地址（自动跟随最新构建，但浏览器缓存约 7 天）: https://${JSDELIVR_HOSTS[0]}/gh/${REPO_SLUG}@${MIRROR_BRANCH}/${MIRROR_FILE}`);
    if (args.includes('--update-readme')) {
        const n = updateReadmeMirrorLinks(res.commit);
        console.log(`[mirror] README 镜像链接更新 ${n} 处 → ${res.commit}`);
    }
    if (args.includes('--push')) {
        git(['push', 'origin', `refs/heads/${MIRROR_BRANCH}:refs/heads/${MIRROR_BRANCH}`]);
        console.log(`[mirror] 已推送 origin/${MIRROR_BRANCH}`);
    }
}

module.exports = { buildMirrorXhtml, MIRROR_BRANCH, MIRROR_FILE, JSDELIVR_HOSTS, REPO_SLUG };

if (require.main === module) {
    try { main(); } catch (e) { console.error('[mirror] 失败:', e && e.stderr ? String(e.stderr).trim() || e.message : e); process.exit(1); }
}
