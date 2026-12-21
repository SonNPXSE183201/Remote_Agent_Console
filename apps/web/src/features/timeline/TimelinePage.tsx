import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { SessionStatus } from '@rac/shared';
import { AgentBadge, agentNames, EmptyState, LoadError, pathName, useSessions } from '../_shared/common';
import { AgentAvatar, SegmentedControl, StatusPill, Toggle } from '../../ui';
import { activeDelegations, delegationLayout, GRAPH_NODE_HEIGHT, GRAPH_NODE_WIDTH, stackLanes } from './layout';
import './timeline.css';

const statusLabels: Record<SessionStatus, string> = { running: 'Đang chạy', waiting: 'Chờ bạn', approval: 'Cần phê duyệt', quota: 'Hết hạn mức', error: 'Lỗi', done: 'Xong', idle: 'Rảnh' };

// Use the same cycle-free edges as the desktop SVG. A phone can show a whole
// branch in reading order without having to pan between parent and child.
function MobileTree({graph,open}:{graph:ReturnType<typeof delegationLayout>;open:(id:string)=>void}) {
  const children = new Map<string,string[]>();
  for (const edge of graph.edges) {
    const group = children.get(edge.from) ?? [];
    group.push(edge.to);
    children.set(edge.from,group);
  }
  const byId = new Map(graph.nodes.map(node => [node.session.id,node]));
  const stack = graph.nodes.filter(node=>!node.depth).reverse();
  const ordered = [];
  while (stack.length) {
    const node = stack.pop()!;
    ordered.push(node);
    for (const id of children.get(node.session.id)?.reverse() ?? []) stack.push(byId.get(id)!);
  }
  return <div className="ft-timeline__tree">
    {ordered.map(({session,depth})=><button key={session.id} style={{marginLeft:Math.min(4,depth)*14}} onClick={()=>open(session.id)}>
      {depth>0&&<span aria-label="Nhận việc">↳</span>}
      <AgentAvatar agent={session.agent}/>
      <span className="grow">{session.title || 'Phiên chưa đặt tên'}</span>
      <StatusPill status={session.status}/>
    </button>)}
  </div>;
}
export function TimelinePage({ projectPath }: { projectPath?: string }) {
  const { sessions, loading, error, retry } = useSessions(projectPath);
  const [days, setDays] = useState<1 | 7>(1);
  const [history, setHistory] = useState(false);
  const [now, setNow] = useState(Date.now);
  const chartRef = useRef<HTMLDivElement>(null);
  const [trackWidth, setTrackWidth] = useState(900);
  const [compact, setCompact] = useState(()=>window.innerWidth<744);
  useEffect(()=>{
    const update=()=>setCompact(window.innerWidth<744);
    window.addEventListener('resize',update);
    return ()=>window.removeEventListener('resize',update);
  },[]);
  const navigate = useNavigate();
  const markerId = useId().replace(/:/g, '');
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 60000); return () => clearInterval(timer); }, []);
  const startDate = new Date(now); startDate.setHours(0, 0, 0, 0); startDate.setDate(startDate.getDate() - days + 1);
  const endDate = new Date(now); endDate.setHours(24, 0, 0, 0);
  const rangeStart = startDate.getTime(), rangeEnd = endDate.getTime();
  const active = useMemo(() => activeDelegations(sessions), [sessions]);
  const source = history ? sessions : active;
  const lanes = useMemo(() => stackLanes(source, rangeStart, rangeEnd, (rangeEnd - rangeStart) * 44 / trackWidth), [source, rangeStart, rangeEnd, trackWidth]);
  const visible = useMemo(() => lanes.flatMap(lane => lane.bars.map(bar => bar.session)), [lanes]);
  // Never drop the active chain when a session crosses the range boundary.
  const graph = useMemo(() => delegationLayout(history ? [...active, ...visible] : active), [active, history, visible]);
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const update = () => setTrackWidth(chart.querySelector('.ft-timeline__track')?.clientWidth || 900);
    update(); const observer = new ResizeObserver(update); observer.observe(chart);
    return () => observer.disconnect();
  }, [loading, visible.length, compact]);
  const nodes = new Map(graph.nodes.map(node => [node.session.id, node]));
  const ticks = days === 1 ? Array.from({ length: 7 }, (_, i) => ({ value: i / 6, label: `${String(i * 4).padStart(2, '0')}:00` })) : Array.from({ length: 7 }, (_, i) => {
    const date = new Date(rangeStart); date.setDate(date.getDate() + i);
    return { value: i / 7, label: date.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit' }) };
  });
  const open = (id: string) => navigate(`/sessions/${encodeURIComponent(id)}`);
  return <main className="ft-page ft-timeline">
    <header className="ft-header">
      <div><h1>Dòng thời gian</h1><p>{projectPath ? pathName(projectPath) : 'Tất cả dự án'} · {graph.nodes.length} phiên</p></div>
      <div className="ft-timeline__filters">
        <div>Hiện phiên cũ <Toggle label="Hiện phiên cũ" checked={history} onChange={setHistory}/></div>
        <SegmentedControl label="Khoảng thời gian" value={String(days)} onChange={v=>setDays(v==='1'?1:7)}
          options={[{value:'1',label:'Hôm nay'},{value:'7',label:'7 ngày'}]}/>
      </div>
    </header>
    {error && <LoadError message={error} retry={retry} />}
    {loading ? <p role="status">Đang tải dòng thời gian…</p> : !history && !active.length && !error ?
      <EmptyState title="Không có phiên đang hoạt động" detail="Bật “Hiện phiên cũ” để xem lại các phiên trước." /> : <>
      <section className="ft-timeline__panel" aria-label="Hoạt động theo agent"><h2>Hoạt động theo agent</h2><p className="ft-timeline__date">{startDate.toLocaleDateString('vi-VN')}{days === 7 && ` – ${new Date(now).toLocaleDateString('vi-VN')}`}</p>
        {!visible.length ? <EmptyState title="Chưa có hoạt động" detail="Các phiên trong khoảng thời gian đã chọn sẽ hiện ở đây." /> : <div className="ft-timeline__scroll"><div className="ft-timeline__chart" ref={chartRef}>
          <div className="ft-timeline__axis"><span /> <div>{ticks.map((tick,i) => <span key={tick.value} style={{ left: `${tick.value * 100}%` }}>{compact && i%2 ? '' : tick.label}</span>)}</div></div>
          {lanes.map(lane => <div key={lane.agent} className="ft-timeline__agent-row"><div className="ft-timeline__agent-label"><AgentBadge agent={lane.agent} avatar /><strong>{agentNames[lane.agent]}</strong></div><div className="ft-timeline__track" style={{ height: lane.laneCount * 52 }}>
            {ticks.map(tick => <span className="ft-timeline__gridline" key={tick.value} style={{ left: `${tick.value * 100}%` }} />)}
            {lane.bars.map(bar => <button key={bar.session.id} className={`ft-timeline__bar ft-timeline__bar--${lane.agent}`} style={{ left: `min(${100 * (bar.start - rangeStart) / (rangeEnd - rangeStart)}%, calc(100% - 44px))`, width: `${100 * (bar.end - bar.start) / (rangeEnd - rangeStart)}%`, top: bar.lane * 52 + 4 }} onClick={() => open(bar.session.id)} title={`${bar.session.title} · ${new Date(bar.start).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })} – ${new Date(bar.end).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}`} aria-label={`${agentNames[lane.agent]}: ${bar.session.title}, ${statusLabels[bar.session.status]}`}>{bar.session.title || 'Phiên chưa đặt tên'}</button>)}
          </div></div>)}
        </div></div>}
      </section>
      <section className="ft-timeline__panel" aria-label="Sơ đồ giao việc"><h2>Sơ đồ giao việc</h2><p className="ft-timeline__date">{compact?'↳ Phiên nhận việc':'Phiên giao việc ở bên trái, phiên nhận việc ở bên phải.'}</p>
        {!graph.nodes.length ? <EmptyState title="Chưa có phiên để hiển thị" detail="Sơ đồ sẽ hiển thị các phiên và mối liên kết giao việc." /> : compact ? <MobileTree graph={graph} open={open}/> : <div className="ft-timeline__graph-scroll"><svg className="ft-timeline__graph" width={graph.width} height={graph.height} viewBox={`0 0 ${graph.width} ${graph.height}`} role="group" aria-label="Các phiên và liên kết giao việc">
          <defs><marker id={markerId} markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0 0L8 4L0 8" className="ft-timeline__arrow" /></marker></defs>
          {graph.edges.map(edge => { const from = nodes.get(edge.from)!, to = nodes.get(edge.to)!; const x1 = from.x + GRAPH_NODE_WIDTH, y1 = from.y + GRAPH_NODE_HEIGHT / 2, x2 = to.x, y2 = to.y + GRAPH_NODE_HEIGHT / 2; return <path key={`${edge.from}/${edge.to}`} d={`M${x1} ${y1} C${x1 + 40} ${y1} ${x2 - 40} ${y2} ${x2} ${y2}`} className="ft-timeline__edge" markerEnd={`url(#${markerId})`} />; })}
          {graph.nodes.map(({ session, x, y }) => <a key={session.id} href={`/sessions/${encodeURIComponent(session.id)}`} onClick={event => { if (!event.ctrlKey && !event.metaKey && !event.shiftKey && event.button === 0) { event.preventDefault(); open(session.id); } }} className={`ft-timeline__node ft-timeline__node--${session.agent}`} aria-label={`${agentNames[session.agent]}: ${session.title}, ${statusLabels[session.status]}`}>
            <title>{session.title}</title><rect x={x} y={y} width={GRAPH_NODE_WIDTH} height={GRAPH_NODE_HEIGHT} rx="12" /><text x={x + 16} y={y + 25} className="ft-timeline__node-agent">{agentNames[session.agent]}</text><text x={x + 16} y={y + 51}>{(session.title || 'Phiên chưa đặt tên').length > 27 ? `${session.title.slice(0, 26)}…` : session.title || 'Phiên chưa đặt tên'}</text><text x={x + 16} y={y + 80} className="ft-timeline__node-status">{statusLabels[session.status]}</text>
          </a>)}
        </svg></div>}
      </section>
    </>}
  </main>;
}
