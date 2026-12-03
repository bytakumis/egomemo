import { leaves, MAX_PANES, type Layout, type Pane, type PaneContent, type Workspace, type WorkspaceTab } from './model'

export function makePane(content: PaneContent = { kind: 'empty' }): Pane {
  return { id: crypto.randomUUID(), content, view: {} }
}
export function makeTab(pane = makePane()): WorkspaceTab {
  return {
    id: crypto.randomUUID(), title: '', pinned: false, panes: [pane], active: pane.id,
    maximized: null, layout: { type: 'pane', paneId: pane.id },
  }
}
export function makeWorkspace(visible = true): Workspace {
  const tab = makeTab()
  return { explorer: { visible, width: 244, expanded: [], selected: null }, tabs: [tab], active: tab.id, closed: [] }
}
export type PaneEdge = 'left' | 'right' | 'top' | 'bottom'
function mapLeaves(layout: Layout, change: (leaf: Extract<Layout, { type: 'pane' }>) => Layout): Layout {
  if (layout.type === 'pane') return change(layout)
  return { ...layout, first: mapLeaves(layout.first, change), second: mapLeaves(layout.second, change) }
}
function insertLeaf(layout: Layout, target: string, direction: PaneEdge, id: string): Layout {
  const next: Layout = { type: 'pane', paneId: id }
  return mapLeaves(layout, leaf => {
    if (leaf.paneId !== target) return leaf
    const before = direction === 'left' || direction === 'top'
    return {
      type: 'split', direction: direction === 'left' || direction === 'right' ? 'horizontal' : 'vertical',
      ratio: 0.5, first: before ? next : leaf, second: before ? leaf : next,
    }
  })
}
export function splitPane(tab: WorkspaceTab, target: string, direction: PaneEdge, pane = makePane()): WorkspaceTab {
  if (tab.panes.length >= MAX_PANES || !tab.panes.some(item => item.id === target)) return tab
  const layout = insertLeaf(tab.layout, target, direction, pane.id)
  return { ...tab, layout, panes: [...tab.panes, pane], active: pane.id, maximized: null }
}
function removeLeaf(layout: Layout, id: string): Layout | null {
  if (layout.type === 'pane') return layout.paneId === id ? null : layout
  const first = removeLeaf(layout.first, id)
  const second = removeLeaf(layout.second, id)
  return first && second ? { ...layout, first, second } : first ?? second
}
export function closePane(tab: WorkspaceTab, id: string): WorkspaceTab {
  if (!tab.panes.some(pane => pane.id === id)) return tab
  const layout = removeLeaf(tab.layout, id)
  if (!layout) {
    const pane = makePane()
    return { ...tab, panes: [pane], layout: { type: 'pane', paneId: pane.id }, active: pane.id, maximized: null }
  }
  return {
    ...tab, layout, panes: tab.panes.filter(pane => pane.id !== id),
    active: tab.active === id ? leaves(layout)[0] : tab.active,
    maximized: tab.maximized === id ? null : tab.maximized,
  }
}
export function resizeSplit(layout: Layout, branch: string, ratio: number): Layout {
  if (layout.type === 'pane') return layout
  if (!branch) return { ...layout, ratio: Math.min(0.92, Math.max(0.08, ratio)) }
  const child = branch[0] === '0' ? 'first' : 'second'
  return { ...layout, [child]: resizeSplit(layout[child], branch.slice(1), ratio) }
}
export function swapPanes(layout: Layout, first: string, second: string): Layout {
  return mapLeaves(layout, leaf => {
    if (leaf.paneId === first) return { ...leaf, paneId: second }
    if (leaf.paneId === second) return { ...leaf, paneId: first }
    return leaf
  })
}
export function relocatePane(tab: WorkspaceTab, from: string, to: string, edge: PaneEdge | 'center'): WorkspaceTab {
  if (from === to || !tab.panes.some(pane => pane.id === from) || !tab.panes.some(pane => pane.id === to)) return tab
  const layout = edge === 'center' ? swapPanes(tab.layout, from, to) : insertLeaf(removeLeaf(tab.layout, from)!, to, edge, from)
  return { ...tab, layout }
}
export function duplicateTab(tab: WorkspaceTab): WorkspaceTab {
  const copy = structuredClone(tab)
  const ids = new Map(copy.panes.map(pane => [pane.id, crypto.randomUUID()]))
  return {
    ...copy, id: crypto.randomUUID(), pinned: false, active: ids.get(copy.active)!,
    maximized: copy.maximized ? ids.get(copy.maximized)! : null,
    panes: copy.panes.map(pane => ({ ...pane, id: ids.get(pane.id)! })),
    layout: mapLeaves(copy.layout, leaf => ({ ...leaf, paneId: ids.get(leaf.paneId)! })),
  }
}
export function appendTab(workspace: Workspace, tab: WorkspaceTab): Workspace {
  if (workspace.tabs.length >= 100) return workspace
  return { ...workspace, tabs: [...workspace.tabs, tab], active: tab.id }
}
export function removeTab(workspace: Workspace, id: string, remember = true): Workspace {
  const at = workspace.tabs.findIndex(tab => tab.id === id)
  if (at < 0) return workspace
  const tabs = workspace.tabs.filter(tab => tab.id !== id)
  if (!tabs.length) tabs.push(makeTab())
  return {
    ...workspace, tabs, active: workspace.active === id ? tabs[Math.max(0, at - 1)].id : workspace.active,
    closed: remember ? [workspace.tabs[at], ...workspace.closed].slice(0, 20) : workspace.closed,
  }
}
