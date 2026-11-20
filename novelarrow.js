// Novel Arrow, rewritten for the site's new design (it is now "NovelPing" at novelping.com).
const cheerio = require('cheerio');
const { fetchApi } = require('@libs/fetch');
const { NovelStatus } = require('@libs/novelStatus');

const SORTS = [
  ['Last updated', 'sort/updates'], ['Recently added', 'sort/updates?sort=NEW'], ['Top (most viewed)', 'sort/updates?sort=ALL_TIME'],
  ['Popular this week', 'sort/updates?sort=POPULAR'], ['Top rated', 'sort/updates?sort=RATING'], ['Most chapters', 'sort/updates?sort=CHAPTERS'],
];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class NovelArrow {
  constructor() {
    this.id = 'novelarrow';
    this.name = 'Novel Arrow';
    this.icon = 'src/en/novelarrow/icon.png';
    this.site = 'https://novelping.com/';
    this.version = '1.1.0';
    this.filters = { sort: { type: 'Picker', label: 'Sort by', value: SORTS[0][1], options: SORTS.map(([label, value]) => ({ label, value })) } };
  }

  abs(href) { try { return new URL(href, this.site).href; } catch { return null; } }
  rel(href) { try { const u = new URL(href, this.site); return u.pathname + u.search; } catch { return href; } }

  async get(url, init) {
    const res = await fetchApi(url, init);
    if (!res.ok) throw new Error(`Could not reach site (${res.status}), try opening it in the web view.`);
    return res.text();
  }

  parseList(html) {
    const $ = cheerio.load(html);
    const out = [], seen = new Set();
    $('h3.novel-title a, .novel-title a').each((_, a) => {
      const href = $(a).attr('href');
      const name = ($(a).attr('title') || $(a).text()).trim();
      if (!href || !name || !/\/book\//.test(href)) return;
      const path = this.rel(href);
      if (seen.has(path)) return;
      seen.add(path);
      const row = $(a).closest('.row');
      const img = row.find('img').first();
      const cover = img.attr('data-src') || img.attr('src');
      out.push({ name, path, cover: cover ? this.abs(cover) : undefined });
    });
    return out;
  }

  async popularNovels(page, { showLatestNovels, filters } = {}) {
    const base = showLatestNovels ? SORTS[0][1] : filters?.sort?.value || SORTS[0][1];
    const url = this.site + base + (base.includes('?') ? '&' : '?') + 'page=' + page;
    return this.parseList(await this.get(url));
  }

  async searchNovels(term, page) {
    const q = encodeURIComponent(term);
    const tries = [
      () => this.get(`${this.site}search?keyword=${q}&page=${page}`),
      () => this.get(`${this.site}search?searchkey=${q}&page=${page}`),
      () => this.get(`${this.site}search`, { method: 'POST', body: new URLSearchParams({ searchkey: term }).toString(), headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }),
    ];
    let lastErr;
    for (const t of tries) {
      try { const r = this.parseList(await t()); if (r.length) return r; } catch (e) { lastErr = e; }
    }
    if (lastErr) throw lastErr;
    return [];
  }

  chapterLinks($, novelPath) {
    const base = novelPath.split('?')[0].replace(/\/$/, '');
    const out = [], seen = new Set();
    $('a[href]').each((_, a) => {
      const path = this.rel($(a).attr('href'));
      if (!path.startsWith(base + '/') || path.length <= base.length + 1 || seen.has(path)) return;
      seen.add(path);
      const name = ($(a).attr('title') || $(a).text()).replace(/\s+/g, ' ').trim();
      if (name) out.push({ name, path, releaseTime: null });
    });
    return out;
  }

  async parseNovel(novelPath) {
    const html = await this.get(this.abs(novelPath));
    const $ = cheerio.load(html);
    const meta = (n) => $(`meta[property="${n}"], meta[name="${n}"]`).attr('content');
    const info = {};
    $('li, .info div, .info p').each((_, el) => {
      const t = $(el).text().replace(/\s+/g, ' ').trim();
      const m = /^(Author|Genres?|Status|Alternative names?)\s*:?\s*(.+)$/i.exec(t);
      if (m && !info[m[1].toLowerCase()]) info[m[1].toLowerCase()] = m[2].trim();
    });
    const status = (meta('og:novel:status') || info.status || '').toLowerCase();
    const summary = $('.desc-text, .inner, #summary, .summary').first().text().trim() || meta('og:description') || '';
    const novel = {
      path: novelPath,
      name: meta('og:novel:novel_name') || $('h1.title, .title h1, h1').first().text().trim() || meta('og:title') || 'Untitled',
      cover: this.abs(meta('og:image') || $('.books img, .m-imgtxt img, img.cover').first().attr('src') || ''),
      author: meta('og:novel:author') || info.author,
      genres: meta('og:novel:genre') || info.genre || info.genres,
      status: /complet/.test(status) ? NovelStatus.Completed : /ongoing/.test(status) ? NovelStatus.Ongoing : /hiatus/.test(status) ? NovelStatus.OnHiatus : NovelStatus.Unknown,
      summary,
      chapters: this.chapterLinks($, novelPath),
    };
    // longer chapter lists may be paged through ?ajax=chapters (JSON with an html fragment)
    try {
      const first = await this.ajaxChapters(novelPath, 1);
      if (first && first.chapters.length) {
        novel.chapters = first.chapters;
        if (first.totalPages > 1) novel.totalPages = first.totalPages;
      }
    } catch { /* the page's own links are used */ }
    return novel;
  }

  async ajaxChapters(novelPath, page) {
    const url = `${this.abs(novelPath)}${novelPath.includes('?') ? '&' : '?'}ajax=chapters&page=${page}&pageSize=40`;
    for (let attempt = 0; attempt < 3; attempt++) {
      const res = await fetchApi(url);
      if (res.status === 429) { await sleep(1500 * (attempt + 1)); continue; }
      if (!res.ok) return null;
      let json;
      try { json = JSON.parse(await res.text()); } catch { return null; }
      if (typeof json?.html !== 'string') return null;
      const $ = cheerio.load(json.html);
      return { totalPages: Number(json.totalPage) || 1, chapters: this.chapterLinks($, novelPath.split('?')[0]) };
    }
    return null;
  }

  async parsePage(novelPath, page) {
    const r = await this.ajaxChapters(novelPath, Number(page));
    if (!r) throw new Error('Could not load chapter list page ' + page);
    return { chapters: r.chapters };
  }

  async parseChapter(chapterPath) {
    const $ = cheerio.load(await this.get(this.abs(chapterPath)));
    $('script, style, iframe, noscript, sub, .ads, .ad, [class*="advert"], .unlock-buttons, .chapter-nav, .nav-buttons').remove();
    const sels = ['#chr-content', '#chapter-content', '.chapter-content', '#chapter-container', '.chr-c', '#article', '.txt', 'article', '.reading-content', '#content'];
    for (const s of sels) {
      const el = $(s).first();
      if (el.find('p').length >= 2 || el.text().trim().length > 400) return el.html();
    }
    // last resort: the element holding the most paragraphs
    let best = null, bestN = 0;
    $('div, section, main').each((_, el) => { const n = $(el).children('p').length; if (n > bestN) { best = el; bestN = n; } });
    return best ? $(best).html() : 'Chapter text not found.';
  }
}
exports.default = new NovelArrow();
