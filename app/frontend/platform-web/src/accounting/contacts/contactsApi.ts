import { accountingClient as http } from '../../api/client';
import {
  Contact,
  ContactInput,
  ContactKind,
  GstTreatment,
  Item,
  ItemInput,
  ListPage,
} from './contactTypes';

/** Typed calls to `/books/contacts` and `/books/items`. */

export interface ContactFilters {
  kind?: ContactKind;
  search?: string;
  gstTreatment?: GstTreatment;
  isActive?: boolean;
  page?: number;
  pageSize?: number;
}

export const listContacts = async (entityId: string, filters: ContactFilters = {}) =>
  (
    await http.get<ListPage<Contact>>('/books/contacts', {
      params: { entityId, ...clean(filters) },
    })
  ).data;
export const getContact = async (id: string) =>
  (await http.get<Contact>(`/books/contacts/${id}`)).data;
export const createContact = async (entityId: string, input: ContactInput) =>
  (await http.post<Contact>('/books/contacts', { entityId, ...input })).data;
export const updateContact = async (id: string, version: number, input: ContactInput) =>
  (await http.patch<Contact>(`/books/contacts/${id}`, { version, ...input })).data;
export const deleteContact = async (id: string): Promise<void> => {
  await http.delete(`/books/contacts/${id}`);
};

export interface ItemFilters {
  itemType?: 'goods' | 'service';
  use?: 'sales' | 'purchases';
  search?: string;
  isActive?: boolean;
  page?: number;
  pageSize?: number;
}

export const listItems = async (entityId: string, filters: ItemFilters = {}) =>
  (await http.get<ListPage<Item>>('/books/items', { params: { entityId, ...clean(filters) } }))
    .data;
export const createItem = async (entityId: string, input: ItemInput) =>
  (await http.post<Item>('/books/items', { entityId, ...input })).data;
export const updateItem = async (id: string, version: number, input: ItemInput) =>
  (await http.patch<Item>(`/books/items/${id}`, { version, ...input })).data;
export const deleteItem = async (id: string): Promise<void> => {
  await http.delete(`/books/items/${id}`);
};

function clean<T extends object>(filters: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(filters).filter(([, v]) => v !== undefined && v !== '' && v !== null),
  ) as Partial<T>;
}
