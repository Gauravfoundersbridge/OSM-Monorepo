import { createContext, useContext } from 'react';
import { LegalEntity } from './types';

/** The company (legal entity) whose books the screens show; chosen in the header switcher. */
export interface EntityState {
  entities: LegalEntity[];
  entity: LegalEntity;
  select: (id: string) => void;
  reload: () => void;
}

export const EntityContext = createContext<EntityState | null>(null);

export const ENTITY_STORAGE_KEY = 'books.entityId';

export function useEntity(): EntityState {
  const state = useContext(EntityContext);
  if (!state) throw new Error('useEntity must be used inside the accounting section');
  return state;
}
