import { previewFonts } from './preview-fonts';
import { loadMarkdownStyles } from '../../scripts/markdown-resources';
import { EditorState, EditorSelection, Prec } from '@codemirror/state';
import { EditorView, keymap, drawSelection, highlightActiveLine, lineNumbers } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, isolateHistory, undo } from '@codemirror/commands';
import { markdown } from '@codemirror/lang-markdown';
import { languages } from '@codemirror/language-data';
import { syntaxHighlighting, HighlightStyle, bracketMatching } from '@codemirror/language';
import { tags } from '@lezer/highlight';
import { commands, countText, findTrigger, imageMarkdown, makeCommand, searchPosts, templateInsertion, wikiLink, writingTemplates, type PublishedPost, type StudioCommand, type WritingTemplate } from './studio-logic';

const studioHighlight = HighlightStyle.define([
  { tag: [tags.heading, tags.strong], color: 'var(--accent-ink)', fontWeight: 'bold' },
  { tag: tags.emphasis, fontStyle: 'italic' },
  { tag: [tags.link, tags.url], color: 'var(--accent-ink)', textDecoration: 'underline' },
  { tag: [tags.monospace, tags.string, tags.number], color: 'var(--ink-2)' },
  { tag: [tags.meta, tags.processingInstruction, tags.comment], color: 'var(--ink-3)' }
]);

function mountStudio(root: HTMLElement) {
  if (root.dataset.mounted) return;
  const body = root.querySelector<HTMLTextAreaElement>('[data-body]')!;
  const host = root.querySelector<HTMLElement>('[data-studio-editor]')!;
  const box = root.querySelector<HTMLElement>('[data-preview-box]')!;
  const status = root.querySelector<HTMLElement>('[data-form-status]')!;
  const menu = root.querySelector<HTMLElement>('[data-studio-menu]')!;
  const upload = root.querySelector<HTMLInputElement>('[data-upload]')!;
  const count = root.querySelector<HTMLElement>('[data-studio-count]')!;
  const templates = root.querySelector<HTMLDetailsElement>('[data-studio-templates]')!;
  const undoTemplate = root.querySelector<HTMLButtonElement>('[data-studio-template-undo]')!;
  const templateStatus = root.querySelector<HTMLElement>('[data-studio-template-status]')!;
  let mode = 'source', previewTimer = 0, request: AbortController | undefined;
  let posts: PublishedPost[] | undefined, loadingPosts = false;
  let composing = false, writing = false, syncing = false, focusMode = false, typewriter = false;
  const uploadAnchors = new Set<{ pos: number }>();
  let choices: { label: string; run: () => void }[] = [], active = 0;
  let view: EditorView;

  let countTimer = 0;
  function queueCount() {
    window.clearTimeout(countTimer);
    countTimer = window.setTimeout(updateCount, 140);
  }
  function updateCount() {
    const stats = countText(body.value);
    count.textContent = `${stats.count} 字 · 约 ${stats.minutes} 分钟`;
  }
  function schedulePreview(immediate = false) {
    window.clearTimeout(previewTimer);
    request?.abort();
    if (mode === 'source' && !immediate) return;
    previewTimer = window.setTimeout(async () => {
      const controller = new AbortController();
      request = controller;
      const source = body.value;
      try {
        const response = await fetch('/api/admin/preview/', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ markdown: source }), signal: controller.signal
        });
        const data = await response.json() as { html?: string; error?: string };
        if (controller.signal.aborted || source !== body.value) return;
        if (!response.ok || typeof data.html !== 'string') throw new Error(data.error || '预览失败');
        await Promise.all([
          previewFonts(),
          loadMarkdownStyles(data.html),
        ]);
        if (controller.signal.aborted || source !== body.value) return;
        box.innerHTML = data.html;
        document.dispatchEvent(new CustomEvent('rainy:preview', { detail: box }));
        status.textContent = '';
      } catch (error) {
        if (!controller.signal.aborted) status.textContent = error instanceof Error ? error.message : '预览失败';
      }
    }, immediate ? 0 : 500);
  }
  function replace(from: number, to: number, text: string, start = text.length, end = start) {
    if (mode === 'preview') root.querySelector<HTMLButtonElement>('[data-studio-mode="source"]')!.click();
    view.dispatch({ changes: { from, to, insert: text }, selection: EditorSelection.range(from + start, from + end), scrollIntoView: true });
    view.focus();
  }
  function insert(text: string) {
    const { from, to } = view.state.selection.main;
    replace(from, to, text);
  }
  function command(name: StudioCommand) {
    const { from, to } = view.state.selection.main;
    const line = view.state.doc.lineAt(from);
    const result = makeCommand(name, view.state.sliceDoc(from, to), from === line.from);
    replace(from, to, result.text, result.start, result.end);
  }
  function closeMenu() { menu.hidden = true; choices = []; }
  function paintMenu() {
    menu.replaceChildren();
    menu.hidden = choices.length === 0;
    if (choices.length) requestAnimationFrame(() => {
      if (menu.hidden) return;
      const anchor = view.coordsAtPos(view.state.selection.main.head);
      if (!anchor) return;
      const pane = host.getBoundingClientRect();
      menu.style.left = Math.max(4,Math.min(anchor.left - pane.left, pane.width - menu.offsetWidth - 6))+'px';
      const below = anchor.bottom + 5;
      menu.style.top = Math.max(0, (below + menu.offsetHeight <= Math.min(pane.bottom,innerHeight)
        ? below : anchor.top - menu.offsetHeight - 5) - pane.top)+'px';
      const chosen = menu.querySelector<HTMLElement>('.is-active');
      if (chosen) {
        if (chosen.offsetTop < menu.scrollTop) menu.scrollTop = chosen.offsetTop;
        if (chosen.offsetTop + chosen.offsetHeight > menu.scrollTop + menu.clientHeight) {
          menu.scrollTop = chosen.offsetTop + chosen.offsetHeight - menu.clientHeight;
        }
      }
    });
    choices.forEach((choice, index) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = choice.label;
      button.className = index === active ? 'is-active' : '';
      button.addEventListener('mousedown', event => event.preventDefault());
      button.addEventListener('click', choice.run);
      menu.append(button);
    });
  }
  function refreshMenu() {
    if (composing || !view.hasFocus || !view.state.selection.main.empty) { closeMenu(); return; }
    const cursor = view.state.selection.main.head;
    // 菜单只识别当前行。移动光标时避免序列化整篇文章。
    const line = view.state.doc.lineAt(cursor);
    const trigger = findTrigger(line.text, cursor - line.from);
    if (!trigger) { closeMenu(); return; }
    trigger.from += line.from;
    if (trigger.kind === 'wiki' && !posts) {
      closeMenu();
      if (!loadingPosts) {
        loadingPosts = true;
        fetch('/posts.json', { cache: 'no-cache' }).then(r => {
          if (!r.ok) throw new Error();
          return r.json();
        }).then((data: { posts: PublishedPost[] }) => {
          posts = Array.isArray(data.posts) ? data.posts : [];
          refreshMenu();
        }).catch(() => { status.textContent = '无法加载公开文章'; }).finally(() => { loadingPosts = false; });
      }
      return;
    }
    if (trigger.kind === 'slash') {
      choices = (Object.keys(commands) as StudioCommand[]).filter(k => commands[k].label.includes(trigger.query) || k.includes(trigger.query.toLowerCase())).map(k => ({
        label: commands[k].label,
        run: () => {
          const result = makeCommand(k, '', true);
          replace(trigger.from, cursor, result.text, result.start, result.end);
          closeMenu();
        }
      }));
    } else {
      choices = searchPosts(posts ?? [], trigger.query).map(post => ({
        label: [post.title, post.series && post.series + ' 第' + post.volume + '卷', post.id].filter(Boolean).join(' · '),
        run: () => { replace(trigger.from, cursor, wikiLink(post)); closeMenu(); }
      }));
    }
    active = 0;
    paintMenu();
  }
  const menuKeys = Prec.highest(keymap.of([
    { key: 'ArrowDown', run: () => { if (!choices.length) return false; active = (active + 1) % choices.length; paintMenu(); return true; } },
    { key: 'ArrowUp', run: () => { if (!choices.length) return false; active = (active + choices.length - 1) % choices.length; paintMenu(); return true; } },
    { key: 'Enter', run: () => { if (!choices.length || composing) return false; choices[active].run(); return true; } },
    { key: 'Escape', run: () => { if (!choices.length) return false; closeMenu(); return true; } },
    ...(['bold', 'italic', 'link'] as const).map((name, i) => ({
      key: ['Mod-b', 'Mod-i', 'Mod-k'][i], run: () => { command(name); return true; }
    }))
  ]));
  async function sendFile(file: File) {
    if (!file.type.startsWith('image/')) { status.textContent = '请选择图片'; return; }
    if (file.size > 8 * 1024 * 1024) { status.textContent = '图片不能超过 8 MB'; return; }
    const data = new FormData();
    data.append('file', file);
    const anchor = { pos: view.state.selection.main.head };
    uploadAnchors.add(anchor);
    status.textContent = '正在上传…';
    try {
      const response = await fetch('/api/admin/upload/', { method: 'POST', body: data });
      const result = await response.json() as { url?: string; error?: string };
      if (!response.ok || !result.url) throw new Error(result.error || '上传失败');
      replace(anchor.pos, anchor.pos, imageMarkdown(file.name, result.url));
      status.textContent = '图片已插入';
    } catch (error) { status.textContent = error instanceof Error ? error.message : '上传失败'; }
    finally { uploadAnchors.delete(anchor); }
  }
  view = new EditorView({
    parent: host,
    state: EditorState.create({ doc: body.value, extensions: [
      menuKeys, history(), drawSelection(), lineNumbers(), highlightActiveLine(),
      markdown({ codeLanguages: languages }), syntaxHighlighting(studioHighlight), bracketMatching(),
      EditorView.lineWrapping, keymap.of([...defaultKeymap, ...historyKeymap]),
      EditorView.contentAttributes.of({ 'aria-label': '正文 Markdown', spellcheck: 'true' }),
      EditorView.domEventHandlers({
        compositionstart: () => { composing = true; closeMenu(); },
        compositionend: () => { composing = false; window.setTimeout(refreshMenu, 0); },
        blur: () => { window.setTimeout(() => { if (!view.hasFocus) closeMenu(); }, 120); },
        paste: event => {
          const files = Array.from(event.clipboardData?.files ?? []).filter(f => f.type.startsWith('image/'));
          if (!files.length) return false;
          event.preventDefault(); files.forEach(file => void sendFile(file)); return true;
        },
        drop: event => {
          const files = Array.from(event.dataTransfer?.files ?? []).filter(f => f.type.startsWith('image/'));
          if (!files.length) return false;
          event.preventDefault();
          const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
          if (pos !== null) view.dispatch({ selection: { anchor: pos } });
          files.forEach(file => void sendFile(file)); return true;
        }
      }),
      EditorView.updateListener.of(update => {
        if (update.docChanged) {
          undoTemplate.hidden = true;
          for (const anchor of uploadAnchors) anchor.pos = update.changes.mapPos(anchor.pos, 1);
        }
        if (update.docChanged && !writing) {
          body.value = update.state.doc.toString();
          syncing = true;
          try { body.dispatchEvent(new Event('input', { bubbles: true })); }
          finally { syncing = false; }
          queueCount(); schedulePreview();
        }
        if (update.docChanged || update.selectionSet || update.focusChanged) refreshMenu();
        if (typewriter && update.view.hasFocus && (update.docChanged || update.selectionSet)) {
          requestAnimationFrame(() => {
            if (typewriter && view.hasFocus) view.dispatch({ effects: EditorView.scrollIntoView(view.state.selection.main.head, { y: 'center' }) });
          });
        }
      })
    ] })
  });
  body.addEventListener('input', () => {
    if (syncing || body.value === view.state.doc.toString()) return;
    writing = true;
    try { view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: body.value } }); }
    finally { writing = false; }
    updateCount(); schedulePreview();
  });
  body.addEventListener('rainy:insert', event => {
    const text = (event as CustomEvent<unknown>).detail;
    if (typeof text === 'string') insert(text);
  });
  body.addEventListener('rainy:line', event => {
    event.preventDefault();
    if (mode === 'preview') root.querySelector<HTMLButtonElement>('[data-studio-mode="source"]')!.click();
    const line = Math.min(Math.max(Number((event as CustomEvent).detail) || 1, 1), view.state.doc.lines);
    view.dispatch({ selection: { anchor: view.state.doc.line(line).from }, scrollIntoView: true });
    view.focus();
  });
  templates.querySelectorAll<HTMLButtonElement>('[data-studio-template]').forEach(button => {
    button.addEventListener('click', () => {
      if (composing) return;
      const key = button.dataset.studioTemplate as WritingTemplate;
      const end = view.state.doc.length;
      const insertion = templateInsertion(view.state.sliceDoc(Math.max(0, end - 2)), key);
      if (mode === 'preview') root.querySelector<HTMLButtonElement>('[data-studio-mode="source"]')!.click();
      templates.open = false;
      view.dispatch({
        changes: { from: end, insert: insertion.text },
        selection: { anchor: end + insertion.cursor },
        annotations: isolateHistory.of('full'),
        scrollIntoView: true,
      });
      undoTemplate.hidden = false;
      templateStatus.textContent = '已插入' + writingTemplates[key].label + '模板。';
      view.focus();
    });
  });
  undoTemplate.addEventListener('click', () => {
    if (undoTemplate.hidden || !undo(view)) return;
    templateStatus.textContent = '已撤回模板。';
    if (mode === 'preview') root.querySelector<HTMLButtonElement>('[data-studio-mode="source"]')!.click();
    view.focus();
  });
  // 摘要失焦到模板按钮之间，浏览器可能短暂把焦点交回 body。等新的点击或焦点目标确定后再关闭。
  const closeOutside = (event: Event) => {
    if (templates.open && event.target instanceof Node && !templates.contains(event.target)) templates.open = false;
  };
  document.addEventListener('focusin', closeOutside);
  document.addEventListener('pointerdown', closeOutside);
  templates.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !templates.open) return;
    event.preventDefault();
    templates.open = false;
    templates.querySelector('summary')?.focus();
  });
  root.querySelectorAll<HTMLButtonElement>('[data-studio-command]').forEach(button =>
    button.addEventListener('click', () => command(button.dataset.studioCommand as StudioCommand)));
  root.querySelectorAll<HTMLButtonElement>('[data-studio-mode]').forEach(button =>
    button.addEventListener('click', () => {
      mode = button.dataset.studioMode!;
      root.dataset.mode = mode;
      host.parentElement!.hidden = mode === 'preview';
      box.hidden = mode === 'source';
      root.querySelectorAll<HTMLButtonElement>('[data-studio-mode]').forEach(b => b.setAttribute('aria-pressed', String(b === button)));
      if (mode !== 'source') schedulePreview(true);
      else { request?.abort(); window.clearTimeout(previewTimer); }
      if (mode !== 'preview') requestAnimationFrame(() => view.requestMeasure());
    }));
  root.querySelector('[data-preview]')!.addEventListener('click', () => {
    if (mode === 'source') root.querySelector<HTMLButtonElement>('[data-studio-mode="split"]')!.click();
    else schedulePreview(true);
  });
  root.querySelector('[data-studio-upload]')!.addEventListener('click', () => upload.click());
  upload.addEventListener('change', () => {
    const file = upload.files?.[0];
    if (file) void sendFile(file);
    upload.value = '';
  });
  root.querySelector('[data-studio-focus]')!.addEventListener('click', event => {
    focusMode = !focusMode;
    root.classList.toggle('is-focused', focusMode);
    document.body.classList.toggle('studio-open', focusMode);
    (event.currentTarget as HTMLElement).setAttribute('aria-pressed', String(focusMode));
    if (focusMode) view.focus();
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !event.defaultPrevented && focusMode && !composing && !document.querySelector('dialog[open]')) root.querySelector<HTMLButtonElement>('[data-studio-focus]')!.click();
  });
  root.querySelector('[data-studio-typewriter]')!.addEventListener('click', event => {
    typewriter = !typewriter;
    root.classList.toggle('is-typewriter', typewriter);
    (event.currentTarget as HTMLElement).setAttribute('aria-pressed', String(typewriter));
    view.dispatch({ effects: EditorView.scrollIntoView(view.state.selection.main.head, { y: typewriter ? 'center' : 'nearest' }) });
    view.focus();
  });
  root.dataset.mode = 'source';
  root.dataset.mounted = 'true';
  host.hidden = false;
  body.hidden = true;
  root.querySelector<HTMLElement>('[data-studio-tools]')!.hidden = false;
  requestAnimationFrame(() => view.requestMeasure());
  updateCount();
}
document.querySelectorAll<HTMLElement>('[data-studio]').forEach(root => {
  try { mountStudio(root); } catch (error) { console.error('Markdown 编辑器初始化失败', error); }
});
