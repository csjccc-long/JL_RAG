import {
  BaseEdge,
  Edge,
  EdgeLabelRenderer,
  EdgeProps,
  getBezierPath,
} from '@xyflow/react';
import { memo, useMemo } from 'react';
import useGraphStore from '../../store';

import { useFetchAgent } from '@/hooks/use-agent-request';
import { cn } from '@/lib/utils';
import { X } from 'lucide-react';
import { NodeHandleId, Operator } from '../../constant';

function InnerButtonEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  source,
  target,
  style = {},
  markerEnd,
  selected,
  data,
  sourceHandleId,
}: EdgeProps<Edge<{ isHovered: boolean }>>) {
  const { deleteEdgeById, getOperatorTypeFromId } = useGraphStore(
    (state) => state,
  );

  const [edgePath, labelX, labelY] = getBezierPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
    curvature: 0.34,
  });

  const isTargetPlaceholder = useMemo(() => {
    return getOperatorTypeFromId(target) === Operator.Placeholder;
  }, [getOperatorTypeFromId, target]);

  const onEdgeClick = () => {
    deleteEdgeById(id);
  };

  // highlight the nodes that the workflow passes through
  const { data: flowDetail } = useFetchAgent();

  const showHighlight = useMemo(() => {
    const path = flowDetail?.dsl?.path ?? [];
    const idx = path.findIndex((x) => x === target);
    if (idx !== -1) {
      let index = idx - 1;
      while (index >= 0) {
        if (path[index] === source) {
          return true;
        }
        index--;
      }
      return false;
    }
    return false;
  }, [flowDetail?.dsl?.path, source, target]);

  const isHovered = Boolean(data?.isHovered);
  const isEmphasized = Boolean(
    selected || isHovered || showHighlight || isTargetPlaceholder,
  );

  const visible = useMemo(() => {
    return (
      isHovered &&
      sourceHandleId !== NodeHandleId.Tool &&
      sourceHandleId !== NodeHandleId.AgentBottom &&
      !target.startsWith(Operator.Tool) &&
      !isTargetPlaceholder
    );
  }, [isHovered, isTargetPlaceholder, sourceHandleId, target]);

  const activeMarkerEnd = isEmphasized
    ? 'url(#selected-marker)'
    : markerEnd || 'url(#logo)';

  const baseStroke = isEmphasized
    ? 'rgb(var(--accent-primary))'
    : 'var(--agent-edge-stroke, rgba(148, 163, 184, 0.72))';

  return (
    <>
      {/* 柔和光晕底线：激活、悬停或执行路径经过时呈现克制的青蓝外发光 */}
      {isEmphasized && (
        <path
          d={edgePath}
          fill="none"
          stroke="rgb(var(--accent-primary))"
          strokeWidth={7}
          strokeOpacity={0.16}
          strokeLinecap="round"
          className="pointer-events-none"
        />
      )}

      {/* 主平滑贝塞尔连线 */}
      <BaseEdge
        path={edgePath}
        markerEnd={activeMarkerEnd}
        style={{
          ...style,
          stroke: baseStroke,
          strokeWidth: isEmphasized ? 2.1 : 1.6,
          strokeLinecap: 'round',
          transition: 'stroke 160ms ease, stroke-width 160ms ease',
        }}
      />

      {/* 动态流光粒子虚线层：直观指示工作流数据流向 */}
      {isEmphasized && (
        <path
          d={edgePath}
          fill="none"
          stroke="#ffffff"
          strokeOpacity={0.62}
          strokeWidth={1.5}
          strokeLinecap="round"
          className="agent-edge-flow pointer-events-none"
        />
      )}

      <EdgeLabelRenderer>
        <div
          style={{
            position: 'absolute',
            transform: `translate(-50%, -50%) translate(${labelX}px,${labelY}px)`,
            fontSize: 12,
            pointerEvents: 'all',
            zIndex: 1001,
          }}
          className="nodrag nopan"
        >
          <button
            className={cn(
              'inline-flex items-center justify-center size-5 rounded-full',
              'border border-rose-500/45 bg-white text-rose-500 shadow-sm',
              'dark:bg-[#141821] dark:text-rose-400 dark:border-rose-400/45',
              'hover:bg-rose-500 hover:text-white hover:scale-110 transition-all duration-150',
              'invisible',
              { visible },
            )}
            type="button"
            aria-label="删除连线"
            onClick={onEdgeClick}
          >
            <X className="size-3 stroke-[2.4]" />
          </button>
        </div>
      </EdgeLabelRenderer>
    </>
  );
}

export const ButtonEdge = memo(InnerButtonEdge);
