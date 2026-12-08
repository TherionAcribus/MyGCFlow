// Aperçu de la mise en avant d'une catégorie d'étapes (PF donnés, DNF) dans
// Style › Points de /parcours : une pastille numérotée, son halo, son
// symbole et l'effet à l'arrivée rejoué en boucle — mêmes fonctions pures
// que le plan et la lecture (parcours_style.mjs), dessinées au canevas 2D.
//
// L'animation ne tourne que tant que le canevas est à l'écran
// (IntersectionObserver) et hors réduction des animations du système (image
// fixe, effet à mi-course pour les effets qui ne transforment pas la
// pastille).
import {
    EMPHASIS_SYMBOLS,
    SPARKLE_GLYPH,
    emphasisBadge,
    emphasisEffect,
    emphasisHalo,
    hexToRgba,
    paintTextColor,
    stopPaint,
} from './parcours_style.mjs';

const QUANTUM_MS = 100;
// Pause entre deux passages de l'effet, en quanta.
const LOOP_PAUSE_Q = 8;
const FONT = 'system-ui, sans-serif';

// deps : { getStyle, renderTheme, reducedMotion }
export function createEmphasisPreview(canvas, kind, deps) {
    const ctx = canvas.getContext('2d');
    let raf = 0;
    let started = 0;
    let visible = false;
    let frames = 0;

    function entryOf(style) {
        return style.emphasis[kind];
    }

    function reduced() {
        return !!deps.reducedMotion?.();
    }

    function draw(elapsedQ) {
        const style = deps.getStyle();
        const entry = entryOf(style);
        const themed = style.render === deps.renderTheme;
        const width = canvas.clientWidth || canvas.width;
        const height = canvas.clientHeight || canvas.height;
        const ratio = window.devicePixelRatio || 1;
        if (canvas.width !== Math.round(width * ratio)) canvas.width = Math.round(width * ratio);
        if (canvas.height !== Math.round(height * ratio)) canvas.height = Math.round(height * ratio);
        ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
        ctx.clearRect(0, 0, width, height);
        const grow = themed ? 1 : 1 + (entry.grow || 0) / 100;
        const radius = style.size * grow;
        const fx = emphasisEffect(elapsedQ, radius, entry);
        const cx = width / 2 + (fx?.shiftX || 0);
        // Pastille un peu basse : l'envol monte.
        const cy = height * 0.58;
        const r = radius * (fx?.scale || 1);

        const halo = emphasisHalo(entry.halo, r);
        if (halo) {
            ctx.beginPath();
            ctx.arc(cx, cy, halo.radius, 0, 2 * Math.PI);
            if (halo.fillAlpha) {
                ctx.fillStyle = hexToRgba(entry.color, halo.fillAlpha);
                ctx.fill();
            }
            ctx.lineWidth = halo.width;
            ctx.strokeStyle = hexToRgba(entry.color, halo.strokeAlpha);
            ctx.stroke();
        }

        // Pastille : couleur d'une trouvaille (PF) ou d'un DNF, selon le
        // coloriage du thème (creuse hors couleur par nature).
        const paint = stopPaint({ kind: kind === 'dnf' ? 'dnf' : 'find', type: 'Traditional Cache' }, style);
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, 2 * Math.PI);
        ctx.fillStyle = paint.hollow ? '#ffffff' : paint.fill;
        ctx.fill();
        ctx.lineWidth = paint.hollow ? 2.5 : 2;
        ctx.strokeStyle = paint.hollow ? paint.fill : '#ffffff';
        ctx.stroke();
        if (style.numbers !== 'none') {
            ctx.fillStyle = paintTextColor(paint);
            ctx.font = `600 ${Math.max(6, Math.round(r))}px ${FONT}`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText('1', cx, cy + 0.5);
        }

        if (entry.mark) {
            const { radius: br, offset } = emphasisBadge(r, 0);
            const bx = cx + offset[0];
            const by = cy - offset[1];
            ctx.beginPath();
            ctx.arc(bx, by, br, 0, 2 * Math.PI);
            ctx.fillStyle = '#ffffff';
            ctx.fill();
            ctx.lineWidth = 1.5;
            ctx.strokeStyle = entry.color;
            ctx.stroke();
            ctx.fillStyle = entry.color;
            ctx.font = `700 ${Math.max(8, Math.round(br * 1.4))}px ${FONT}`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(EMPHASIS_SYMBOLS[entry.symbol] || EMPHASIS_SYMBOLS.heart, bx, by + 0.5);
        }

        if (!fx) return;
        for (const ring of fx.rings) {
            ctx.beginPath();
            ctx.arc(cx, cy, ring.radius, 0, 2 * Math.PI);
            ctx.lineWidth = ring.width;
            ctx.strokeStyle = hexToRgba(entry.color, ring.alpha);
            ctx.stroke();
        }
        const glyph = entry.effect === 'sparkle' ? SPARKLE_GLYPH : (EMPHASIS_SYMBOLS[entry.symbol] || EMPHASIS_SYMBOLS.heart);
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        for (const particle of fx.particles) {
            ctx.font = `${Math.round(16 * particle.scale)}px ${FONT}`;
            ctx.lineWidth = 2;
            ctx.strokeStyle = `rgba(255, 255, 255, ${particle.alpha})`;
            ctx.strokeText(glyph, cx + particle.dx, cy + particle.dy);
            ctx.fillStyle = hexToRgba(entry.color, particle.alpha);
            ctx.fillText(glyph, cx + particle.dx, cy + particle.dy);
        }
    }

    function loop(now) {
        raf = 0;
        if (!visible) return;
        const entry = entryOf(deps.getStyle());
        const period = (entry.duration + LOOP_PAUSE_Q) * QUANTUM_MS;
        if (!started) started = now;
        draw(((now - started) % period) / QUANTUM_MS);
        frames++;
        raf = requestAnimationFrame(loop);
    }

    function stop() {
        if (raf) cancelAnimationFrame(raf);
        raf = 0;
    }

    // Image fixe (réduction des animations, effet absent, canevas caché) ou
    // boucle animée.
    function refresh() {
        stop();
        const entry = entryOf(deps.getStyle());
        const animated = visible && !reduced() && entry.effect !== 'none';
        if (!animated) {
            draw(0);
            return;
        }
        started = 0;
        raf = requestAnimationFrame(loop);
    }

    if (typeof IntersectionObserver === 'function') {
        new IntersectionObserver((entries) => {
            visible = entries.some((e) => e.isIntersecting);
            refresh();
        }).observe(canvas);
    } else {
        visible = true;
    }
    refresh();

    return {
        refresh,
        snapshot: () => ({ kind, animating: !!raf, frames }),
    };
}
