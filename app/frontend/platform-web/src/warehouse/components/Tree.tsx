import { ReactNode, useState } from 'react';

export interface TreeNode {
  id: string;
  label: ReactNode;
  children?: TreeNode[];
}

/** Collapsible tree (zone → aisle → rack → shelf → bin in P2). */
export function Tree({
  nodes,
  onSelect,
  defaultExpanded = [],
}: {
  nodes: TreeNode[];
  onSelect?: (node: TreeNode) => void;
  defaultExpanded?: string[];
}): JSX.Element {
  const [open, setOpen] = useState<Set<string>>(new Set(defaultExpanded));
  const toggle = (id: string): void =>
    setOpen((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const render = (list: TreeNode[]): JSX.Element => (
    <ul role="group">
      {list.map((node) => {
        const hasChildren = Boolean(node.children?.length);
        const isOpen = open.has(node.id);
        return (
          <li key={node.id} role="treeitem" aria-expanded={hasChildren ? isOpen : undefined}>
            <button
              type="button"
              onClick={() => {
                if (hasChildren) toggle(node.id);
                onSelect?.(node);
              }}
            >
              <span className="caret">{hasChildren ? (isOpen ? '▾' : '▸') : '•'}</span>
              {node.label}
            </button>
            {hasChildren && isOpen && render(node.children!)}
          </li>
        );
      })}
    </ul>
  );

  return (
    <div className="wms-tree" role="tree">
      {render(nodes)}
    </div>
  );
}
