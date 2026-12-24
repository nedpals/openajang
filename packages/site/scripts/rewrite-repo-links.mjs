// Repo documents link to each other by filename; on the site those become pages.
const PAGES = { 'SPEC.md': '/spec/', 'FEEDS.md': '/feeds/', 'CONVERSIONS.md': '/conversions/', 'EXTENSIONS.md': '/extension-profiles/' };
const REPO = 'https://github.com/nedpals/openajang/blob/master/';

function rewrite(url) {
  const [path, hash = ''] = url.split(/(?=#)/);
  if (PAGES[path]) return PAGES[path] + hash;
  if (/^[\w./-]+\.md$/.test(path)) return REPO + path + hash;
  return url;
}

export const rewriteRepoLinks = {
  name: 'rewrite-repo-links',
  link(node, ctx) {
    if (!/^[a-z][a-z0-9+.-]*:|^[#/]/i.test(node.url)) {
      ctx.setField(node, 'url', rewrite(node.url));
    }
  }
};
