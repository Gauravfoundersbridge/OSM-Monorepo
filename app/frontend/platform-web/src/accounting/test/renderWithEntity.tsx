import { render, RenderResult } from '@testing-library/react';
import { ReactElement } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { EntityContext, EntityState } from '../entityContext';
import { LegalEntity } from '../types';

export const ENTITY: LegalEntity = {
  id: 'ent-1',
  name: 'Glow Labs',
  legalName: 'Glow Labs Private Limited',
  entityType: 'pvt_ltd',
  pan: 'AAACG1234K',
  cin: null,
  stateCode: '27',
  baseCurrency: 'INR',
  fyStartMonth: 4,
  booksBeginDate: '2026-04-01',
  isActive: true,
};

/** Renders a page inside the accounting entity context and a router at `path`. */
export function renderWithEntity(
  element: ReactElement,
  { path = '/', route = '/' } = {},
): RenderResult {
  const state: EntityState = {
    entities: [ENTITY],
    entity: ENTITY,
    select: () => undefined,
    reload: () => undefined,
  };
  return render(
    <EntityContext.Provider value={state}>
      <MemoryRouter initialEntries={[route]}>
        <Routes>
          <Route path={path} element={element} />
          <Route path="*" element={<p>navigated away</p>} />
        </Routes>
      </MemoryRouter>
    </EntityContext.Provider>,
  );
}
