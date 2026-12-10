import { RefObject, useEffect, useState } from 'react';
import './collab-pulse.css';
import { CollabLaneStatus, useInChatCollabStore } from './store';

interface PulseEdge {
  id: string;
  path: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: string;
  status: CollabLaneStatus;
  focused: boolean;
}

interface CollabPulseOverlayProps {
  containerRef: RefObject<HTMLElement | null>;
}

/**
 * Draws smooth animated SVG pulse Bezier connectors from each center task item
 * (`[data-collab-task-id]`) to its exact 1-to-1 swimlane flow card on the right
 * (`[data-collab-lane-id]`) once collaboration formally starts.
 */
export function CollabPulseOverlay({ containerRef }: CollabPulseOverlayProps) {
  const open = useInChatCollabStore((s) => s.open);
  const phase = useInChatCollabStore((s) => s.phase);
  const lanes = useInChatCollabStore((s) => s.lanes);
  const focusedLaneId = useInChatCollabStore((s) => s.focusedLaneId);
  const layoutTick = useInChatCollabStore((s) => s.layoutTick);

  const [edges, setEdges] = useState<PulseEdge[]>([]);
  const [size, setSize] = useState({ width: 0, height: 0 });

  const active =
    open &&
    phase === 'running' &&
    lanes.some((lane) => lane.status === 'running');

  useEffect(() => {
    if (!active) {
      setEdges([]);
      return;
    }

    let rafId = 0;

    const measure = () => {
      const root = containerRef.current;
      if (!root) return;
      const rootRect = root.getBoundingClientRect();
      setSize({ width: rootRect.width, height: rootRect.height });

      const nextEdges: PulseEdge[] = [];
      for (const lane of lanes) {
        // 仅在任务传输/执行中（running）显示脉冲线段，其他状态不显示
        if (lane.status !== 'running') continue;

        const src = root.querySelector<HTMLElement>(
          `[data-collab-task-id="${lane.id}"]`,
        );
        const dst = root.querySelector<HTMLElement>(
          `[data-collab-lane-id="${lane.id}"]`,
        );
        if (!src || !dst) continue;

        const sr = src.getBoundingClientRect();
        const dr = dst.getBoundingClientRect();
        if (sr.width === 0 || dr.width === 0) continue;

        const x1 = sr.left + sr.width * 0.5 - rootRect.left;
        const y1 = sr.top + sr.height * 0.5 - rootRect.top;
        const x2 = dr.left + dr.width * 0.5 - rootRect.left;
        const y2 = dr.top + dr.height * 0.5 - rootRect.top;

        // Smooth S-curve Bezier spanning horizontally across the rounded container gap
        const dx = Math.max(48, Math.abs(x2 - x1) * 0.52);
        const path = `M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${(x1 + dx).toFixed(1)} ${y1.toFixed(1)}, ${(x2 - dx).toFixed(1)} ${y2.toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`;

        nextEdges.push({
          id: lane.id,
          path,
          x1,
          y1,
          x2,
          y2,
          color: lane.color,
          status: lane.status,
          focused: focusedLaneId === null || focusedLaneId === lane.id,
        });
      }
      setEdges(nextEdges);
    };

    const scheduleMeasure = () => {
      window.cancelAnimationFrame(rafId);
      rafId = window.requestAnimationFrame(measure);
    };

    scheduleMeasure();

    const ro = new ResizeObserver(scheduleMeasure);
    if (containerRef.current) {
      ro.observe(containerRef.current);
    }
    window.addEventListener('resize', scheduleMeasure);

    return () => {
      window.cancelAnimationFrame(rafId);
      ro.disconnect();
      window.removeEventListener('resize', scheduleMeasure);
    };
  }, [active, lanes, focusedLaneId, layoutTick, containerRef]);

  if (!active || edges.length === 0 || size.width <= 0) return null;

  return (
    <svg
      aria-hidden
      className="pointer-events-none absolute inset-0 z-30 overflow-visible"
      width={size.width}
      height={size.height}
      viewBox={`0 0 ${size.width} ${size.height}`}
    >
      <defs>
        <filter id="collab-pulse-glow" x="-30%" y="-30%" width="160%" height="160%">
          <feGaussianBlur stdDeviation="2.5" result="blur" />
          <feMerge>
            <feMergeNode in="blur" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>

      {edges.map((edge, idx) => {
        const groupOpacity = edge.focused ? 1 : 0.2;
        const delay = `${(-(idx * 0.22)).toFixed(2)}s`;

        return (
          <g
            key={edge.id}
            style={{ opacity: groupOpacity, transition: 'opacity 200ms ease' }}
          >
            {/* Outer soft comet wake revealing the curved trajectory */}
            <path
              d={edge.path}
              pathLength={100}
              fill="none"
              stroke={edge.color}
              strokeWidth={4.8}
              strokeLinecap="round"
              strokeOpacity={0.18}
              strokeDasharray="28 140"
              className="collab-pulse-comet"
              style={{ animationDelay: delay }}
            />

            {/* Mid luminous trail */}
            <path
              d={edge.path}
              pathLength={100}
              fill="none"
              stroke={edge.color}
              strokeWidth={2.5}
              strokeLinecap="round"
              strokeOpacity={0.46}
              strokeDasharray="16 140"
              className="collab-pulse-comet"
              style={{ animationDelay: delay }}
            />

            {/* Bright inner comet core */}
            <path
              d={edge.path}
              pathLength={100}
              fill="none"
              stroke={edge.color}
              strokeWidth={1.9}
              strokeLinecap="round"
              strokeOpacity={0.88}
              strokeDasharray="6.5 140"
              className="collab-pulse-comet"
              style={{ animationDelay: delay }}
            />

            {/* Glowing leading pulse head */}
            <path
              d={edge.path}
              pathLength={100}
              fill="none"
              stroke={edge.color}
              strokeWidth={3.8}
              strokeLinecap="round"
              strokeOpacity={1}
              strokeDasharray="1.4 140"
              filter="url(#collab-pulse-glow)"
              className="collab-pulse-comet"
              style={{ animationDelay: delay }}
            />
          </g>
        );
      })}
    </svg>
  );
}
