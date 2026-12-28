import { extractionPose, projectBook, type Point } from './book3d';

const coords = ({ x, y }: Point) => x + ',' + y;
const paths = (lines: Point[][]) => lines.map((line) => 'M' + line.map(coords).join('L')).join('');

export function mountExtraction(stage: HTMLElement, reduced: MediaQueryList) {
  const scene = stage.querySelector<HTMLElement>('.shelf-scene')!;
  const hud = stage.querySelector<HTMLElement>('.volume-hud')!;
  const svg = stage.querySelector<SVGSVGElement>('.book-overlay')!;
  const polygons = [...svg.querySelectorAll('polygon')];
  const shadow = svg.querySelector('ellipse')!;
  const coverMask = svg.querySelector('#exposed-cover path')!;
  const pageMask = svg.querySelector('#page-edges path')!;
  const block = svg.querySelector('.paper-block')!;
  const bindingLight = svg.querySelector('.binding-light')!;
  const coverLight = svg.querySelector('.cover-light')!;
  const thread = svg.querySelector('.extracted-thread')!;
  const pages = svg.querySelector('.extracted-pages')!;
  const label = svg.querySelector('.extracted-label')!;
  const spineTitle = svg.querySelector('text.spine-title')!;
  const coverTitle = svg.querySelector('text.cover-title')!;
  const dot = stage.querySelector('.shelf-leader circle')!;
  const leader = stage.querySelector('.shelf-leader path')!;

  function lift(book: HTMLAnchorElement) {
    const spine = book.querySelector<SVGSVGElement>('.shelf-spine')!;
    const front = spine.querySelector<SVGRectElement>('.book-face--front');
    const viewBox = spine.viewBox.baseVal;
    const width = front ? Number(front.getAttribute('width')) || viewBox.width : viewBox.width;
    const height = front?.height.baseVal.value ?? viewBox.height;
    const size = {
      width, height, depth: height * 0.68,
      shelfOffset: { x: viewBox.width - width, y: viewBox.height - height },
    };
    const title = spine.querySelector('text')!;
    const font = Number(title.getAttribute('font-size'));
    spineTitle.textContent = coverTitle.textContent = title.textContent;
    spineTitle.setAttribute('font-size', String(font));
    const titleUnits = title.getComputedTextLength() / font;
    coverTitle.setAttribute('font-size', String(Math.min(height * 0.074, (height * 0.71) / titleUnits)));
    svg.dataset.tone = book.dataset.tone;
    svg.removeAttribute('data-hidden');
    const lean = parseFloat(book.style.getPropertyValue('--tilt'));
    const neighbors = [book.previousElementSibling, book.nextElementSibling].filter(
      (el, index): el is HTMLElement => {
        if (!(el instanceof HTMLElement) || !el.matches('.shelf-book')) return false;
        if (book.hasAttribute(index ? 'data-brace-right' : 'data-brace-left')) return true;
        // Don't pull a book away from a wall, bookend or dependent volume.
        return (
          book.dataset.tilt === 'none' &&
          el.dataset.tilt === 'none' &&
          !el.hasAttribute('data-brace-left') &&
          !el.hasAttribute('data-brace-right')
        );
      },
    );
    book.classList.add('is-empty');
    return { book, spine, size, lean, neighbors };
  }

  let active: ReturnType<typeof lift> | null = null;
  let wanted: HTMLAnchorElement | null = null;
  let t = 0;
  let frame = 0;
  let last = 0;
  const tilt = { x: 0, y: 0 };
  const target = { x: 0, y: 0 };

  function paint(item: ReturnType<typeof lift>) {
    const { book, spine, size, lean, neighbors } = item;
    const box = stage.getBoundingClientRect();
    const matrix = spine.getScreenCTM();
    if (!matrix) return;
    const center = new DOMPoint(size.width / 2, spine.viewBox.baseVal.height - size.height / 2).matrixTransform(matrix);
    const anchor = {
      x: center.x - box.left,
      y: center.y - box.top,
      lean,
      scale: Math.hypot(matrix.a, matrix.c),
    };
    const panel = hud.getBoundingClientRect();
    const below = panel.width > box.width / 2;
    const endX = panel.left - box.left,
      endY = panel.top - box.top;
    const height = below
      ? Math.min(box.height * 0.38, box.width * 0.86)
      : Math.min(box.height * 0.55, box.width * 0.355);
    const focus = {
      x: below ? box.width / 2 : hud.offsetLeft - height * 0.5 - 32,
      y: box.height * (below ? 0.245 : 0.49),
      height,
    };
    const pose = extractionPose(t, size, anchor, focus, tilt);
    const model = projectBook(size, pose);
    scene.style.setProperty('--turn', String(pose.turn));
    svg.style.setProperty('--shade', pose.pull * 100 + '%');
    const { left, top, right, bottom } = model.bounds;
    // Cast onto the plane below the book, following the projected lower edges.
    const lift = .35 * pose.pull + .65 * pose.turn;
    const [a, b, c, d] = model.base;
    const slope = Math.atan2(b.y-a.y + c.y-d.y, b.x-a.x + c.x-d.x);
    const cx = (a.x+b.x+c.x+d.x)/4;
    shadow.setAttribute('transform',
      `translate(${cx + 10*lift} ${bottom + 2 + 18*lift}) rotate(${slope * 180 / Math.PI})`);
    shadow.setAttribute('rx', String((right-left)*(.56+.27*lift)));
    shadow.setAttribute('ry', String(4+(bottom-top)*.065*lift));
    shadow.style.filter = `blur(${.5 + lift*6}px)`;
    shadow.setAttribute('opacity', String(1-.42*lift));
    polygons.forEach((el, i) => {
      const face = model.faces[i];
      el.dataset.side = face?.side ?? '';
      el.setAttribute('points', face ? face.points.map(coords).join(' ') : '');
    });
    pageMask.setAttribute('d', model.faces
      .filter(f => f.side === 'top' || f.side === 'fore')
      .map(f => paths([f.points])+'Z').join(''));
    block.setAttribute('d', model.blocks.map(points => paths([points])+'Z').join(''));
    for (const [side, el] of [['spine', bindingLight], ['cover', coverLight]] as const) {
      const face = model.faces.find(f => f.side === side);
      el.setAttribute('d', face ? paths([face.points])+'Z' : '');
    }
    thread.setAttribute('d', paths(model.thread));
    pages.setAttribute('d', paths(model.pages));
    const cover = model.faces.find((f) => f.side === 'cover');
    coverMask.setAttribute('d', cover ? paths([cover.points]) + 'Z' : '');
    label.setAttribute('d', paths(model.label));
    function title(el: Element, basis: number[] | null) {
      el.setAttribute('visibility', basis ? 'visible' : 'hidden');
      if (basis) el.setAttribute('transform', 'matrix(' + basis.join(' ') + ')');
    }
    title(spineTitle, model.spineTitle);
    title(coverTitle, model.coverTitle);
    // A damped release of pressure into the vacated slot. No accumulating offsets.
    const kick = Math.max(0, t - 0.08);
    const settle = 4 * Math.sin(14 * kick) ** 2 * Math.exp(-7 * kick) * (1 - t);
    book.style.setProperty('--settle', settle + 'px');
    for (const el of neighbors) {
      el.style.translate = (el === book.previousElementSibling ? settle : -settle) + 'px';
    }
    if (!hud.hidden) {
      const { x, y } = below ? model.bottomAnchor : model.sideAnchor;
      dot.setAttribute('cx', String(x));
      dot.setAttribute('cy', String(y));
      leader.setAttribute(
        'd',
        below ? `M${x} ${y} V${endY}` : `M${x} ${y} H${endX - 22} L${endX} ${endY + 24}`,
      );
    }
  }

  // A single reversible clock owns both twins. Only the latest request survives a return.
  function tick(now: number) {
    frame = 0;
    const dt = Math.max(0, Math.min(now - last, 64));
    last = now;
    const snap = reduced.matches;
    if (active && wanted !== active.book) {
      t = snap ? 0 : Math.max(0, t - dt / 760);
      if (!t || active.book.closest('[hidden]')) {
        active.book.classList.remove('is-empty');
        active.book.style.removeProperty('--settle');
        for (const el of active.neighbors) el.style.removeProperty('translate');
        svg.setAttribute('data-hidden', '');
        scene.style.setProperty('--turn', '0');
        t = 0;
        active = null;
      }
    }
    if (!active && wanted) active = lift(wanted);
    if (!active) {
      hud.hidden = true;
      return;
    }
    if (active.book === wanted) t = snap ? 1 : Math.min(1, t + dt / 1020);
    let moving = t !== 1 || active.book !== wanted;
    for (const axis of ['x', 'y'] as const) {
      const goal = snap ? 0 : target[axis];
      tilt[axis] += (goal - tilt[axis]) * (1 - Math.exp(-dt / 95));
      if (snap || Math.abs(goal - tilt[axis]) < 0.005) tilt[axis] = goal;
      else moving = true;
    }
    paint(active);
    if (moving || hud.getAnimations().length) frame = requestAnimationFrame(tick);
  }

  function refresh() {
    if (frame || (!active && !wanted)) return;
    last = performance.now();
    frame = requestAnimationFrame(tick);
  }
  stage.addEventListener('pointermove', (e) => {
    if (!wanted || e.pointerType !== 'mouse' || reduced.matches) return;
    const box = stage.getBoundingClientRect();
    target.x = 8 * ((e.clientX - box.left) / box.width - 0.5);
    target.y = 8 * ((e.clientY - box.top) / box.height - 0.5);
    refresh();
  });
  stage.addEventListener('pointerleave', () => {
    target.x = target.y = 0;
    refresh();
  });
  reduced.addEventListener('change', refresh);
  new ResizeObserver(refresh).observe(hud);
  return {
    refresh,
    select(book: HTMLAnchorElement | null) {
      wanted = book;
      target.x = target.y = 0;
      refresh();
    },
  };
}
