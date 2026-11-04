import type { FlowLink, InfluenceLink, LayerCell, World } from '@systems-lens/engine';
import { useMemo, useRef, type PointerEvent } from 'react';
import type { Point, Positions } from './layout';
import { DIM_OPACITY, FORESIGHT_HORIZON, LINK, SIZE_TRANSITION, STATUS_COLOUR, STATUS_GLYPH, linkWidth, nodeRadius } from './style';

export interface Highlight {
  nodes: Set<string>;
  links: Set<string>;
}

interface Props {
  world: World;
  cells: Map<string, LayerCell>;
  positions: Positions;
  /** Seconds until the soonest issue on each node, for the foresight ring. */
  foresight: Map<string, number>;
  selected: string | null;
  highlight: Highlight | null;
  showInfluences: boolean;
  onSelect: (id: string | null) => void;
  onMove: (id: string, to: Point) => void;
}

export function MapView({ world, cells, positions, foresight, selected, highlight, showInfluences, onSelect, onMove }: Props) {
  const svg = useRef<SVGSVGElement>(null);
  const drag = useRef<{ id: string; moved: boolean } | null>(null);

  const viewBox = useMemo(() => {
    const pts = Object.values(positions);
    if (pts.length === 0) return '-400 -300 800 600';
    const pad = 90;
    const xs = pts.map((p) => p.x);
    const ys = pts.map((p) => p.y);
    const minX = Math.min(...xs) - pad;
    const minY = Math.min(...ys) - pad;
    return `${minX} ${minY} ${Math.max(...xs) + pad - minX} ${Math.max(...ys) + pad - minY}`;
    // Recomputed only when the set of nodes changes, so dragging doesn't make the view jump.
  }, [Object.keys(positions).join('|')]);

  const toSvg = (e: PointerEvent): Point => {
    const m = svg.current?.getScreenCTM();
    if (!m) return { x: 0, y: 0 };
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
    return { x: p.x, y: p.y };
  };

  const byId = new Map(world.nodes.map((n) => [n.id, n]));
  const radius = (id: string) => {
    const n = byId.get(id);
    return n ? nodeRadius(cells.get(id)?.intensity, n.status) : 10;
  };
  const faded = (inTrail: boolean) => (highlight && !inTrail ? DIM_OPACITY : 1);

  const flows = world.links.filter((l): l is FlowLink => l.kind === 'flow');
  const influences = world.links.filter(
    (l): l is InfluenceLink => l.kind === 'influence' && (showInfluences || l.from === selected || l.to === selected),
  );

  return (
    <svg
      ref={svg}
      className="map"
      viewBox={viewBox}
      onPointerMove={(e) => {
        if (!drag.current) return;
        drag.current.moved = true;
        onMove(drag.current.id, toSvg(e));
      }}
      onPointerUp={() => {
        if (drag.current && !drag.current.moved) onSelect(drag.current.id);
        drag.current = null;
      }}
      onPointerDown={(e) => {
        if (e.target === svg.current) onSelect(null);
      }}
    >
      {flows.map((l) => {
        const a = positions[l.from];
        const b = positions[l.to];
        if (!a || !b) return null;
        const [p, q] = trim(a, b, radius(l.from) + 2, radius(l.to) + 2);
        const access = l.capacity <= 0;
        const width = linkWidth(l.capacity);
        const share = l.effectiveCapacity > 0 ? Math.min(1, l.rate / l.effectiveCapacity) : 0;
        const inTrail = highlight?.links.has(l.id) ?? false;
        const phase = (world.time * l.rate * LINK.particleSpeed) % LINK.particleCycle;
        return (
          <g key={l.id} opacity={faded(inTrail)}>
            {access ? (
              <line {...line(p, q)} className="link-access" />
            ) : (
              <>
                <line {...line(p, q)} className={inTrail ? 'link-casing trail' : 'link-casing'} strokeWidth={width} />
                {share > 0 && <line {...line(p, q)} className="link-fill" strokeWidth={Math.max(1.5, width * share)} />}
                {l.rate > 0 && (
                  <line
                    {...line(p, q)}
                    className="link-particles"
                    strokeWidth={Math.max(2, width * 0.45)}
                    strokeDasharray={LINK.particleDash}
                    strokeDashoffset={-phase}
                  />
                )}
              </>
            )}
          </g>
        );
      })}

      {influences.map((l) => {
        const a = positions[l.from];
        const target = byId.has(l.to) ? l.to : flows.find((f) => f.id === l.to)?.to;
        const b = target ? positions[target] : undefined;
        if (!a || !b || !target) return null;
        const inTrail = highlight?.links.has(l.id) ?? false;
        const className = inTrail ? 'influence trail' : 'influence';
        if (l.from === target) {
          const r = radius(l.from);
          return <circle key={l.id} cx={a.x + r * 0.7} cy={a.y - r * 0.7} r={r * 0.55} className={className} opacity={faded(inTrail)} />;
        }
        const [p, q] = trim(a, b, radius(l.from) + 4, radius(target) + 6);
        return <line key={l.id} {...line(p, q)} className={className} opacity={faded(inTrail)} markerEnd="url(#arrow)" />;
      })}

      {world.nodes.map((n) => {
        const at = positions[n.id];
        if (!at) return null;
        const cell = cells.get(n.id);
        const r = radius(n.id);
        const inTrail = (highlight?.nodes.has(n.id) ?? false) || n.id === selected;
        const eta = foresight.get(n.id);
        const label = typeof n.attrs.label === 'string' ? n.attrs.label : n.id;
        return (
          <g
            key={n.id}
            className={`node node-${n.status}${n.id === selected ? ' selected' : ''}`}
            transform={`translate(${at.x} ${at.y})`}
            opacity={faded(inTrail)}
            onPointerDown={(e) => {
              e.stopPropagation();
              (e.currentTarget.ownerSVGElement ?? e.currentTarget).setPointerCapture?.(e.pointerId);
              drag.current = { id: n.id, moved: false };
            }}
          >
            {eta !== undefined && eta < FORESIGHT_HORIZON && <ForesightRing r={r + 6} closed={1 - eta / FORESIGHT_HORIZON} />}
            {/* Drawn at radius 1 and scaled, so size changes animate smoothly (CSS can't reliably animate `r`). */}
            <g style={{ transform: `scale(${r})`, transition: `transform ${SIZE_TRANSITION}` }}>
              <circle r={1} fill={cell?.colour ?? STATUS_COLOUR[n.status]} className="node-body" vectorEffect="non-scaling-stroke" />
              {STATUS_GLYPH[n.status] && (
                <text className="glyph" dy="0.35em" fontSize={0.9}>
                  {STATUS_GLYPH[n.status]}
                </text>
              )}
            </g>
            <g style={{ transform: `translateY(${r}px)`, transition: `transform ${SIZE_TRANSITION}` }}>
              <text className="label" y={15}>
                {label}
              </text>
              {cell?.label && (
                <text className="sublabel" y={28}>
                  {cell.label}
                </text>
              )}
            </g>
          </g>
        );
      })}

      <defs>
        <marker id="arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
          <path d="M0,0 L10,5 L0,10 z" className="arrowhead" />
        </marker>
      </defs>
    </svg>
  );
}

/** A ring that closes clockwise from the top as an issue approaches. */
function ForesightRing({ r, closed }: { r: number; closed: number }) {
  const c = 2 * Math.PI * r;
  const f = Math.max(0.02, Math.min(1, closed));
  return (
    <>
      <circle r={r} className="foresight-track" />
      <circle r={r} className="foresight" strokeDasharray={`${c * f} ${c}`} transform="rotate(-90)" />
    </>
  );
}

function trim(a: Point, b: Point, ra: number, rb: number): [Point, Point] {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const d = Math.hypot(dx, dy) || 1;
  return [
    { x: a.x + (dx / d) * ra, y: a.y + (dy / d) * ra },
    { x: b.x - (dx / d) * rb, y: b.y - (dy / d) * rb },
  ];
}

function line(p: Point, q: Point) {
  return { x1: p.x, y1: p.y, x2: q.x, y2: q.y };
}
