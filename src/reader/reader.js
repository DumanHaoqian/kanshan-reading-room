(() => {
  'use strict';

  const reader = document.createElement('dialog');
  reader.className = 'ks-reader';
  reader.setAttribute('aria-label', '看山书房双页阅读器');
  reader.setAttribute('aria-describedby', 'ks-article-title');
  const icon = d => `<svg aria-hidden="true" focusable="false" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" width="18" height="18"><path d="${d}"/></svg>`;
  reader.innerHTML = `
    <header class="ks-tools">
      <span class="ks-imprint"><img class="ks-brand" src="assets/zhihu-logo.png" alt="知乎"><span class="ks-product">看山书房</span></span>
      <span class="ks-title" id="ks-article-title"></span>
      <button type="button" class="ks-exit" aria-keyshortcuts="Escape" title="返回原文（Esc）">${icon('m10 6-6 6 6 6M4 12h16')}返回原文</button>
    </header>
    <div class="ks-stage">
      <div class="ks-volume">
        <div class="ks-spread"></div>
        <button type="button" class="ks-contents-toggle" aria-expanded="false" aria-controls="ks-contents" aria-label="章节目录" title="章节目录">
          ${icon('M5 6h2m3 0h9M5 12h2m3 0h9M5 18h2m3 0h9')}<span class="ks-contents-label">目录</span>
        </button>
        <nav class="ks-contents" id="ks-contents" aria-labelledby="ks-contents-title" hidden>
          <h2 class="ks-contents-title" id="ks-contents-title">章节目录</h2><ol class="ks-contents-list"></ol>
        </nav>
      </div>
      <button class="ks-turn ks-prev" aria-label="往前翻页" aria-keyshortcuts="ArrowLeft" title="往前翻页（←）">${icon('M15 5 L8 12 L15 19')}</button>
      <button class="ks-turn ks-next" aria-label="往后翻页" aria-keyshortcuts="ArrowRight" title="往后翻页（→）">${icon('M9 5 L16 12 L9 19')}</button>
    </div>
    <footer class="ks-footer">
      <div class="ks-progress"><span class="ks-counter-box"><span class="ks-counter" aria-live="polite"></span></span>
        <input class="ks-progress-slider" type="range" min="1" max="1" value="1"
          aria-label="阅读进度" title="拖动跳页，也可以用左右方向键微调" disabled>
      </div>
      <div class="ks-modes" role="group" aria-label="逐句阅读">
        <span class="ks-sentence-nav" role="group" aria-label="逐句移动" hidden>
          <button class="ks-sentence-prev" aria-label="上一句" aria-keyshortcuts="ArrowUp" title="上一句（↑）">${icon('M12 20V4 M5 11 L12 4 L19 11')}</button>
          <button class="ks-sentence-next" aria-label="下一句" aria-keyshortcuts="ArrowDown" title="下一句（↓）">${icon('M12 4V20 M5 13 L12 20 L19 13')}</button>
          <button class="ks-sentence-save" aria-label="收藏这句" aria-pressed="false" title="收藏这句：扭蛋机里能抽到它，看山也照它挑盲盒里的文章">${icon('M7 4h10v16l-5-3.6L7 20z')}</button>
        </span>
      </div>
      <div class="ks-font" role="group" aria-label="阅读字号"><span>字号</span>
        <button class="ks-smaller" aria-label="减小字号" aria-keyshortcuts="-" title="减小字号（−）">−</button>
        <output aria-label="当前字号"></output>
        <button class="ks-larger" aria-label="增大字号" aria-keyshortcuts="+" title="增大字号（+）">+</button></div>
    </footer>
    <div class="ks-body ks-probe" aria-hidden="true"></div>
    <div class="ks-select-bar" role="group" aria-label="选中的句子" hidden>
      <button type="button" class="ks-save-chip" title="收藏的句子扭蛋机里能抽到，看山也照它们挑盲盒里的文章" hidden></button>
      <button type="button" class="ks-discuss-chip" title="让刘看山在知乎找讨论这句话的回答和文章" hidden>找相关讨论</button>
    </div>`;
  document.body.append(reader);
  window.ReaderStyleControls.mount(reader);
  const get = selector => reader.querySelector(selector);
  const spread = get('.ks-spread');
  const progressSlider = get('.ks-progress-slider');
  const contents = get('.ks-contents');
  const contentsToggle = get('.ks-contents-toggle');
  const contentsList = get('.ks-contents-list');
  for (let i = 0; i < 2; i++) {
    const leaf = document.createElement('section');
    leaf.className = 'ks-leaf';
    const heading = i === 0 ? '<span class="ks-running-title"></span>' : '';
    leaf.innerHTML = '<div class="ks-running">' + heading + '<span class="ks-running-author"></span></div><div class="ks-body"></div><div class="ks-folio"></div>';
    spread.append(leaf);
  }
  const leaves = [...spread.children];
  const pageBody = leaves[0].querySelector('.ks-body');
  const probe = get('.ks-probe');
  const compact = matchMedia('(max-width:700px)');
  const step = () => compact.matches ? 1 : 2;
  const mediaContent = 'img,svg,video,iframe,canvas,table,pre,code,figure,.katex,mjx-container';
  const mathContent = 'math,[data-formula]';
  const protectedContent = mediaContent + ',' + mathContent;
  const fontPreference = 'kanshan.reader.font-size';
  const minFontSize = 12, maxFontSize = 28, defaultFontSize = 16;
  let source, blocks = [], pages = [], first = 0, frame = 0, fontSize = defaultFontSize;
  let bookBlocks = [], annotationKey = '';
  let anchor = { block: 0, offset: 0 };
  let previousOverflow, previousFocus;
  // following: one sentence is marked and ↑ ↓ move it. 高亮当前句 always marks
  // it; with the ruler off, the first ↑ ↓ (stepping) starts marking it.
  let sentences = [], currentSentence = -1, following = false, stepping = false;
  let chapters = [];
  let companionActive = false;
  let visibleSpread = { signature: '', text: '' };
  let lastExit = null, sourceMoved = false, sourceY = window.scrollY;
  const segmenter = typeof Intl.Segmenter === 'function'
    ? new Intl.Segmenter('zh', {granularity:'sentence'}) : null;
  const followHighlight = 'ks-follow-sentence';
  const quoteHighlight = 'ks-cited-quote';
  const savedHighlight = 'ks-saved-sentence';
  const collection = window.KanshanCollection;
  const saveChip = get('.ks-save-chip'), saveButton = get('.ks-sentence-save');
  const selectBar = get('.ks-select-bar'), discussChip = get('.ks-discuss-chip');
  const discussHighlight = 'ks-discussed-sentence';
  // The sentence sent to 找相关讨论: where the reader continues after the chat.
  let discussion = null, discussionTimer;
  let bookTitle = '', bookAuthor = '', chipSentences = [], chipTimer;
  let citation = null, citationTimer, selectedCitationRange;
  const loadedMedia = new Set();
  const ruler = window.KanshanReaderRuler.create({
    reader, leaves, step, textNodes, textRange, caretAt, offsetWithin, sentenceAt, navigate: navigateToRuler,
    // 阅读尺 takes over from a marked sentence; leaving it does not bring that back.
    onMode: mode => { if (mode !== 'off') stepping = false; setFollowing(mode === 'off' && stepping); },
  });

  function notifyCompanion(type, extra = {}) {
    if (companionActive) {
      document.dispatchEvent(new CustomEvent('ks:reader', {
        detail: { type, ...visibleSpread, following, ...extra },
      }));
    }
  }

  // Character offsets refer to the original DOM, independent of layout, zoom and highlights.
  function textNodes(root) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const nodes = [];
    for (let node; (node = walker.nextNode());) if (node.length) nodes.push(node);
    return nodes;
  }
  function textPoint(nodes, offset) {
    for (let i = 0; i < nodes.length; i++) {
      if (offset < nodes[i].length || i === nodes.length - 1)
        return [nodes[i], Math.min(offset, nodes[i].length)];
      offset -= nodes[i].length;
    }
  }
  function offsetWithin(root, node, offset) {
    if (!node || !root.contains(node)) return 0;
    const range = document.createRange();
    range.selectNodeContents(root);
    range.setEnd(node, offset);
    return range.toString().length;
  }
  function caretAt(x,y) {
    if (document.caretPositionFromPoint) {
      const caret = document.caretPositionFromPoint(x,y);
      if (caret) return [caret.offsetNode, caret.offset];
    }
    const range = document.caretRangeFromPoint?.(x,y);
    return range && [range.startContainer,range.startOffset];
  }
  function currentSourceAnchor() {
    // Pick the first readable line below the site's header; a second-column entry button
    // must not change which source line the reader was looking at.
    const header = document.querySelector('body > header');
    const headerBottom = header?.getBoundingClientRect().bottom || 0;
    const readingTop = Math.min(innerHeight * .25,Math.max(16,headerBottom+12));
    // A contents link can deliberately leave extra space above the heading
    // (scroll-padding plus scroll-margin). Honour that landing, not the previous line.
    const targetIndex = blocks.findIndex(({node}) => node.id && '#'+encodeURIComponent(node.id) === location.hash);
    if (targetIndex >= 0) {
      const target = blocks[targetIndex].node;
      const scrollPadding = parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0;
      const scrollMargin = parseFloat(getComputedStyle(target).scrollMarginTop) || 0;
      if (Math.abs(target.getBoundingClientRect().top-scrollPadding-scrollMargin) <= 8)
        return {block:targetIndex,offset:0};
    }
    for (let i = 0; i < blocks.length; i++) {
      const rect = blocks[i].node.getBoundingClientRect();
      if (!rect.height || rect.bottom <= readingTop) continue;
      if (rect.top >= readingTop) return {block:i, offset:0};
      const x = Math.min(rect.right - 2, Math.max(rect.left + 3, 3));
      for (let y = readingTop; y < Math.min(rect.bottom,innerHeight); y += 5) {
        const hit = caretAt(x,y);
        if (hit && blocks[i].node.contains(hit[0]))
          return {block:i, offset:offsetWithin(blocks[i].node,...hit)};
      }
      return {block:i, offset:0};
    }
    return {block:Math.max(0,blocks.length-1), offset:0};
  }
  function textRange(nodes,start,end) {
    const range=document.createRange();
    range.setStart(...textPoint(nodes,start));
    range.setEnd(...textPoint(nodes,end));
    return range;
  }
  function indexSentences() {
    const result=[];
    blocks.forEach((block,index)=>{
      let offset=0, lastGroup=null, runStart=0, run='';
      function finishRun() {
        const segments=segmenter ? segmenter.segment(run) : Array.from(
          run.matchAll(/[^。！？!?]+(?:[。！？!?]+[”’」』）)]*)?|[。！？!?]+/gu),
          match=>({index:match.index,segment:match[0]}));
        for (const part of segments) {
          if (!part.segment.trim()) continue;
          const start=runStart+part.index+(part.segment.length-part.segment.trimStart().length);
          const end=runStart+part.index+part.segment.trimEnd().length;
          result.push({block:index,start,end});
        }
        run='';lastGroup=null;
      }
      for (const node of block.nodes) {
        const parent=node.parentElement;
        const excluded=parent.closest('table,pre,svg,script,style,.equation,.formula,.katex-display,[data-formula][data-display="block"],math[display="block"]');
        const group=parent.closest('p,li,figcaption,h1,h2,h3,h4,h5,h6,blockquote') || block.node;
        if (excluded || (parent.closest('figure') && !parent.closest('figcaption'))) {
          if (run) finishRun();
        } else {
          if (group!==lastGroup) {if (run) finishRun();runStart=offset;lastGroup=group}
          // Protect punctuation inside inline formulae and URLs while preserving UTF-16 offsets.
          const literal=parent.closest('math,[data-formula],code,.katex,mjx-container') ||
            (parent.closest('a') && /^https?:\/\//i.test(parent.closest('a').textContent.trim()));
          run+=literal ? node.data.replace(/[^\s]/g,'x') : node.data;
        }
        offset+=node.length;
      }
      if (run) finishRun();
    });
    return result;
  }
  function sentenceAt(position) {
    return sentences.findIndex(s=>s.block===position.block && s.start<=position.offset && position.offset<s.end);
  }
  function chooseVisibleSentence() {
    currentSentence=sentenceAt(anchor);
    if (currentSentence>=0) return;
    const startPage=Math.floor(pageContaining(anchor)/step())*step();
    for (const page of pages.slice(startPage,startPage+step())) for (const piece of page) {
      if (piece.block<anchor.block) continue;
      const from=piece.block===anchor.block ? Math.max(anchor.offset,piece.start) : piece.start;
      if (from>=piece.end) continue;
      const index=sentences.findIndex(s=>s.block===piece.block && s.start<piece.end && s.end>from);
      if (index===-1) continue;
      currentSentence=index;
      anchor={block:piece.block,offset:Math.max(from,sentences[index].start)};
      return;
    }
  }
  function adjacentSentence(direction) {
    if (currentSentence>=0) return currentSentence+direction;
    // A spread consisting entirely of tables or figures can sit between two sentences.
    const next=sentences.findIndex(s=>s.block>anchor.block ||
      (s.block===anchor.block && s.start>=anchor.offset));
    return (next<0 ? sentences.length : next)+(direction<0 ? -1 : 0);
  }
  // The sentence the page marks: the highlighted one, or the one under the ruler's bands.
  function markedSentence() {
    if (following) return currentSentence;
    return ruler.mode() === 'off' ? -1 : ruler.current();
  }
  function renderFollow(showSource=false) {
    renderSaveButton();
    if (!window.CSS?.highlights) return;
    CSS.highlights.delete(followHighlight);
    const sentence=sentences[currentSentence];
    const marked=markedSentence(), near=d=>marked>=0 ? marked+d : adjacentSentence(d);
    get('.ks-sentence-prev').disabled=!sentences[near(-1)];
    get('.ks-sentence-next').disabled=!sentences[near(1)];
    if (!following || !sentence) return;
    let ranges=[];
    if (showSource) {
      ranges=[textRange(blocks[sentence.block].nodes,sentence.start,sentence.end)];
    } else {
      for (const leaf of leaves.slice(0,step())) {
        const piece=leaf.querySelector('[data-ks-block="'+sentence.block+'"]');
        if (!piece) continue;
        const base=Number(piece.dataset.ksOffset), end=base+piece.textContent.length;
        const a=Math.max(sentence.start,base), b=Math.min(sentence.end,end);
        if (b<=a) continue;
        const nodes=textNodes(piece);
        ranges.push(textRange(nodes,a-base,b-base));
        // An indivisible block (e.g. prose around math) can scroll inside a book page.
        const body=leaf.querySelector('.ks-body');
        if (body.scrollHeight>body.clientHeight && anchor.offset>=a && anchor.offset<b) {
          const local=anchor.offset-base;
          const line=textRange(nodes,local,local+1).getBoundingClientRect(), box=body.getBoundingClientRect();
          if (line.top<box.top || line.bottom>box.bottom) body.scrollTop+=line.top-box.top-body.clientHeight*.25;
        }
      }
    }
    if (ranges.length) CSS.highlights.set(followHighlight,new Highlight(...ranges));
  }

  // ---- Saved sentences -------------------------------------------------------
  // A reader saves whole sentences, by selecting text or with the bookmark in
  // 高亮当前句. They feed the capsule machine and the blind box and get a light underline in the book.
  function sampleId() {
    return source?.dataset.sampleId || new URLSearchParams(location.search).get('sample') || 'd-opsd';
  }
  function sentenceRecord(index) {
    const s = sentences[index];
    return {
      id: collection.idFor(sampleId(), s.block, s.start), sample: sampleId(),
      block: s.block, start: s.start, end: s.end,
      text: blocks[s.block].text.slice(s.start, s.end), title: bookTitle, author: bookAuthor,
      // The 阅读盲盒 leaves this article out of what it recommends.
      url: window.KanshanArticles?.articleUrl(sampleId()) || '',
    };
  }
  const isSaved = index => collection.has(sentenceRecord(index).id);
  // Ranges on the visible pages that cover [start, end) of a block.
  function visibleRanges(block, start, end) {
    const ranges = [];
    for (const leaf of leaves.slice(0, step())) {
      const piece = leaf.querySelector('[data-ks-block="' + block + '"]');
      if (!piece) continue;
      const base = Number(piece.dataset.ksOffset);
      const a = Math.max(start - base, 0), b = Math.min(end - base, piece.textContent.length);
      if (a < b) ranges.push(textRange(textNodes(piece), a, b));
    }
    return ranges;
  }
  function renderSaved() {
    if (!collection || !window.CSS?.highlights || !window.Highlight) return;
    CSS.highlights.delete(savedHighlight);
    if (!reader.open) return;
    const sample = sampleId(), ranges = [];
    for (const item of collection.list()) {
      // A record only marks text that still reads the same.
      if (item.sample !== sample || blocks[item.block]?.text.slice(item.start, item.end) !== item.text) continue;
      ranges.push(...visibleRanges(item.block, item.start, item.end));
    }
    if (ranges.length) CSS.highlights.set(savedHighlight, new Highlight(...ranges));
  }
  // 「在这页试试」: select a sentence on the visible page so the reader can save it.
  function trySentence() {
    if (!reader.open || !sentences.length) return false;
    // A whole prose sentence: not a heading, a byline or a caption.
    const visible = sentences.map((s, index) => ({ s, index })).filter(({ s }) => {
      const text = blocks[s.block].text.slice(s.start, s.end).trim();
      return text.length >= 16 && /[。！？.!?」”]$/.test(text) && blocks[s.block].node.matches('p,blockquote,li') &&
        visibleRanges(s.block, s.start, s.end).length;
    });
    const pick = visible.find(({ index }) => index === sentenceAt(anchor)) || visible[0];
    if (!pick) return false;
    const [range] = visibleRanges(pick.s.block, pick.s.start, pick.s.end);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    return true;
  }
  function renderSaveButton() {
    const marked = markedSentence();
    const saved = marked >= 0 && !!collection && isSaved(marked);
    saveButton.disabled = !collection || marked < 0;
    saveButton.setAttribute('aria-pressed', String(saved));
    saveButton.setAttribute('aria-label', saved ? '取消收藏这句' : '收藏这句');
  }
  // Every sentence the current selection touches, in reading order.
  function selectedSentences() {
    const selection = window.getSelection();
    if (!selection?.rangeCount || selection.isCollapsed || !selection.toString().trim()) return [];
    const range = selection.getRangeAt(0);
    if (!spread.contains(range.commonAncestorContainer)) return [];
    const found = new Set();
    for (const piece of spread.querySelectorAll('[data-ks-block]')) {
      if (!range.intersectsNode(piece)) continue;
      const base = Number(piece.dataset.ksOffset), block = Number(piece.dataset.ksBlock);
      const from = base + (piece.contains(range.startContainer) ? offsetWithin(piece, range.startContainer, range.startOffset) : 0);
      const to = base + (piece.contains(range.endContainer) ? offsetWithin(piece, range.endContainer, range.endOffset) : piece.textContent.length);
      sentences.forEach((s, index) => { if (s.block === block && s.start < to && s.end > from) found.add(index); });
    }
    return [...found].sort((a, b) => a - b);
  }
  const canDiscuss = () => !!window.KanshanReaderAgent?.findDiscussions;
  function placeSaveChip() {
    clearTimeout(chipTimer);
    chipSentences = (collection || canDiscuss()) && reader.open ? selectedSentences() : [];
    if (!chipSentences.length) { selectBar.hidden = true; return; }
    const allSaved = !!collection && chipSentences.every(isSaved);
    saveChip.hidden = !collection;
    saveChip.dataset.action = allSaved ? 'remove' : 'save';
    saveChip.textContent = allSaved ? '取消收藏' : chipSentences.length > 1 ? `收藏这 ${chipSentences.length} 句` : '收藏这句';
    discussChip.hidden = !canDiscuss();
    selectBar.hidden = false;
    const rects = [...window.getSelection().getRangeAt(0).getClientRects()].filter(r => r.width || r.height);
    const end = rects.at(-1) || window.getSelection().getRangeAt(0).getBoundingClientRect();
    const box = selectBar.getBoundingClientRect();
    const x = Math.min(Math.max(8, end.right - box.width / 2), innerWidth - box.width - 8);
    const below = end.bottom + 8, y = below + box.height > innerHeight - 8 ? end.top - box.height - 8 : below;
    selectBar.style.left = x + 'px';
    selectBar.style.top = Math.max(8, y) + 'px';
  }
  // Save (or, when every one is saved already, remove) a list of sentences.
  function toggleSaved(indices) {
    if (!collection || !indices.length) return false;
    const records = indices.map(sentenceRecord);
    const remove = records.every(record => collection.has(record.id));
    for (const record of records) remove ? collection.remove(record.id) : collection.save(record);
    return !remove;
  }
  let selectionFrame = 0;
  document.addEventListener('selectionchange', () => {
    if (!reader.open || selectionFrame) return;
    selectionFrame = requestAnimationFrame(() => { selectionFrame = 0; placeSaveChip(); });
  });
  // Keep the selection while a chip is pressed.
  selectBar.addEventListener('pointerdown', event => event.preventDefault());
  selectBar.addEventListener('mousedown', event => event.preventDefault());
  saveChip.addEventListener('click', () => {
    const saved = toggleSaved(chipSentences);
    window.getSelection()?.removeAllRanges();
    selectBar.hidden = false;
    discussChip.hidden = true;
    saveChip.dataset.action = 'done';
    saveChip.textContent = saved ? '已收藏，扭蛋机和盲盒都会用到' : '已取消收藏';
    chipTimer = setTimeout(() => { selectBar.hidden = true; }, 1400);
  });

  // ---- 找相关讨论 ---------------------------------------------------------------
  // The selected sentences become the reading position, stay marked while
  // Kanshan shows Zhihu discussions in the chat, and are where reading resumes.
  function renderDiscussion() {
    if (!window.CSS?.highlights || !window.Highlight) return;
    CSS.highlights.delete(discussHighlight);
    if (!discussion || !reader.open) return;
    const ranges = discussion.indices.flatMap(i => visibleRanges(sentences[i].block, sentences[i].start, sentences[i].end));
    if (ranges.length) CSS.highlights.set(discussHighlight, new Highlight(...ranges));
  }
  function clearDiscussion() {
    clearTimeout(discussionTimer);
    discussion = null;
    window.CSS?.highlights?.delete(discussHighlight);
  }
  discussChip.addEventListener('click', () => {
    const indices = chipSentences.slice();
    if (!indices.length || !canDiscuss()) return;
    const text = indices.map(i => blocks[sentences[i].block].text.slice(sentences[i].start, sentences[i].end)).join('').trim();
    const start = sentences[indices[0]];
    const point = { block: start.block, offset: start.start };
    window.getSelection()?.removeAllRanges();
    selectBar.hidden = true;
    clearDiscussion();
    discussion = { indices, point };
    anchor = { ...point };
    if (following) currentSentence = indices[0];
    ruler.pin(point);
    renderFollow();
    rememberPin();
    renderDiscussion();
    window.KanshanReaderAgent.findDiscussions({ sentence: text.slice(0, 1200) });
  });
  // Called when the chat closes: show the discussed sentence again and keep reading there.
  window.KanshanReaderDiscussion = {
    active: () => !!discussion && reader.open,
    resume() {
      if (!discussion || !reader.open) return false;
      const { point } = discussion;
      const page = pageContaining(point);
      if (page < first || page >= first + step()) navigateToRuler(point);
      else {
        anchor = { ...point };
        if (following) currentSentence = sentenceAt(point);
        renderFollow();
        rememberPin();
      }
      ruler.pin(point);
      renderDiscussion();
      const body = leaves[pageContaining(point) - first]?.querySelector('.ks-body');
      if (body) { body.tabIndex = -1; body.focus({ preventScroll: true }); }
      clearTimeout(discussionTimer);
      discussionTimer = setTimeout(clearDiscussion, 2500);
      return true;
    },
    clear: clearDiscussion,
  };
  saveButton.addEventListener('click', () => {
    const marked = markedSentence();
    if (marked >= 0) toggleSaved([marked]);
  });
  document.addEventListener('ks:collection', () => { renderSaved(); renderSaveButton(); });
  // The machine's slips can send the reader back to a saved sentence.
  window.KanshanReaderSaved = {
    sampleId: () => reader.open ? sampleId() : null,
    trySentence,
    locate(item) {
      if (!reader.open || item.sample !== sampleId() || blocks[item.block]?.text.slice(item.start, item.end) !== item.text) return false;
      const point = { block: item.block, offset: item.start };
      clearDiscussion();
      navigateToRuler(point);
      clearQuote();
      citation = { block: item.block, start: item.start, end: item.end };
      renderQuote();
      citationTimer = setTimeout(clearQuote, 4500);
      return true;
    },
  };

  function pinKey() {
    return 'kanshan.reader.sentence:'+location.pathname+':'+(new URLSearchParams(location.search).get('sample')||'d-opsd');
  }
  function pinQuote(position) {
    const block = blocks[position.block];
    if (!block || position.offset < 0 || position.offset > block.length) return null;
    const sentence = sentences[sentenceAt(position)];
    if (sentence) return block.text.slice(sentence.start, sentence.end);
    // A new page can also begin with a figure, table or space between sentences.
    return JSON.stringify([block.node.localName, block.text.slice(0, 96), block.node.querySelector('img')?.getAttribute('src')]);
  }
  function rememberPin() {
    try {
      localStorage.setItem(pinKey(),JSON.stringify({...anchor,quote:pinQuote(anchor),sourceY:scrollY}));
    } catch { /* The in-document return position also works without storage. */ }
  }
  function resumePin() {
    const key=pinKey();
    if (lastExit?.key===key) return Math.abs(scrollY-lastExit.sourceY)<=16 ? lastExit.position : null;
    if (sourceMoved || location.hash) return null;
    let pin;
    try {pin=JSON.parse(localStorage.getItem(key))} catch {return null}
    if (!pin || !Number.isInteger(pin.block) || !Number.isInteger(pin.offset)) return null;
    if (typeof pin.quote!=='string' || pinQuote(pin)!==pin.quote) return null;
    const unchanged=Math.abs(scrollY-pin.sourceY)<=16;
    return unchanged || scrollY<1 ? {block:pin.block,offset:pin.offset} : null;
  }
  function moveSentence(direction) {
    const index=adjacentSentence(direction),next=sentences[index];if (!following || !next) return;
    currentSentence=index;
    anchor={block:next.block,offset:next.start};
    ruler.pin(anchor);
    const page=pageContaining(anchor);
    if (page<first || page>=first+step()) paint(direction);
    else renderFollow();
    rememberPin();
  }
  function navigateToRuler(point) {
    anchor = { ...point };
    if (following) currentSentence = sentenceAt(point);
    const page = pageContaining(point);
    if (page < first || page >= first + step()) paint(Math.sign(page - first));
    else renderFollow();
    // An indivisible rich block can scroll within its page. Bring the saved line into view.
    const body = leaves[page - first]?.querySelector('.ks-body');
    if (body && body.scrollHeight > body.clientHeight) {
      const piece = body.querySelector('[data-ks-block="' + point.block + '"]');
      if (piece) {
        const local = point.offset - Number(piece.dataset.ksOffset);
        const line = textRange(textNodes(piece), local, local + 1).getBoundingClientRect();
        const box = body.getBoundingClientRect();
        if (line.top < box.top || line.bottom > box.bottom) body.scrollTop += line.top - box.top - box.height * .25;
      }
    }
    rememberPin();
  }
  function indexBlock(node) {
    const text = node.textContent;
    const canSplit = text.length > 1 && node.matches('p,blockquote,div,section')
      && !node.matches('.equation,.formula,.katex-display') && !node.querySelector(mediaContent + ',h1,h2,h3,h4');
    const formulas = canSplit ? [...node.querySelectorAll(mathContent)].map(atom => {
      const start = offsetWithin(node, atom, 0);
      return {node: atom, start, end: start + atom.textContent.length};
    }) : [];
    return {node, nodes: textNodes(node), text, length: text.length, formulas,
      splittable: canSplit && formulas.every(atom => atom.end > atom.start)};
  }

  // Paginate the annotated type at its real size. Bookmarks and sentence indices
  // keep using offsets in the original blocks for both reading layouts.
  function prepareBookBlocks() {
    const prefs = window.ReaderStyleControls.get();
    const key = prefs.mode === 'paper' ? [prefs.mode, prefs.bold, prefs.zh, prefs.en, prefs.color].join(':') : prefs.mode;
    if (annotationKey === key) return;
    const weights = window.READING_WORD_WEIGHTS?.[source.dataset.sampleId];
    const enabled = prefs.mode === 'ink' || (prefs.mode === 'paper' && (prefs.bold || prefs.color));
    bookBlocks = enabled ? blocks.map((block, index) => {
      const node = block.node.cloneNode(true);
      window.ReadingPageStyles.apply(node, prefs, weights?.[index]);
      return indexBlock(node);
    }) : blocks;
    annotationKey = key;
    document.documentElement.classList.toggle('ks-source-marked', enabled);
  }

  function makeFragment(piece, display) {
    const block = bookBlocks[piece.block];
    let clone;
    if (piece.start === 0 && piece.end === block.length) clone = block.node.cloneNode(true);
    else {
      clone = block.node.cloneNode(false);
      const range=textRange(block.nodes,piece.start,piece.end);
      // A text endpoint inside the next formula, even at offset zero, would
      // clone an empty host that displays that entire formula a second time.
      for (const atom of block.formulas) {
        if (piece.start === atom.start) range.setStartBefore(atom.node);
        if (piece.start === atom.end) range.setStartAfter(atom.node);
        if (piece.end === atom.start) range.setEndBefore(atom.node);
        if (piece.end === atom.end) range.setEndAfter(atom.node);
      }
      let content=range.cloneContents();
      // cloneContents omits its common ancestor, which can itself be a semantic mark or a link.
      let common=range.commonAncestorContainer;
      if (common.nodeType===Node.TEXT_NODE) common=common.parentElement;
      while (common && common!==block.node) {
        const shell=common.cloneNode(false);
        shell.append(content);content=shell;common=common.parentElement;
      }
      clone.append(content);
    }
    clone.removeAttribute('id');
    clone.querySelectorAll('[id]').forEach(el=>el.removeAttribute('id'));
    for (const img of clone.querySelectorAll('img')) img.loading = 'eager';
    if (display) {
      clone.dataset.ksBlock = piece.block;
      clone.dataset.ksOffset = piece.start;
    }
    return clone;
  }
  function pageContaining(position) {
    const index = pages.findIndex(page => page.some(p => p.block === position.block
      && position.offset >= p.start && (position.offset < p.end || p.end === blocks[p.block].length)));
    return index < 0 ? 0 : index;
  }
  // Offsets belong to the original article. Rebuild the ranges when the book
  // reflows, since its rendered text can be split across styled spans and leaves.
  function findQuote(quote) {
    if (!reader.open || typeof quote !== 'string' || quote.length > 360 ||
        [...quote].length < 8 || [...quote].length > 180 || /[\r\n]/.test(quote)) return null;
    let found = null;
    for (let block = 0; block < blocks.length; block++) {
      const text = blocks[block].text, start = text.indexOf(quote);
      if (start < 0) continue;
      if (found || text.indexOf(quote, start + 1) !== -1) return null;
      found = {block, start, end: start + quote.length};
    }
    return found;
  }
  function clearQuote() {
    clearTimeout(citationTimer);
    citation = null;
    window.CSS?.highlights?.delete(quoteHighlight);
    const selection = window.getSelection();
    if (selectedCitationRange && selection?.rangeCount && selection.getRangeAt(0) === selectedCitationRange)
      selection.removeAllRanges();
    selectedCitationRange = null;
  }
  function renderQuote() {
    if (!citation) return;
    const ranges = [];
    for (const leaf of leaves.slice(0, step())) {
      const piece = leaf.querySelector('[data-ks-block="' + citation.block + '"]');
      if (!piece) continue;
      const base = Number(piece.dataset.ksOffset);
      const start = Math.max(citation.start - base, 0);
      const end = Math.min(citation.end - base, piece.textContent.length);
      if (start < end) ranges.push(textRange(textNodes(piece), start, end));
    }
    if (!ranges.length) { clearQuote(); return; }
    if (window.CSS?.highlights && window.Highlight) {
      const highlight = new Highlight(...ranges);
      highlight.priority = 10;
      CSS.highlights.set(quoteHighlight, highlight);
    } else {
      const selection = window.getSelection();
      selectedCitationRange = ranges[0];
      selection.removeAllRanges();
      selection.addRange(selectedCitationRange);
    }
  }
  window.KanshanReaderSources = {
    findQuote,
    locate(quote) {
      const match = findQuote(quote);
      if (!match || !pages.length) return null;
      clearQuote();
      clearDiscussion();
      const point = {block: match.block, offset: match.start};
      navigateToRuler(point);
      ruler.pin(point);
      citation = match;
      renderQuote();
      const side = pageContaining(point) - first;
      const body = leaves[side].querySelector('.ks-body');
      body.tabIndex = -1;
      body.focus({preventScroll: true});
      citationTimer = setTimeout(clearQuote, 4500);
      return step() === 1 ? 'single' : side === 0 ? 'left' : 'right';
    },
  };
  function chapterAt(block) {
    return chapters.findLast(chapter => chapter.block <= block);
  }
  function updateChapterSelection() {
    const active = chapterAt(anchor.block);
    for (const chapter of chapters) {
      if (chapter === active) chapter.button.setAttribute('aria-current', 'location');
      else chapter.button.removeAttribute('aria-current');
    }
  }
  function setContents(open, restoreFocus = true) {
    contents.hidden = !open;
    contentsToggle.setAttribute('aria-expanded', String(open));
    if (open) {
      updateChapterSelection();
      const current = contentsList.querySelector('[aria-current]') || contentsList.querySelector('button');
      current?.focus();
    } else if (restoreFocus) contentsToggle.focus({preventScroll:true});
    notifyCompanion('contents', { open });
  }
  function buildContents() {
    chapters = [];
    contentsList.replaceChildren();
    blocks.forEach(({node, text}, block) => {
      if (!node.matches('h1,h2,h3,h4,h5,h6') || !text.trim()) return;
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.ksChapter = String(block);
      button.textContent = text.trim();
      button.addEventListener('click', () => {
        const previous = first;
        anchor = {block, offset:0};
        if (following) chooseVisibleSentence();
        const destination = Math.floor(pageContaining(anchor) / step()) * step();
        paint(Math.sign(destination - previous));
        rememberPin();
        setContents(false);
      });
      const item = document.createElement('li');
      item.append(button);
      contentsList.append(item);
      chapters.push({block, button});
    });
    contentsToggle.hidden = !chapters.length;
    setContents(false, false);
  }
  function paint(direction = 0) {
    first = Math.floor(pageContaining(anchor)/step()) * step();
    for (let side=0; side<2; side++) {
      const number = first + side;
      const body = leaves[side].querySelector('.ks-body');
      const pieces = pages[number] || [];
      body.replaceChildren(...pieces.map(piece => makeFragment(piece,true)));
      body.scrollTop = 0;
      leaves[side].querySelector('.ks-folio').textContent = pieces.length ? String(number+1).padStart(2,'0') : '';
    }
    const end = Math.min(first + step(),pages.length);
    // Original text offsets keep a page's clock stable across repeated layout passes.
    const firstPiece = pages[first]?.[0];
    const lastPiece = pages[end - 1]?.at(-1);
    if (firstPiece && lastPiece) {
      const signature = [firstPiece.block, firstPiece.start, lastPiece.block, lastPiece.end].join(':');
      if (visibleSpread.signature !== signature) {
        const text = leaves.slice(0, end - first).map(leaf => leaf.querySelector('.ks-body').innerText).join('\n');
        visibleSpread = { signature, text };
      }
    }
    const pageLabel = '第 '+(first+1)+(end>first+1?'–'+end:'')+' / '+pages.length+' 页';
    get('.ks-counter').textContent = pageLabel;
    // Reserve the widest folio number so the slider does not move under the pointer.
    const widest = String(pages.length);
    get('.ks-counter-box').dataset.sizingLabel = '第 '+widest+(step() === 2 ? '–'+widest : '')+' / '+widest+' 页';
    const spreadCount = Math.ceil(pages.length / step());
    const currentSpread = first / step() + 1;
    progressSlider.disabled = spreadCount <= 1;
    progressSlider.min = spreadCount > 1 ? 1 : 0;
    progressSlider.max = spreadCount;
    progressSlider.value = currentSpread;
    progressSlider.setAttribute('aria-valuetext', pageLabel);
    const fraction = spreadCount > 1 ? (currentSpread - 1) / (spreadCount - 1) : 1;
    progressSlider.style.setProperty('--ks-progress', (fraction * 100) + '%');
    updateChapterSelection();
    get('.ks-prev').disabled = first === 0;
    get('.ks-next').disabled = end >= pages.length;
    renderFollow();
    ruler.render();
    renderQuote();
    renderSaved();
    renderDiscussion();
    selectBar.hidden = true;
    spread.classList.remove('ks-forward','ks-back');
    if (direction) {void spread.offsetWidth; spread.classList.add(direction>0?'ks-forward':'ks-back')}
    notifyCompanion(direction ? 'turn' : 'page', { direction });
  }
  function paginate() {
    frame = 0;
    if (!reader.open || !blocks.length) return;
    prepareBookBlocks();
    // Match the actual page box, including its scrollbar gutter and fractional CSS pixels.
    const box = getComputedStyle(pageBody);
    probe.style.width = box.width;
    probe.style.height = box.height;
    const height = probe.clientHeight;
    if (!probe.clientWidth || !height) return;
    probe.replaceChildren();
    const result = [];
    let page = [];
    function flush() {
      if (page.length) result.push(page);
      page = []; probe.replaceChildren();
    }
    function fits(piece, keep = false) {
      const el = makeFragment(piece,false);
      probe.append(el);
      const fitsHere = probe.scrollHeight <= height;
      if (!keep || !fitsHere) el.remove();
      return fitsHere;
    }
    for (let index=0; index<blocks.length; index++) {
      const block = bookBlocks[index];
      let start = 0;
      for (;;) {
        const whole = {block:index,start,end:block.length};
        if (fits(whole, true)) { page.push(whole); break; }
        if (!block.splittable) {
          if (page.length) {flush();continue}
          // Oversize figures, formulae and tables stay intact. This page can scroll.
          page.push(whole);flush();break;
        }
        let lo=start+1, hi=block.length-1, best=start;
        while (lo<=hi) {
          const mid=Math.floor((lo+hi)/2);
          const formula=block.formulas.find(f=>f.start<mid && mid<f.end);
          const end=formula ? formula.start : mid;
          if (end===start || fits({block:index,start,end})) {best=end;lo=mid+1}
          else hi=mid-1;
        }
        if (best>start && /[\uD800-\uDBFF]/.test(block.text[best-1])) best--;
        // Keep an English word together when a bilingual paragraph crosses a page.
        const wordChar = /[\p{Script=Latin}\d]/u;
        if (best > start && wordChar.test(block.text.charAt(best)) &&
          !block.formulas.some(f=>f.start===best || f.end===best)) {
          let boundary = best;
          const lastFormula = block.formulas.findLast(f=>f.end<=best);
          const wordStart = Math.max(start, lastFormula?.end ?? 0);
          while (boundary > wordStart && wordChar.test(block.text.charAt(boundary - 1))) boundary--;
          if (boundary > start || page.length) best = boundary;
        }
        if (best===start) {
          if (page.length) {flush();continue}
          const oversizedFormula=block.formulas.find(f=>f.start===start);
          if (!oversizedFormula) {page.push(whole);flush();break}
          best=oversizedFormula.end;
        }
        page.push({block:index,start,end:best});
        flush();start=best;
        if (start===block.length) break;
      }
    }
    flush();
    pages=result;
    paint();
  }
  function queueLayout() {if (reader.open && !frame) frame=requestAnimationFrame(paginate)}
  document.addEventListener('readerstylechange', event => {
    const {mode, bold, color, scale, emphasis, zh, en, previous} = event.detail;
    // Paper tone and underline colour do not change line breaks.
    if (!previous || mode !== previous.mode ||
        (mode === 'ink' && emphasis !== previous.emphasis) ||
        (mode === 'paper' && (bold !== previous.bold || color !== previous.color ||
          scale !== previous.scale || zh !== previous.zh || en !== previous.en))) queueLayout();
  });
  function savedFontSize() {
    try {
      const value = Number(localStorage.getItem(fontPreference));
      if (Number.isInteger(value) && value >= minFontSize && value <= maxFontSize) return value;
    } catch { /* The reader also works when site storage is disabled. */ }
    return defaultFontSize;
  }
  function updateFont(size, remember = true) {
    fontSize = Math.min(maxFontSize, Math.max(minFontSize, size));
    reader.style.setProperty('--ks-text-size',fontSize+'px');
    // The unit is its own span, so a crowded phone footer can drop it from sight.
    get('.ks-font output').replaceChildren(String(fontSize), Object.assign(document.createElement('span'), {className:'ks-font-unit', textContent:' px'}));
    get('.ks-smaller').disabled = fontSize===minFontSize;
    get('.ks-larger').disabled = fontSize===maxFontSize;
    if (remember) {
      try {localStorage.setItem(fontPreference, String(fontSize))} catch { /* Keep the preference in memory. */ }
    }
    queueLayout();
  }
  function showPage(next, direction) {
    if (!pages[next] || next === first) return;
    clearDiscussion();
    anchor={block:pages[next][0].block,offset:pages[next][0].start};
    if (following) chooseVisibleSentence();
    paint(direction);
  }
  function turn(direction) {
    showPage(first+direction*step(), direction);
    rememberPin();
  }
  let scrubStart = null;
  progressSlider.addEventListener('input', () => {
    if (scrubStart === null) scrubStart = first;
    showPage((progressSlider.valueAsNumber - 1) * step(), 0);
  });
  progressSlider.addEventListener('change', () => {
    // Scrub without a flip animation; acknowledge the completed turn just once.
    if (scrubStart !== null && scrubStart !== first) {
      notifyCompanion('turn', {direction:Math.sign(first - scrubStart)});
      rememberPin();
    }
    scrubStart = null;
  });
  function restoreSource(position) {
    const block=blocks[position.block];if (!block?.node.isConnected) return;
    let rect=block.node.getBoundingClientRect();
    if (block.nodes.length && position.offset<=block.length) {
      const start=Math.min(position.offset,Math.max(0,block.length-1));
      const range=document.createRange();
      range.setStart(...textPoint(block.nodes,start));range.setEnd(...textPoint(block.nodes,Math.min(start+1,block.length)));
      const char=range.getBoundingClientRect();if (char.height>0) rect=char;
    }
    window.scrollBy({top:rect.top-innerHeight*.34,behavior:'instant'});
  }
  function openReader() {
    source = document.getElementById('article-body');
    if (!source || reader.open) return;
    blocks = [...source.children].filter(el =>
      !el.hidden && !el.matches('script,style,template,button') && el.getClientRects().length
    ).map(indexBlock);
    if (!blocks.length) return;
    annotationKey = '';
    buildContents();
    sentences=indexSentences();
    ruler.open(pinKey(), blocks, sentences, window.READING_WORD_WEIGHTS?.[source.dataset.sampleId]);
    anchor=resumePin() || currentSourceAnchor();
    currentSentence=sentenceAt(anchor);
    // ↑ ↓ and the footer's arrows step through sentences in every page style.
    stepping = false;
    following = false;
    reader.classList.toggle('ks-has-sentences', sentences.length > 0);
    get('.ks-sentence-nav').hidden = !sentences.length;
    const title = document.getElementById('question-title')?.textContent.trim() || '知乎回答';
    const author = document.querySelector('[data-reader-author]')?.textContent.trim() || '';
    bookTitle = title;
    bookAuthor = author;
    for (const label of reader.querySelectorAll('.ks-title, .ks-running-title')) {
      label.textContent = label.title = title;
    }
    for (const byline of reader.querySelectorAll('.ks-running-author')) {
      byline.textContent = byline.title = author;
      byline.hidden = !author;
    }
    previousFocus=document.activeElement===document.body ? document.querySelector('#open-reader') : document.activeElement;
    previousOverflow=document.documentElement.style.overflow;
    visibleSpread = { signature: '', text: '' };
    reader.showModal();document.documentElement.style.overflow='hidden';
    reader.querySelector('.ks-style-switch [aria-pressed="true"]').focus({preventScroll: true});
    paginate();
    if (following) {chooseVisibleSentence();renderFollow()}
    companionActive = true;
    notifyCompanion('open');
    document.fonts?.ready.then(queueLayout);
  }
  document.addEventListener('click',event=>{
    if (event.target.closest('#open-reader')) {event.preventDefault();openReader()}
  });
  get('.ks-exit').onclick=()=>reader.close();
  contentsToggle.addEventListener('click', () => setContents(contents.hidden));
  reader.addEventListener('pointerdown', event => {
    if (!contents.hidden && !contents.contains(event.target) && !contentsToggle.contains(event.target)) setContents(false);
  });
  reader.addEventListener('focusin', event => {
    // Safari moves focus to the reader, not to a tapped entry: that is not leaving the contents.
    if (!contents.hidden && !contents.contains(event.target) && event.target !== contentsToggle && !event.target.contains(contents)) setContents(false, false);
  });
  reader.addEventListener('cancel', event => {
    if (!contents.hidden) {
      event.preventDefault();
      setContents(false);
    }
  });
  reader.addEventListener('close',()=>{
    clearQuote();
    clearDiscussion();
    selectBar.hidden = true;
    window.CSS?.highlights?.delete(savedHighlight);
    ruler.close();
    notifyCompanion('close');
    companionActive = false;
    cancelAnimationFrame(frame);frame=0;document.documentElement.style.overflow=previousOverflow;
    const position={...anchor};
    lastExit={key:pinKey(),position,sourceY:scrollY};
    previousFocus?.focus({preventScroll:true});
    renderFollow(true);
    requestAnimationFrame(()=>{
      if (reader.open) return;
      restoreSource(position);
      sourceY=scrollY;lastExit.sourceY=sourceY;sourceMoved=false;rememberPin();
    });
  });
  window.addEventListener('scroll',()=>{
    if (!reader.open && Math.abs(scrollY-sourceY)>16) sourceMoved=true;
  },{passive:true});
  get('.ks-prev').onclick=()=>turn(-1);get('.ks-next').onclick=()=>turn(1);
  get('.ks-smaller').onclick=()=>updateFont(fontSize-1);get('.ks-larger').onclick=()=>updateFont(fontSize+1);
  // Picking 高亮当前句 in the reading ruler, or leaving it, starts or stops following.
  function setFollowing(on) {
    on = on && sentences.length > 0;
    if (on === following) return;
    following = on;
    if (!reader.open) return;
    if (following) chooseVisibleSentence();
    renderFollow(); rememberPin();
    notifyCompanion('follow');
  }
  // ↑ ↓ in any page style. Under the ruler's bands they move its marker; otherwise
  // the first press marks the sentence being read and later presses move it.
  function stepSentence(direction) {
    const mode = ruler.mode();
    if (mode !== 'off') return ruler.move(direction);
    if (!sentences.length) return false;
    if (!following) {
      stepping = true;
      setFollowing(true);
      return true;
    }
    moveSentence(direction);
    return true;
  }
  get('.ks-sentence-prev').onclick=()=>stepSentence(-1);
  get('.ks-sentence-next').onclick=()=>stepSentence(1);
  reader.addEventListener('keydown',event=>{
    if (event.defaultPrevented || event.altKey || event.metaKey || event.ctrlKey ||
      event.target.closest('input,textarea,select,[contenteditable="true"]')) return;
    if (!contents.hidden) {
      if (event.key === 'Escape') {
        event.preventDefault();
        setContents(false);
      } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
        event.preventDefault();
        const current = chapters.findIndex(chapter => chapter.button === document.activeElement);
        const next = Math.min(chapters.length-1, Math.max(0, current + (event.key === 'ArrowDown' ? 1 : -1)));
        chapters[next]?.button.focus();
      }
      return;
    }
    const larger = event.key==='+' || (event.key==='=' && event.shiftKey);
    if (larger || event.key==='-' || event.key==='−') {
      event.preventDefault();updateFont(fontSize+(larger?1:-1));return;
    }
    if (event.shiftKey) return;
    const formulaScroller = event.target.closest('[data-formula],.equation');
    if (formulaScroller && formulaScroller.scrollWidth > formulaScroller.clientWidth + 1 &&
      (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) return;
    if ((event.key === 'ArrowUp' || event.key === 'ArrowDown') && stepSentence(event.key === 'ArrowUp' ? -1 : 1)) {
      event.preventDefault();return;
    }
    if (['ArrowLeft','ArrowRight'].includes(event.key)) {event.preventDefault();turn(event.key==='ArrowRight'?1:-1)}
  });
  // Clicking a line on the right-hand page makes that exact line the return position.
  spread.addEventListener('click',event=>{
    if (event.target.closest('a,button,input,textarea,select')) return;
    if (window.getSelection()?.toString()) return;
    const el=event.target.closest('[data-ks-block]');if (!el) return;
    const hit=caretAt(event.clientX,event.clientY);
    if (!hit || !el.contains(hit[0])) return;
    const base=Number(el.dataset.ksOffset);
    const offset=Math.min(Math.max(0,el.textContent.length-1),offsetWithin(el,...hit));
    const point={block:Number(el.dataset.ksBlock),offset:base+offset};
    if (following) {
      const index=sentenceAt(point);
      if (index<0 || event.target.closest('img,svg,math,[data-formula],mjx-container,.katex,canvas,video,iframe,table,pre')) return;
      currentSentence=index;
    }
    anchor=point;
    if (!event.target.closest(protectedContent + ',.formula,.equation') && ruler.pin(point)) rememberPin();
    if (following) {renderFollow();rememberPin()}
  });
  let gesture;
  spread.addEventListener('touchstart',e=>{
    if (e.target.closest('.ks-ruler-handle')) {gesture=null;return}
    const scroller=e.target.closest('pre,table,.equation,.formula,.katex-display,[data-formula]');
    gesture=e.touches.length===1 && !(scroller && scroller.scrollWidth>scroller.clientWidth+1)
      ? [e.touches[0].clientX,e.touches[0].clientY] : null;
  },{passive:true});
  spread.addEventListener('touchend',e=>{
    if (!gesture) return;
    const dx=e.changedTouches[0].clientX-gesture[0],dy=e.changedTouches[0].clientY-gesture[1];
    gesture=null;
    if (Math.abs(dx)>45 && Math.abs(dx)>Math.abs(dy)*1.6) turn(dx<0?1:-1);
  },{passive:true});
  spread.addEventListener('touchcancel',()=>{gesture=null});
  reader.addEventListener('load',event=>{
    const url=event.target.currentSrc;
    if (url && !loadedMedia.has(url)) {loadedMedia.add(url);queueLayout()}
  },true);
  // A long figure may scroll inside a page without changing the book's dimensions.
  new ResizeObserver(queueLayout).observe(pageBody, {box:'border-box'});
  compact.addEventListener('change',queueLayout);
  window.addEventListener('storage', event => {
    if (event.key === fontPreference || event.key === null) updateFont(savedFontSize(), false);
  });
  updateFont(savedFontSize(), false);
  if (new URLSearchParams(location.search).get('reader') === '1') {
    document.addEventListener('DOMContentLoaded', () => {
      if (!document.querySelector('#sample-library[open]')) requestAnimationFrame(openReader);
    }, {once: true});
  }
})();
