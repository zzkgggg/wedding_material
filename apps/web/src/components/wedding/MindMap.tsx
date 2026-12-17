import { t } from '../../i18n';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import ELK from 'elkjs/lib/elk.bundled.js';
import {
  Background,
  Controls,
  ReactFlow,
  Position,
  type Node,
  type Edge,
  type ReactFlowInstance,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { hierarchy, types, type Point } from './api';
import { IconChevronDown, IconChevronRight, IconFocus2 } from '@tabler/icons-react';

const elk = new ELK();
export default function MindMap({
  tree,
  links,
  current,
  choose,
}: {
  tree: Point[];
  links?: { id: string; targets: string[] }[];
  current?: string;
  choose: (id: string) => void;
}) {
  const [relations, toggleRelations] = useState(false);
  const [list, setList] = useState(() => window.innerWidth < 620);
  const [closed, collapse] = useState<string[]>([]);
  const [positions, layout] = useState<Record<string, { x: number; y: number }>>({});
  const view = useRef<ReactFlowInstance | null>(null);
  const moved = useRef(false);
  const groups = useMemo(() => hierarchy(tree), [tree]);
  const visible = useMemo(() => {
    const nodes: { p: Point; depth: number }[] = [];
    function visit(parent: string | null, depth: number) {
      for (const p of groups.get(parent) ?? []) {
        nodes.push({ p, depth });
        if (!closed.includes(p.id)) visit(p.id, depth + 1);
      }
    }
    visit(null, 0);
    return nodes;
  }, [groups, closed]);
  const edges = useMemo<Edge[]>(
    () =>
      visible.flatMap(({ p }) =>
        p.parentId
          ? [
              {
                id: 'edge-' + p.id,
                source: p.parentId,
                target: p.id,
                type: 'smoothstep',
                style: { stroke: 'var(--ui-accent)', strokeWidth: 1.35 },
              },
            ]
          : [],
      ),
    [visible],
  );
  useEffect(() => {
    let ignore = false;
    void elk
      .layout({
        id: 'tree',
        layoutOptions: {
          'elk.algorithm': 'layered',
          'elk.direction': 'RIGHT',
          'elk.layered.spacing.nodeNodeBetweenLayers': '36',
          'elk.spacing.nodeNode': '14',
          'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
        },
        children: visible.map(({ p }) => ({ id: p.id, width: 174, height: 78 })),
        edges: edges.map((e) => ({ id: e.id, sources: [e.source], targets: [e.target] })),
      })
      .then((g) => {
        if (ignore) return;
        layout(Object.fromEntries(g.children!.map((c) => [c.id, { x: c.x!, y: c.y! }])));
        if (!moved.current)
          requestAnimationFrame(() => void view.current?.fitView({ maxZoom: 1, padding: 0.12 }));
      })
      .catch(() => {
        if (!ignore) setList(true);
      });
    return () => {
      ignore = true;
    };
  }, [visible, edges]);
  function toggle(id: string) {
    collapse((old) => (old.includes(id) ? old.filter((i) => i !== id) : [...old, id]));
  }
  function fold(p: Point): ReactNode {
    if (!groups.has(p.id)) return null;
    return (
      <button
        className="nodrag yw-fold"
        aria-label={closed.includes(p.id) ? t('展开分支') : t('折叠分支')}
        onClick={(e) => {
          e.stopPropagation();
          toggle(p.id);
        }}
      >
        {closed.includes(p.id) ? <IconChevronRight size={14} /> : <IconChevronDown size={14} />}
      </button>
    );
  }
  const nodes: Node[] = visible
    .filter(({ p }) => positions[p.id])
    .map(({ p }) => ({
      id: p.id,
      position: positions[p.id],
      className: 'yw-node ' + p.type + (current === p.id ? ' chosen' : ''),
      sourcePosition: Position.Right,
      targetPosition: Position.Left,
      data: {
        label: (
          <>
            <div>
              <small>
                {types[p.type]}
                {p.priority === 'high' ? ' ' + t('· 重点') : ''}
              </small>
              {fold(p)}
            </div>
            <strong title={p.title}>{p.title}</strong>
          </>
        ),
      },
    }));
  const also: Edge[] =
    relations && links
      ? links.flatMap((x, i) =>
          links
            .slice(i + 1)
            .filter((y) => y.targets.some((k) => x.targets.includes(k)))
            .map((y) => ({
              id: x.id + '-' + y.id,
              source: x.id,
              target: y.id,
              style: { strokeDasharray: '5 4', stroke: 'var(--ui-accent)' },
            })),
        )
      : [];
  function locate() {
    const xy = current ? positions[current] : null;
    if (xy) void view.current?.setCenter(xy.x + 87, xy.y + 39, { zoom: 1, duration: 240 });
  }
  return (
    <section className="yw-map">
      <div className="yw-toolbar">
        <button onClick={() => setList(!list)}>{list ? t('查看脑图') : t('树状列表')}</button>
        {links && !list && (
          <button className={relations ? 'picked' : ''} onClick={() => toggleRelations(!relations)}>
            {t('关联线')}
          </button>
        )}
        {!list && (
          <button aria-label={t('定位选中节点')} onClick={locate}>
            <IconFocus2 size={16} />
          </button>
        )}
        <small>
          {tree.length} {t('个节点')}
        </small>
      </div>
      {list ? (
        <div className="yw-list">
          {visible.map(({ p, depth }) => (
            <div key={p.id} style={{ paddingLeft: depth * 16 }}>
              {fold(p)}
              <button className={p.id === current ? 'picked' : ''} onClick={() => choose(p.id)}>
                {types[p.type]} · {p.title}
              </button>
            </div>
          ))}
        </div>
      ) : (
        !!nodes.length && (
          <ReactFlow
            nodes={nodes}
            edges={[...edges, ...also].filter((e) => positions[e.target] && positions[e.source])}
            onInit={(rf) => {
              view.current = rf;
            }}
            onMoveStart={(e) => {
              if (e) moved.current = true;
            }}
            nodesDraggable={false}
            nodesConnectable={false}
            onNodeClick={(_, node) => choose(node.id)}
            minZoom={0.05}
            maxZoom={2}
            fitView
            fitViewOptions={{ maxZoom: 1 }}
            deleteKeyCode={null}
          >
            <Background gap={20} size={1} color="var(--ui-line-strong)" />
            <Controls showInteractive={false} />
          </ReactFlow>
        )
      )}
    </section>
  );
}
