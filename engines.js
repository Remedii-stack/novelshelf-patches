/* NovelShelf site engines.
 *
 * Most web-novel sites run on a handful of themes. This file knows how to recognise those themes and how to read them, so
 * the app can turn a plain web address into a working source by itself. It is delivered like a plugin fix: bundled with
 * the app and refreshed from the plugin fixes channel, and a higher ENGINES_VERSION replaces older copies on the phone.
 *
 * It runs in the plugin runtime (CommonJS, with the plugin libraries). Exports:
 *   version                      this file's version
 *   detect(html, url)            -> [engine ids to try, best first]
 *   describe(html, url)          -> { name, lang, icon }
 *   tune(cfg, html)              -> cfg.opt filled in from the site's home page (list addresses, search form, ...)
 *   make(cfg)                    -> an LNReader-compatible plugin; cfg = { id, name, site, lang, engine, opt, rev }
 * A generated source is this whole file plus `module.exports = exports.make(cfg)`, so it keeps working on its own.
 *
 * The markup knowledge for the known themes comes from the LNReader plugin templates (MIT, (c) 2021 Rajarshee Chatterjee).
 */
const ENGINES_VERSION = '1.0.0';
const { load } = require('cheerio');
const { fetchApi } = require('@libs/fetch');
const { NovelStatus } = require('@libs/novelStatus');

/* ---------- helpers ---------- */
const clean = (s) => String(s == null ? '' : s).replace(/[\u200b\ufeff]/g, '').replace(/\s+/g, ' ').trim();
const abs = (u, base) => { try { const x = new URL(u, base); return /^https?:$/.test(x.protocol) ? x.href : null; } catch (e) { return null; } };
const bare = (h) => h.replace(/^(www|m)\./, '');
const sameSite = (a, b) => { try { return bare(new URL(a).host) === bare(new URL(b).host); } catch (e) { return false; } };
// Links inside the site are stored as a path, so a source keeps working when the site moves to a new address.
const toPath = (u, base) => { const x = abs(u, base); if (!x) return null; const p = new URL(x); return sameSite(x, base) ? p.pathname + p.search : x; };
const uniq = (list, key) => { const seen = new Set(); return list.filter((x) => { const k = key(x); return k && !seen.has(k) && seen.add(k); }); };
const CHALLENGE = /^(just a moment|attention required|bot verification|you are being redirected|un instant|redirecting|one moment)/i;
const NUM = /(?:chapter|chap|ch|episode|ep|глава|cap[ií]tulo|chapitre|b[oö]l[uü]m|bab|ch[uư][oơ]ng|الفصل|ตอนที่|第)\s*[.:#-]?\s*(\d+(?:[.,]\d+)?)/i;
const chapterNo = (name, path) => { const m = NUM.exec(name || '') || /(?:chapter|chap|ch|episode|ep)[-_/ ]?(\d+(?:[-.]\d+)?)/i.exec(path || '') || /(\d+(?:\.\d+)?)/.exec(name || ''); return m ? parseFloat(m[1].replace(/[,-]/, '.')) : null; };

async function get(url, init, soft) {
  const res = await fetchApi(url, init);
  if (!res.ok && !soft) throw new Error('Could not reach the site (' + res.status + ')');
  const html = await res.text();
  const $ = load(html);
  if (CHALLENGE.test(clean($('title').first().text()))) throw new Error('The site is asking for a human check. Open it in the browser once, then try again.');
  $.html_ = html; $.url_ = res.url || url;
  return $;
}
const cover = ($, el, base) => {
  const img = el.is('img') ? el : el.find('img').first();
  const tries = ['data-lazy-src', 'data-src', 'data-cfsrc', 'data-original', 'data-srcset', 'data-lazy-srcset', 'srcset', 'src'].map((a) => (img.attr(a) || '').trim().split(/\s+/)[0]);
  const u = tries.find((x) => x && !/^data:|dflazy|placeholder|blank\.|loading\./i.test(x));
  if (u) return abs(u, base);
  const bg = /url\((['"]?)([^'")]+)\1\)/.exec(el.attr('style') || el.find('[style*="url("]').first().attr('style') || '');
  return bg ? abs(bg[2], base) : null;
};
const statusOf = (t) => {
  t = clean(t).toLowerCase();
  if (!t) return NovelStatus.Unknown;
  if (/hiatus|pause|pausa|hiato|on hold|متوقف|duraklat/.test(t)) return NovelStatus.OnHiatus;
  if (/cancel|dropped|abandon/.test(t)) return NovelStatus.Cancelled;
  if (/complet|finished|\bfull\b|tamat|tamamland|завершен|مكتمل|完结|完結|hoàn/.test(t)) return NovelStatus.Completed;
  if (/ongoing|on going|en cours|em andamento|en progreso|en curso|devam|berjalan|продолжается|مستمر|连载|連載|đang/.test(t)) return NovelStatus.Ongoing;
  return NovelStatus.Unknown;
};
const paras = ($, el) => {
  if (!el.length) return '';
  const c = el.first().clone();
  c.find('script,style,noscript,h1,h2,h3,h4,h5,button').remove(); c.find('br').replaceWith('\n'); c.find('p,li').append('\n\n');
  return c.text().replace(/[ \t\u00a0]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();
};
// Oldest chapter first, whichever way round the site lists them.
const oldestFirst = (list) => {
  list = uniq(list, (c) => c.path);
  const nums = list.map((c) => c.chapterNumber).filter((n) => n != null);
  if (nums.length > 1) {
    let up = 0, down = 0;
    for (let i = 1; i < nums.length; i++) { if (nums[i] > nums[i - 1]) up++; else if (nums[i] < nums[i - 1]) down++; }
    if (down > up) list.reverse();
  }
  return list;
};
const chapter = ($, a, base, name, date) => {
  const path = toPath(a.attr('href') || '', base);
  name = clean(name || a.attr('title') || a.text());
  if (!path || !name || path === '/' || /^#/.test(a.attr('href') || '')) return null;
  return { name, path, releaseTime: clean(date) || null, chapterNumber: chapterNo(name, path) };
};
const BODY_JUNK = 'script,style,noscript,iframe,ins,form,button,nav,select,input,.ads,.adsbygoogle,.code-block,.sharedaddy,.jp-relatedposts,#comments,.comments-area,.navigation,.nav-links,.chapter-nav,.nav-previous,.nav-next';
const bodyOf = ($, el, base) => {
  el.find(BODY_JUNK).remove();
  el.find('img').each((_, i) => { const img = $(i), u = cover($, img, base); if (u) img.attr('src', u); ['srcset', 'data-src', 'data-lazy-src', 'data-srcset'].forEach((a) => img.removeAttr(a)); });
  return el.html() || '';
};
const firstFull = ($, selectors) => { for (const s of selectors) { const el = $(s).filter((_, x) => clean($(x).text()).length > 40 || $(x).find('img').length > 0).first(); if (el.length) return el; } return null; };
const page = (tpl, n) => tpl.replace(/\{n-1\}/g, String(n - 1)).replace(/\{n\}/g, String(n));
const withQuery = (path, q) => path + (path.includes('?') ? '&' : '?') + q;

/* ---------- engines ----------
 * match(html): how strongly the page looks like this theme (0 = not at all)
 * tune(S, $):  fills S.opt from the home page (optional)
 * list/novel/chapter/search: S = { site, opt, url(path) }                                                       */
const E = {};

E.madara = {
  label: 'Madara',
  match: (h) => (/\/themes\/madara|wp-manga|madara_/i.test(h) ? 3 : 0) + (/page-item-detail|manga-title-badges|c-tabs-item/.test(h) ? 2 : 0),
  items(S, $) {
    $('.manga-title-badges').remove();
    return $('.page-item-detail, .c-tabs-item__content, .manga__item').map((_, el) => {
      const box = $(el), a = box.find('.post-title a, h3 a, h4 a, h5 a').first();
      return { name: clean(a.text()), path: toPath(a.attr('href') || '', $.url_), cover: cover($, box, $.url_) };
    }).get();
  },
  async popular(S, n, latest) {
    const order = latest ? 'latest' : 'trending';
    if (!S.opt.archive) {
      const r = this.items(S, await get(S.url(`/page/${n}/?s=&post_type=wp-manga&m_orderby=${order}`), null, n > 1));
      if (r.length || n > 1) return r;
    }
    return this.items(S, await get(S.url(`${S.opt.archive || '/novel/'}page/${n}/?m_orderby=${latest ? 'latest' : 'views'}`), null, true));
  },
  async search(S, term, n) { return this.items(S, await get(S.url(`/page/${n}/?s=${encodeURIComponent(term)}&post_type=wp-manga`), null, true)); },
  async novel(S, path) {
    const url = S.url(path), $ = await get(url), info = {};
    $('.manga-title-badges, #manga-title span').remove();
    $('.post-content_item').each((_, el) => { info[clean($(el).find('h5').text()).toLowerCase().replace(/\(.*|:/g, '').trim()] = $(el).find('.summary-content'); });
    const pick = (...keys) => { for (const k of keys) if (info[k]) return info[k]; return null; };
    const ajax = async (u, body) => { try { const r = await fetchApi(u, { method: 'POST', body, referrer: url, headers: { 'X-Requested-With': 'XMLHttpRequest' } }); return r.ok ? await r.text() : ''; } catch (e) { if (e && e.code === 'CLOUDFLARE') throw e; return ''; } };
    let c$ = $;
    if (!$('.wp-manga-chapter').length) {
      const end = url.replace(/[?#].*$/, '').replace(/\/+$/, '') + '/ajax/chapters/';
      let html = await ajax(end);
      if (/wp-manga-chapter/.test(html)) { // long novels come in numbered pages
        const p$ = load(html), last = Math.max(1, ...p$('.pagination a[data-page]').map((_, a) => parseInt(p$(a).attr('data-page'), 10) || 1).get());
        for (let p = 2; p <= Math.min(last, 200); p += 4) html += (await Promise.all([0, 1, 2, 3].filter((k) => p + k <= last).map((k) => ajax(end + '?t=' + (p + k))))).join('');
      } else {
        const id = $('#manga-chapters-holder').attr('data-id') || $('.rating-post-id').attr('value');
        if (id) html = await ajax(S.url('/wp-admin/admin-ajax.php'), new URLSearchParams({ action: 'manga_get_chapters', manga: id }));
      }
      if (html) { c$ = load(html); c$.url_ = url; }
    }
    const chapters = c$('.wp-manga-chapter').map((_, el) => {
      const li = c$(el), a = li.find('a').first();
      if (/premium-block|premium/.test(li.attr('class') || '') && !/free/.test(li.attr('class') || '')) return null; // locked behind payment
      const name = clean(a.clone().children('span,i').remove().end().text());
      return chapter(c$, a, url, name || a.text(), li.find('.chapter-release-date').text());
    }).get().filter(Boolean);
    return {
      name: clean($('.post-title h1, #manga-title h1, .post-title h3').first().text()) || clean($('meta[property="og:title"]').attr('content')),
      cover: cover($, $('.summary_image'), url), author: pick('author') ? clean(pick('author').text()) : clean($('.manga-authors').text()),
      genres: pick('genre') ? pick('genre').find('a').map((_, a) => clean($(a).text())).get().join(', ') : '',
      status: statusOf(pick('status', 'estado', 'durum') ? pick('status', 'estado', 'durum').text() : ''),
      summary: paras($, $('.description-summary .summary__content, .summary__content, .manga-excerpt, .manga-summary')),
      chapters: oldestFirst(chapters),
    };
  },
  async chapter(S, path) { const $ = await get(S.url(path)); const el = firstFull($, ['.reading-content .text-left', '.reading-content .text-right', '.text-left', '.text-content', '.reading-content', '.entry-content']); return el ? bodyOf($, el, $.url_) : ''; },
};

E.themesia = {
  label: 'Light Novel WP',
  match: (h) => (/\/themes\/lightnovel|themesia/i.test(h) ? 3 : 0) + (/eplister|epcontent|class="[^"]*\b(listupd|bsx|utao|maindet)\b/.test(h) ? 2 : 0),
  items(S, $) {
    return $('article, .bsx, .utao, .maindet').map((_, el) => {
      const box = $(el), a = box.is('a') ? box : box.find('a[title]').first().length ? box.find('a[title]').first() : box.find('a').first();
      return { name: clean(a.attr('title')) || clean(box.find('.tt, .ntitle, h2, h3').first().text()), path: toPath(a.attr('href') || '', $.url_), cover: cover($, box, $.url_) };
    }).get();
  },
  tune(S, $) {
    const link = $('a[href]').map((_, a) => toPath($(a).attr('href'), S.site)).get().find((p) => /^\/(series|novels?|novel-list|series-list|manga|ln|light-?novels?)\/?$/i.test(p || ''));
    S.opt.tries = uniq([link, '/series/', '/novel/', '/novels/', '/manga/'].filter(Boolean).map((p) => p.replace(/\/?$/, '/')), (x) => x);
  },
  async popular(S, n, latest) {
    const q = latest ? 'order=update' : 'order=popular';
    const tries = S.opt.list ? [S.opt.list] : S.opt.tries || ['/series/'];
    for (const t of tries) {
      const r = this.items(S, await get(S.url(`${t}?page=${n}&${q}`), null, true));
      if (r.length) { S.opt.list = t; return r; }
    }
    return [];
  },
  async search(S, term, n) { return this.items(S, await get(S.url(`/page/${n}/?s=${encodeURIComponent(term)}`), null, true)); },
  async novel(S, path) {
    const $ = await get(S.url(path)), base = $.url_, info = (re) => { const el = $('.spe span, .serl, .infotable tr, .imptdt').filter((_, x) => re.test(clean($(x).text()))).first(); return clean(el.text()).replace(/^[^:]*:\s*/, '').replace(re, '').trim(); };
    const novelName = clean($('.infox h1, .entry-title, h1').first().text());
    const chapters = $('.eplister li, .eplisterfull li, #chapterlist li').map((_, li) => {
      const el = $(li), a = el.find('a').first(), num = clean(el.find('.epl-num, .chapternum').first().text()), title = clean(el.find('.epl-title').first().text());
      const price = clean(el.find('.epl-price').text()).toLowerCase();
      if (/🔒/.test(num) || el.find('.fa-lock').length || (price && !/free|gratuit|livre|مجاني|gratis/.test(price))) return null;
      const own = novelName && title.toLowerCase().startsWith(novelName.toLowerCase()) ? title.slice(novelName.length).replace(/^[\s–:-]+/, '') : title;
      return chapter($, a, base, !own ? num || title : num && !own.includes(num.replace(/^\D+/, '')) ? `${num} – ${own}` : own, el.find('.epl-date, .chapterdate').first().text());
    }).get().filter(Boolean);
    return {
      name: novelName, cover: cover($, $('.thumb img.ts-post-image, .thumb img, img.ts-post-image, .sertothumb img').first(), base),
      author: info(/^(author|auteur|autor|yazar|الكاتب|penulis)/i), status: statusOf($('.sertostat').text() || info(/^(status|statut|estado|durum|الحالة)/i)),
      genres: $('.genxed a, .sertogenre a, .mgen a').map((_, a) => clean($(a).text())).get().join(', '),
      summary: paras($, $('.synp .entry-content, .sersys, [itemprop="description"], .entry-content')), chapters: oldestFirst(chapters),
    };
  },
  async chapter(S, path) { const $ = await get(S.url(path)); const el = firstFull($, ['.epcontent', '.entry-content', '#readerarea']); return el ? bodyOf($, el, $.url_) : ''; },
};

E.novelfull = {
  label: 'NovelFull',
  match: (h) => (/id="(list-chapter|list-page|chr-content)"|\/ajax\/chapter-archive|ajax-chapter-option|list-truyen|truyen-title/.test(h) ? 3 : 0) + (/col-novel-main|class="[^"]*\b(novel-title|list-novel|index-novel)\b/.test(h) ? 2 : 0),
  items(S, $) {
    return $('.list-novel .row, .list-truyen .row, .col-novel-main .row, .list-page .row, .index-intro .item').map((_, el) => {
      const box = $(el), a = box.find('.novel-title a, .truyen-title a, h3 a').first();
      return { name: clean(a.attr('title')) || clean(a.text()), path: toPath(a.attr('href') || (box.is('.item') ? box.find('a').attr('href') : '') || '', $.url_), cover: cover($, box, $.url_) };
    }).get().filter((n) => n.name);
  },
  tune(S, $) {
    const links = $('a[href]').map((_, a) => ({ t: clean($(a).text()), p: toPath($(a).attr('href'), S.site) })).get().filter((x) => x.p && x.p !== '/' && x.p.startsWith('/') && !/genre|author|chapter/i.test(x.p));
    const find = (...res) => { for (const re of res) { const m = links.find((x) => re.test(x.t) || re.test(x.p)); if (m) return m.p; } return null; };
    S.opt.hot = find(/most[- ]popular/i, /top[- ]view/i, /popular/i, /hot[- ]novel/i) || '/most-popular';
    S.opt.latest = find(/latest[- ]release/i, /latest/i, /update/i) || '/latest-release-novel';
    const f = $('form').filter((_, x) => /search/i.test($(x).attr('action') || '')).first();
    const key = f.find('input[name]').filter((_, x) => !/hidden|submit/i.test($(x).attr('type') || '')).first().attr('name');
    if (f.length && key) S.opt.find = { path: toPath(f.attr('action'), S.site), key, post: /post/i.test(f.attr('method') || '') };
  },
  async popular(S, n, latest) { return this.items(S, await get(S.url(withQuery(latest ? S.opt.latest : S.opt.hot, 'page=' + n)), null, n > 1)); },
  async search(S, term, n) {
    const f = S.opt.find || { path: '/search', key: 'keyword' };
    if (f.post) return n > 1 ? [] : this.items(S, await get(S.url(f.path), { method: 'POST', body: new URLSearchParams({ [f.key]: term }) }, true));
    return this.items(S, await get(S.url(withQuery(f.path, `${f.key}=${encodeURIComponent(term)}&page=${n}`)), null, true));
  },
  async novel(S, path) {
    const url = S.url(path), $ = await get(url), info = {};
    $('.info-meta li, .info > div, .info-meta > div').each((_, el) => { const k = clean($(el).find('h3').first().text()).toLowerCase().replace(/[:\s]+$/, ''); if (k) { const c = $(el).clone(); c.find('h3').remove(); info[k] = c; } });
    const links = (doc, base) => doc('#list-chapter .row li a, .list-chapter li a, ul.list-chapter a').map((_, a) => chapter(doc, doc(a), base, doc(a).attr('title') || doc(a).text())).get().filter(Boolean);
    const id = $('#rating').attr('data-novel-id') || $('[data-novel-id]').first().attr('data-novel-id') || (/novelId\s*[=:]\s*['"]?([\w-]+)/.exec($.html_) || [])[1];
    let chapters = [];
    const ajax = S.opt.ajax ? [S.opt.ajax] : ['/ajax/chapter-archive', '/ajax-chapter-option', '/ajax/chapter-option'];
    if (id) for (const u of ajax) {
      try {
        const c$ = await get(S.url(`${u}?novelId=${encodeURIComponent(id)}`), { headers: { 'X-Requested-With': 'XMLHttpRequest' } });
        chapters = c$('li a').map((_, a) => chapter(c$, c$(a), url, c$(a).attr('title') || c$(a).text())).get().filter(Boolean);
        if (!chapters.length) chapters = c$('option[value]').map((_, o) => { const p = toPath(c$(o).attr('value'), url), name = clean(c$(o).text()); return p && name ? { name, path: p, releaseTime: null, chapterNumber: chapterNo(name, p) } : null; }).get().filter(Boolean);
        if (chapters.length) { S.opt.ajax = u; break; }
      } catch (e) { if (e && e.code === 'CLOUDFLARE') throw e; }
    }
    if (!chapters.length) { // no list service: read the list off the novel's own pages
      chapters = links($, url);
      const last = Math.max(1, ...$('.pagination a, .last a').map((_, a) => parseInt($(a).attr('data-page') || (/[?&]page=(\d+)/.exec($(a).attr('href') || '') || [])[1], 10) || 1).get());
      for (let p = 2; p <= Math.min(last, 200); p += 4) {
        const more = await Promise.all([0, 1, 2, 3].filter((k) => p + k <= last).map(async (k) => links(await get(withQuery(url, 'page=' + (p + k)), null, true), url)));
        chapters = chapters.concat(...more);
      }
    }
    const val = (re) => { const k = Object.keys(info).find((x) => re.test(x)); return k ? info[k] : null; };
    return {
      name: clean($('.col-novel-main h3.title, .books h3.title, .book + .title, h3.title, h1').first().text()) || clean($('meta[property="og:novel:novel_name"], meta[property="og:title"]').first().attr('content')),
      cover: cover($, $('.book, .books').first(), url), author: val(/author/) ? clean(val(/author/).text()) : '',
      genres: val(/genre/) ? val(/genre/).find('a').map((_, a) => clean($(a).text())).get().join(', ') : '', status: statusOf(val(/status/) ? val(/status/).text() : ''),
      summary: paras($, $('.desc-text, #tab-description, .desc')), chapters: oldestFirst(chapters),
    };
  },
  async chapter(S, path) { const $ = await get(S.url(path)); const el = firstFull($, ['#chr-content', '#chapter-content', '.chapter-c', '.chapter-content', '.txt']); return el ? bodyOf($, el, $.url_) : ''; },
};

E.readwn = {
  label: 'ReadWN',
  match: (h) => (/\/e\/extend\/|\/list\/all\/all-/.test(h) ? 3 : 0) + (/class="novel-item"/.test(h) ? 2 : 0),
  items(S, $) { return $('li.novel-item').map((_, el) => { const b = $(el); return { name: clean(b.find('h4').first().text()) || clean(b.find('a').attr('title')), path: toPath(b.find('a').attr('href') || '', $.url_), cover: cover($, b, $.url_) }; }).get(); },
  async popular(S, n, latest) { return this.items(S, await get(S.url(`/list/all/all-${latest ? 'lastdotime' : 'onclick'}-${n - 1}.html`), null, n > 1)); },
  async search(S, term, n) { return n > 1 ? [] : this.items(S, await get(S.url('/e/search/index.php'), { method: 'POST', headers: { Referer: S.url('/search.html') }, body: new URLSearchParams({ show: 'title', tempid: '1', tbname: 'news', keyboard: term }) }, true)); },
  async novel(S, path) {
    const $ = await get(S.url(path)), base = $.url_;
    const chapters = $('.chapter-list li a').map((_, a) => chapter($, $(a), base, $(a).find('.chapter-title').text() || $(a).text(), $(a).find('.chapter-update').text())).get().filter(Boolean);
    const total = parseInt(clean($('.header-stats span strong').first().text()), 10) || 0;
    // the page only lists the first hundred; the rest follow a fixed address pattern
    if (total > chapters.length && chapters.length && /_\d+\.html/.test(chapters[chapters.length - 1].path)) {
      for (let i = parseInt(/_(\d+)\.html/.exec(chapters[chapters.length - 1].path)[1], 10) + 1; i <= total; i++) chapters.push({ name: 'Chapter ' + i, path: path.replace('.html', `_${i}.html`), releaseTime: null, chapterNumber: i });
    }
    return {
      name: clean($('h1.novel-title, h1').first().text()), cover: cover($, $('figure.cover'), base), author: clean($('[itemprop=author]').first().text()),
      genres: $('.categories li').map((_, li) => clean($(li).text())).get().join(', '), status: statusOf($('.header-stats span').filter((_, s) => /status/i.test($(s).text())).text()),
      summary: paras($, $('.summary .content, .summary')).replace(/^summary\s*/i, ''), chapters: oldestFirst(chapters),
    };
  },
  async chapter(S, path) { const $ = await get(S.url(path)); const el = firstFull($, ['.chapter-content', '#chapter-container']); return el ? bodyOf($, el, $.url_) : ''; },
};

E.fictioneer = {
  label: 'Fictioneer',
  match: (h) => (/\/themes\/fictioneer|fictioneer-|fcn_story/i.test(h) ? 4 : 0),
  items(S, $) { return $('.card').map((_, el) => { const b = $(el), a = b.find('h3 a, .card__title a').first(), c = b.find('a.cell-img, .card__image').first(); return { name: clean(a.text()), path: toPath(a.attr('href') || '', $.url_), cover: cover($, b, $.url_) || abs(c.attr('href') || '', $.url_) }; }).get().filter((n) => n.name && !/\/chapter\//.test(n.path || '')); },
  async popular(S, n, latest) { return this.items(S, await get(S.url(`/${n > 1 ? `page/${n}/` : ''}?s=&post_type=fcn_story&orderby=${latest ? 'modified' : 'comment_count'}&order=desc`), null, n > 1)); },
  async search(S, term, n) { return this.items(S, await get(S.url(`/${n > 1 ? `page/${n}/` : ''}?s=${encodeURIComponent(term)}&post_type=fcn_story`), null, true)); },
  async novel(S, path) {
    const $ = await get(S.url(path)), base = $.url_, st = $('.story__status').first();
    const chapters = $('li.chapter-group__list-item').map((_, li) => {
      const el = $(li); if (/_password/.test(el.attr('class') || '') || /fa-lock/.test(el.find('i').first().attr('class') || '')) return null;
      return chapter($, el.find('a').first(), base, el.find('a').first().text(), el.find('time').first().text());
    }).get().filter(Boolean);
    return {
      name: clean($('.story__identity-title, .story__title, h1').first().text()), cover: abs($('.story__thumbnail a').attr('href') || '', base) || cover($, $('.story__thumbnail'), base),
      author: clean($('.story__author, .story__identity-meta').first().text()).split('|')[0].replace(/^(author:|by)\s*/i, '').trim(), genres: $('.tag-group a').map((_, a) => clean($(a).text())).get().join(', '),
      status: statusOf(st.text()), summary: paras($, $('.story__summary')), chapters: oldestFirst(chapters),
    };
  },
  async chapter(S, path) { const $ = await get(S.url(path)); $('.chapter__actions,.chapter__support,.chapter__footer,.chapter-index,.fictioneer-comments,.comment-section').remove(); const el = firstFull($, ['#chapter-content', '.chapter__content']); return el ? bodyOf($, el, $.url_) : ''; },
};

/* The general reader: no known theme, so it works from the shape of the pages (groups of similar links with covers, runs of
 * "Chapter N" links, the block that holds most of the text). */
const NOT_NOVEL = /\/(genres?|tags?|category|categories|authors?|user|login|register|sign|account|page|search|about|contact|privacy|terms|dmca|policy|feed|wp-|cdn-cgi|forum|blog|news|rank|sort|list|latest|popular|completed?|random|chapters?)(\/|$|\?|-?\d)|chapter[-_/]?\d|\.(jpg|png|webp|gif|xml|zip)$|^\/?$/i;
const shape = (p) => { const s = p.split('?')[0].split('/').filter(Boolean); return s.length + ':' + s.slice(0, -1).map((x) => (/\d/.test(x) ? '#' : x)).join('/') + (/\.html?$/.test(p) ? '.html' : ''); };
E.auto = {
  label: 'General',
  match: () => 1,
  items(S, $) {
    const groups = new Map();
    $('a[href]').each((_, el) => {
      const a = $(el), path = toPath(a.attr('href'), $.url_);
      if (!path || !path.startsWith('/') || NOT_NOVEL.test(path)) return;
      const k = shape(path), g = groups.get(k) || groups.set(k, new Map()).get(k), it = g.get(path) || { path, name: '', cover: null };
      // the cover and the title are often two separate links to the same novel
      let box = a; for (let i = 0; i < 3 && !box.find('img').length && box.parent().length && box.parent().find('a[href]').length <= 4; i++) box = box.parent();
      if (!it.cover) it.cover = cover($, a.find('img').length ? a : box, $.url_);
      const name = clean(a.attr('title')) || clean(a.find('h1,h2,h3,h4,h5,.title,.name').first().text()) || (a.find('img').length ? clean(a.find('img').attr('alt')) : clean(a.text()));
      if (name && name.length < 160 && !/^(read|more|details?|view|continue|start|new|hot|chapter|vol)\b/i.test(name) && name.length > it.name.length) it.name = name;
      g.set(path, it);
    });
    let best = [];
    for (const [k, g] of groups) {
      const list = [...g.values()].filter((x) => x.name && x.cover), named = /novel|book|series|story|fiction|read/i.test(k) ? 1.6 : 1;
      if (list.length >= 4 && list.length * named > best.length * (best.w || 1)) { best = list; best.w = named; }
    }
    return best.slice();
  },
  tune(S, $) {
    const links = uniq($('a[href]').map((_, a) => ({ t: clean($(a).text()), p: toPath($(a).attr('href'), S.site) })).get().filter((x) => x.p && x.p.startsWith('/') && x.p !== '/' && x.p.length < 60), (x) => x.p);
    const pick = (re) => links.filter((x) => re.test(x.t) || re.test(x.p)).map((x) => x.p);
    S.opt.tries = uniq([...pick(/popular|most[- ]read|top|ranking|trending/i), ...pick(/novels?$|series$|browse|library|directory|catalog|projects|all[- ]|\/(list|novels?|books?|series|stories)\/?$/i), '/'], (x) => x).slice(0, 6);
    S.opt.recent = pick(/latest|updates?|recent/i)[0] || null;
    const f = $('form').filter((_, x) => $(x).find('input[type=search],input[type=text],input:not([type])').length && !/login|register|comment|subscribe/i.test(($(x).attr('action') || '') + ($(x).attr('id') || ''))).first();
    const key = f.find('input[name]').filter((_, x) => /^(search|text|)$/i.test($(x).attr('type') || '')).first().attr('name');
    if (f.length && key) S.opt.find = { path: toPath(f.attr('action') || '/', S.site) || '/', key, post: /post/i.test(f.attr('method') || '') };
  },
  // "page 2" of a list: the address of its own pagination link, with the number swapped out
  pager($, path) {
    const hit = $('a[href]').map((_, a) => toPath($(a).attr('href'), $.url_)).get().find((p) => p && p !== path && /([?&](page|p|paged|pg)=2\b|\/page\/2\b|[-_/]2(\.html?)?\/?$)/.test(p) && p.split(/[/?]/)[1] === path.split(/[/?]/)[1]);
    return hit ? hit.replace(/([?&](?:page|p|paged|pg)=)2\b|(\/page\/)2\b|([-_/])2((?:\.html?)?\/?)$/, (m, a, b, c, d) => (a ? a + '{n}' : b ? b + '{n}' : c + '{n}' + (d || ''))) : null;
  },
  async popular(S, n, latest) {
    if (latest && S.opt.recent) {
      const r = n === 1 ? this.items(S, await get(S.url(S.opt.recent), null, true)) : [];
      if (r.length) return r;
    }
    if (n > 1) return S.opt.next ? this.items(S, await get(S.url(page(S.opt.next, n)), null, true)) : [];
    let best = [];
    for (const t of S.opt.list ? [S.opt.list] : S.opt.tries || ['/']) {
      const $ = await get(S.url(t), null, true), r = this.items(S, $);
      if (r.length > best.length) { best = r; best.at = t; best.next = this.pager($, t); }
      if (best.length >= 12) break;
    }
    if (best.length) { S.opt.list = best.at; S.opt.next = best.next || null; }
    return best.slice();
  },
  async search(S, term, n) {
    const want = clean(term).toLowerCase(), f = S.opt.find;
    if (f && !f.dead) {
      const r = f.post ? (n > 1 ? [] : this.items(S, await get(S.url(f.path), { method: 'POST', body: new URLSearchParams({ [f.key]: term }) }, true)))
        : this.items(S, await get(S.url(withQuery(f.path, `${f.key}=${encodeURIComponent(term)}${n > 1 ? '&page=' + n : ''}`)), null, true));
      if (r.length || n > 1) return r;
    }
    if (n > 1) return [];
    const out = []; // no usable search: look through the first pages of the list
    for (let p = 1; p <= 5; p++) { const r = await this.popular(S, p, false); if (!r.length) break; out.push(...r.filter((x) => x.name.toLowerCase().includes(want))); }
    return out;
  },
  chapters($, base) {
    const groups = new Map();
    $('a[href]').each((_, el) => {
      const a = $(el), c = chapter($, a, base, a.attr('title') || a.text());
      if (!c || c.chapterNumber == null || !(NUM.test(c.name) || /chapter|chap|\/ch?-?\d|episode/i.test(c.path) || /^\d+[.:\s-]/.test(c.name))) return;
      const k = shape(c.path); (groups.get(k) || groups.set(k, []).get(k)).push(c);
    });
    return [...groups.values()].sort((a, b) => b.length - a.length)[0] || [];
  },
  async novel(S, path) {
    const url = S.url(path), $ = await get(url), meta = (p) => clean($(`meta[property="${p}"], meta[name="${p}"]`).first().attr('content'));
    const siteName = meta('og:site_name'), tidy = (t) => clean(t.replace(siteName && t.length > siteName.length + 4 ? new RegExp('\\s*[|–—:-]\\s*' + siteName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '.*$', 'i') : /$^/, '').replace(/\s*[|–—-]\s*(read|free|novel|light novel|online).*$/i, '').replace(/^read\s+/i, ''));
    let chapters = this.chapters($, url);
    // a separate "all chapters" page beats the handful shown on the novel page
    const more = $('a[href]').filter((_, a) => /all chapters|chapter list|view all|table of contents|show all/i.test(clean($(a).text()))).map((_, a) => abs($(a).attr('href'), url)).get().find((u) => u && sameSite(u, url) && u.split('#')[0] !== url.split('#')[0]);
    if (more) { try { const m$ = await get(more, null, true), list = this.chapters(m$, more); if (list.length > chapters.length) chapters = list; } catch (e) { if (e && e.code === 'CLOUDFLARE') throw e; } }
    const text = clean($('body').text()), label = (re) => { const m = re.exec(text); return m ? clean(m[1]) : ''; };
    return {
      name: clean($('h1').first().text()) || tidy(meta('og:title')), cover: abs(meta('og:image'), url) || cover($, $('main, article, body').first(), url),
      author: clean($('a[href*="/author"], [itemprop=author], .author a').first().text()) || label(/author(?:\(s\))?\s*:\s*([^:|]{2,40}?)(?=\s+(?:status|genre|type|tags|rating|year|chapters)\b|$)/i),
      genres: uniq($('a[href*="/genre"], a[href*="/tag/"], a[href*="/category/"]').map((_, a) => clean($(a).text())).get().filter((x) => x.length > 1 && x.length < 30), (x) => x.toLowerCase()).slice(0, 12).join(', '),
      status: statusOf(label(/status\s*:?\s*(ongoing|completed?|hiatus|dropped)/i)), summary: paras($, $('[itemprop=description], .summary, .description, .synopsis, #summary, #description')) || meta('og:description') || meta('description'),
      chapters: oldestFirst(chapters),
    };
  },
  async chapter(S, path) {
    const $ = await get(S.url(path));
    const known = firstFull($, ['#chapter-content', '#chr-content', '.chapter-content', '.chapter__content', '#chaptercontent', '.reading-content', '.entry-content', '.post-content', '#content .content', '[itemprop=articleBody]']);
    if (known && clean(known.text()).length > 400) return bodyOf($, known, $.url_);
    $('script,style,noscript,nav,header,footer,aside,form').remove();
    let best = null, top = 0;
    $('article, section, div, main, td').each((_, el) => {
      const b = $(el); // text that sits directly in this block or in its own paragraphs, minus link text
      const own = clean(b.contents().filter((_, n) => n.type === 'text').text()).length + clean(b.children('p').text()).length - clean(b.children('p').find('a').text()).length;
      if (own > top) { top = own; best = b; }
    });
    return best && top > 200 ? bodyOf($, best, $.url_) : '';
  },
};

/* ---------- making a source ---------- */
function make(cfg) {
  const engine = E[cfg.engine];
  if (!engine) throw new Error('Unknown site engine "' + cfg.engine + '"');
  const site = cfg.site.replace(/\/?$/, '/');
  const S = { site, opt: JSON.parse(JSON.stringify(cfg.opt || {})), url: (p) => (/^https?:\/\//i.test(p) ? p : new URL(p || '/', site).href) };
  const tidy = (list) => uniq((list || []).filter((n) => n && n.path && n.name && n.path !== '/'), (n) => n.path).map((n) => ({ name: n.name, path: n.path, cover: n.cover || undefined }));
  return {
    id: cfg.id, name: cfg.name, site, version: ENGINES_VERSION + '.' + (cfg.rev || 0), icon: '', engine: cfg.engine, engineLabel: engine.label, opt: S.opt,
    async popularNovels(n, o) { return tidy(await engine.popular(S, n || 1, !!(o && o.showLatestNovels))); },
    async searchNovels(term, n) { return tidy(await engine.search(S, term, n || 1)); },
    async parseNovel(path) { return Object.assign({ path }, await engine.novel(S, path)); },
    async parseChapter(path) { const html = await engine.chapter(S, path); if (!html) throw new Error('No chapter text was found on the page. Open it in the browser to check.'); return html; },
  };
}
exports.version = ENGINES_VERSION;
exports.make = make;
exports.label = (id) => (E[id] ? E[id].label : id);
exports.detect = (html) => {
  const known = Object.keys(E).filter((k) => k !== 'auto').map((k) => [k, E[k].match(html)]).filter((x) => x[1] >= 2).sort((a, b) => b[1] - a[1]).map((x) => x[0]);
  return known.concat('auto');
};
exports.tune = (cfg, html) => {
  const $ = load(html), S = { site: cfg.site, opt: cfg.opt || (cfg.opt = {}) };
  if (E[cfg.engine].tune) E[cfg.engine].tune(S, $);
  return cfg;
};
exports.describe = (html, url) => {
  const $ = load(html), host = bare(new URL(url).hostname), meta = clean($('meta[property="og:site_name"]').attr('content')) || clean($('meta[name="application-name"]').attr('content'));
  const word = host.split('.')[0].replace(/[^a-z0-9]/gi, '').toLowerCase(), squash = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  // the part of the page title that is the site's own name, when there is one
  const part = clean($('title').first().text()).split(/\s*[|–—•:]\s*|\s+-\s+/).find((p) => p && p.length < 40 && squash(p).length > 2 && (word.includes(squash(p)) || squash(p).includes(word)));
  const icon = $('link[rel~="icon"][href], link[rel="apple-touch-icon"][href]').map((_, l) => ({ u: abs($(l).attr('href'), url), s: parseInt($(l).attr('sizes'), 10) || 0 })).get().filter((x) => x.u).sort((a, b) => b.s - a.s)[0];
  return { name: (meta && meta.length < 40 ? meta : null) || part || host, lang: clean($('html').attr('lang')).slice(0, 2).toLowerCase() || null, icon: icon ? icon.u : new URL('/favicon.ico', url).href };
};
